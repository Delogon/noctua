import type Database from 'better-sqlite3-multiple-ciphers'
import { z } from 'zod'
import { mapConcurrent } from '../util/async'
import type { PushFn } from '@shared/ipc-contract'
import { getSetting } from '../db'
import { syncEngine } from '../sync/engine'
import { budgetBlocks, resolveDecision, resolveTask } from './providers/registry'
import { decide, noulOf, type Questions } from './providers/systemone'
import { parseJsonLoose } from './json-extract'
import { FOLLOWUP_EXPECTS_REPLY_THRESHOLD } from '@shared/decision-thresholds'
import {
  UNTRUSTED_SYSTEM_NOTE,
  sanitizeUntrusted,
  sanitizeUntrustedLine,
  wrapUntrusted
} from './untrusted'
import { htmlToText } from '../mail/parser'
import {
  isForwardWithoutRequest,
  isForwardedSubject,
  textBeforeForwardedMessage
} from '../mail/forwarded'
import { logUsage } from './budget'
import { runAsBackground } from './local-resource-gate'
import { encryptedMailAiAllowed, isEncryptedMessage } from '../pgp/ai-policy'

const SCAN_INTERVAL_MS = 30 * 60_000
const MAX_AGE_DAYS = 21
const CHECK_BATCH = 10

/** Follow-up via decision model: does the SENT mail expect a reply? */
export const EXPECTS_REPLY_QUESTIONS: Questions = {
  expects_reply: {
    type: 'noul',
    instructions:
      'The user SENT this email. Do they realistically expect a reply to it (asked a question, made a request, made an offer)? Pure thank-you notes, confirmations and information do not expect a reply.',
    criteria: { false: 'No reply expected', true: 'The user expects a reply' }
  }
}

const verdictSchema = z.object({ expects_reply: z.boolean() })

interface CandidateRow {
  id: number
  thread_key: string
  account_id: number
  account_email: string
  subject: string | null
  date: number
  to_json: string | null
  text_plain: string | null
  html_raw: string | null
  body_state: string
}

function waitDays(): number {
  return Number(getSetting('followup.waitDays') ?? '3')
}

/**
 * Follow-up radar: finds sent mails that have had no reply for X days.
 * A one-time AI check filters out mails that don't expect a reply at all
 * (replies to order confirmations, "Thanks!" mails). Following up stays manual.
 */
export class FollowupRadar {
  private db: Database.Database | null = null
  private push: PushFn = () => {}
  private initialTimer: NodeJS.Timeout | null = null
  private timer: NodeJS.Timeout | null = null
  private scanning = false

  init(db: Database.Database, push: PushFn): void {
    this.db = db
    this.push = push
    if (this.dismissForwardsWithoutRequest()) this.push('followups:changed', {})
  }

  start(): void {
    this.stop()
    this.initialTimer = setTimeout(() => {
      this.initialTimer = null
      void this.scan()
    }, 20_000)
    this.timer = setInterval(() => void this.scan(), SCAN_INTERVAL_MS)
  }

  stop(): void {
    if (this.initialTimer) clearTimeout(this.initialTimer)
    this.initialTimer = null
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** Read-only: a follow-up scan is running right now. */
  isBusy(): boolean {
    return this.scanning
  }

  /** One scan. Its provider requests run in the background lane: they never
   *  get in front of a request the user is waiting for on the same local model. */
  async scan(): Promise<void> {
    return runAsBackground(() => this.runScan())
  }

  private async runScan(): Promise<void> {
    if (this.scanning || !this.db) return
    this.scanning = true
    try {
      const changedIgnored = this.dismissForwardsWithoutRequest()
      const changedResolve = this.resolveAnswered()
      const changedNew = await this.discoverCandidates()
      if (changedIgnored || changedResolve || changedNew) this.push('followups:changed', {})
    } catch (error) {
      console.warn('[followups]', error)
    } finally {
      this.scanning = false
    }
  }

  /** Immediately hide already created nudges from forwards without a request. */
  private dismissForwardsWithoutRequest(): boolean {
    if (!this.db) return false
    const rows = this.db
      .prepare(
        `SELECT fu.message_id, m.subject, m.body_state, b.text_plain, b.html_raw
         FROM followups fu JOIN messages m ON m.id = fu.message_id
         LEFT JOIN message_bodies b ON b.message_id = m.id
         WHERE fu.state = 'waiting' AND fu.expects_reply = 1`
      )
      .all() as Array<{
      message_id: number
      subject: string | null
      body_state: string
      text_plain: string | null
      html_raw: string | null
    }>
    const dismiss = this.db.prepare(
      `UPDATE followups
       SET state = 'dismissed', expects_reply = 0, nudge_draft = NULL
       WHERE message_id = ? AND state = 'waiting'`
    )
    let changed = false
    for (const row of rows) {
      if (!isForwardedSubject(row.subject)) continue
      const text = row.text_plain?.trim() || htmlToText(row.html_raw ?? '')
      if (!text && row.body_state === 'none') continue
      if (isForwardWithoutRequest(row.subject, text)) {
        changed = dismiss.run(row.message_id).changes > 0 || changed
      }
    }
    return changed
  }

  /** Resolve waiting entries once a reply from someone else has arrived. */
  private resolveAnswered(): boolean {
    const result = this.db!.prepare(
      `UPDATE followups SET state = 'resolved', resolved_at = ?
       WHERE state = 'waiting' AND EXISTS (
         SELECT 1 FROM messages r
         JOIN messages sent ON sent.id = followups.message_id
         JOIN accounts a ON a.id = sent.account_id
         WHERE r.thread_key = followups.thread_key
           AND r.date > sent.date
           AND lower(coalesce(r.from_addr, '')) != lower(a.email)
       )`
    ).run(Date.now())
    return result.changes > 0
  }

  private async discoverCandidates(): Promise<boolean> {
    const db = this.db!
    const now = Date.now()
    const cutoff = now - waitDays() * 24 * 3600 * 1000
    const maxAge = now - MAX_AGE_DAYS * 24 * 3600 * 1000
    const aiTask: 'decision' | 'triage' = resolveDecision() ? 'decision' : 'triage'
    const allowEncrypted = encryptedMailAiAllowed([aiTask]) ? 1 : 0

    const candidates = db
      .prepare(
        `SELECT m.id, m.thread_key, m.account_id, a.email AS account_email, m.subject, m.date,
                m.to_json, b.text_plain, b.html_raw, m.body_state
         FROM messages m
         JOIN folders f ON f.id = m.folder_id
         JOIN accounts a ON a.id = m.account_id
         LEFT JOIN message_bodies b ON b.message_id = m.id
         WHERE f.special_use = '\\Sent'
           AND m.date BETWEEN ? AND ?
           AND (? = 1 OR NOT EXISTS (SELECT 1 FROM message_security s WHERE s.message_id = m.id AND s.encrypted = 1))
           AND NOT EXISTS (SELECT 1 FROM followups fu WHERE fu.message_id = m.id)
           AND NOT EXISTS (
             SELECT 1 FROM messages r WHERE r.thread_key = m.thread_key
               AND r.date > m.date AND lower(coalesce(r.from_addr, '')) != lower(a.email)
           )
         ORDER BY m.date DESC LIMIT ?`
      )
      .all(maxAge, cutoff, allowEncrypted, CHECK_BATCH) as CandidateRow[]

    let changed = false
    const aiCandidates: CandidateRow[] = []
    const insertFollowup = db.prepare(
      `INSERT OR IGNORE INTO followups (message_id, thread_key, state, expects_reply, checked_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    for (const candidate of candidates) {
      // Skip pure self-mails (tests, notes to oneself)
      const ownEmail = candidate.account_email.toLowerCase()
      let recipients: string[] = []
      try {
        recipients = (JSON.parse(candidate.to_json ?? '[]') as Array<{ address?: string }>)
          .map((r) => r.address?.toLowerCase() ?? '')
          .filter(Boolean)
      } catch {
        // leave empty
      }
      const foreign = recipients.filter((r) => r !== ownEmail)
      if (foreign.length === 0) {
        insertFollowup.run(candidate.id, candidate.thread_key, 'dismissed', 0, now)
        continue
      }
      aiCandidates.push(candidate)
    }

    const verdicts = await mapConcurrent(aiCandidates, 3, async (candidate) => ({
      candidate,
      expects: await this.checkExpectsReply(candidate)
    }))
    for (const { candidate, expects } of verdicts) {
      if (expects === null) continue
      insertFollowup.run(
        candidate.id,
        candidate.thread_key,
        expects ? 'waiting' : 'dismissed',
        expects ? 1 : 0,
        now
      )
      if (expects) changed = true
    }
    return changed
  }

  /** One-time, cheap AI check: does this sent mail expect a reply? null = transient failure, retry later. */
  private async checkExpectsReply(candidate: CandidateRow): Promise<boolean | null> {
    if (candidate.body_state === 'none') {
      await syncEngine.fetchBody(candidate.id)
      const body = this.db!.prepare(
        'SELECT text_plain, html_raw FROM message_bodies WHERE message_id = ?'
      ).get(candidate.id) as { text_plain: string | null; html_raw: string | null } | undefined
      candidate.text_plain = body?.text_plain ?? null
      candidate.html_raw = body?.html_raw ?? null
    }
    const fullText = candidate.text_plain?.trim() || htmlToText(candidate.html_raw ?? '')
    if (isForwardWithoutRequest(candidate.subject, fullText)) return false
    const text = textBeforeForwardedMessage(candidate.subject, fullText).slice(0, 2500)
    if (!text) return true

    // Decision model: a yes/no probability instead of text generation
    const decision = resolveDecision()
    if (decision) {
      if (isEncryptedMessage(this.db!, candidate.id) && !encryptedMailAiAllowed(['decision'])) {
        return null
      }
      try {
        const result = await decide({
          baseUrl: decision.profile.baseUrl,
          apiKey: decision.apiKey,
          model: decision.model,
          isLocal: decision.profile.isLocal,
          state: `${UNTRUSTED_SYSTEM_NOTE}\n\n${wrapUntrusted('HEADER', `Subject: ${sanitizeUntrustedLine(candidate.subject, 300)}`)}\n\n${wrapUntrusted('MAIL', sanitizeUntrusted(text, 2500))}`,
          questions: EXPECTS_REPLY_QUESTIONS
        })
        logUsage(this.db!, decision.model, result.usage.inputTokens, result.usage.outputTokens, 0)
        return noulOf(result.answers, 'expects_reply') >= FOLLOWUP_EXPECTS_REPLY_THRESHOLD
      } catch (error) {
        console.warn('[followups] decision expects_reply check failed:', error)
        return true // show when in doubt
      }
    }

    const resolved = resolveTask('triage')
    if (!resolved || budgetBlocks(this.db!, resolved)) return true // conservative: show
    if (isEncryptedMessage(this.db!, candidate.id) && !encryptedMailAiAllowed(['triage'])) {
      return null
    }

    const { client, model } = resolved
    try {
      const result = await client.complete({
        model,
        messages: [
          {
            role: 'system',
            content:
              'The user SENT this email. Judge whether they realistically expect a reply to it (asked a question, made a request, made an offer). Reply ONLY with JSON: {"expects_reply": true|false}\n\n' +
              UNTRUSTED_SYSTEM_NOTE
          },
          {
            role: 'user',
            // Sent mails often quote others' text — same hardening as above (SEC-15)
            content: `${wrapUntrusted('HEADER', `Subject: ${sanitizeUntrustedLine(candidate.subject, 300)}`)}\n\n${wrapUntrusted('MAIL', sanitizeUntrusted(text, 2500))}`
          }
        ],
        json: true,
        temperature: 0,
        maxTokens: 50
      })
      const { inputTokens, outputTokens, costUsd } = result.usage
      logUsage(this.db!, model, inputTokens, outputTokens, costUsd)
      return verdictSchema.parse(parseJsonLoose<unknown>(result.text)).expects_reply
    } catch (error) {
      console.warn('[followups] expects_reply check failed:', error)
      return true // show when in doubt
    }
  }

  list(): Array<{
    messageId: number
    threadKey: string
    accountId: number
    subject: string | null
    toAddrs: string[]
    sentAt: number
    daysWaiting: number
    nudgeDraft: string | null
    nudgedAt: number | null
  }> {
    const rows = this.db!.prepare(
      `SELECT fu.message_id, fu.thread_key, fu.nudge_draft, fu.nudged_at, m.account_id, m.subject,
                m.to_json, m.date, m.body_state, b.text_plain, b.html_raw
         FROM followups fu JOIN messages m ON m.id = fu.message_id
         LEFT JOIN message_bodies b ON b.message_id = m.id
         WHERE fu.state = 'waiting' AND fu.expects_reply = 1
         ORDER BY m.date ASC`
    ).all() as Array<{
      message_id: number
      thread_key: string
      account_id: number
      nudge_draft: string | null
      nudged_at: number | null
      subject: string | null
      to_json: string | null
      date: number
      body_state: string
      text_plain: string | null
      html_raw: string | null
    }>
    const now = Date.now()
    return rows
      .filter((r) => {
        const text = r.text_plain?.trim() || htmlToText(r.html_raw ?? '')
        return !(text || r.body_state !== 'none') || !isForwardWithoutRequest(r.subject, text)
      })
      .map((r) => {
        let toAddrs: string[] = []
        try {
          toAddrs = (JSON.parse(r.to_json ?? '[]') as Array<{ address?: string }>)
            .map((x) => x.address ?? '')
            .filter(Boolean)
        } catch {
          // empty
        }
        return {
          messageId: r.message_id,
          threadKey: r.thread_key,
          accountId: r.account_id,
          subject: r.subject,
          toAddrs,
          sentAt: r.date,
          daysWaiting: Math.floor((now - r.date) / (24 * 3600 * 1000)),
          nudgeDraft: r.nudge_draft,
          nudgedAt: r.nudged_at
        }
      })
  }

  markNudged(messageId: number): void {
    this.db!.prepare('UPDATE followups SET nudged_at = ? WHERE message_id = ?').run(
      Date.now(),
      messageId
    )
    this.push('followups:changed', {})
  }

  saveNudge(messageId: number, draft: string): void {
    this.db!.prepare('UPDATE followups SET nudge_draft = ? WHERE message_id = ?').run(
      draft,
      messageId
    )
  }

  dismiss(messageId: number): void {
    this.db!.prepare(`UPDATE followups SET state = 'dismissed' WHERE message_id = ?`).run(messageId)
    this.push('followups:changed', {})
  }
}

export const followupRadar = new FollowupRadar()
