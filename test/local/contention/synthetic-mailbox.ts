import type Database from 'better-sqlite3-multiple-ciphers'
import { storeBody, upsertEnvelope, type EnvelopeData } from '@main/mail/ingest'
import { TRIAGE_WINDOW_MS } from '@main/ai/queue'
import { PROMPT_VERSION } from '@main/ai/triage'
import { createRng } from '@main/dev/contention-stubs'

const WORDS =
  'rechnung angebot termin projekt meeting bericht update frage antwort danke bitte woche montag freitag kunde team release budget planung vertrag lieferung'.split(
    ' '
  )

function sentence(r: () => number, n: number): string {
  return Array.from({ length: n }, () => WORDS[Math.floor(r() * WORDS.length)]).join(' ')
}

function makeSyntheticEnvelope(
  over: Partial<EnvelopeData> & { uid: number; messageId: string; date: number }
): EnvelopeData {
  return {
    uid: over.uid,
    gmMsgid: null,
    gmThrid: null,
    messageId: over.messageId,
    inReplyTo: over.inReplyTo ?? null,
    references: over.references ?? [],
    subject: over.subject ?? 'Synthetic message',
    fromAddr: over.fromAddr ?? 'sender@example.org',
    fromName: over.fromName ?? 'Synthetic Sender',
    to: over.to ?? [{ name: 'Owner', address: 'owner@example.org' }],
    cc: over.cc ?? [],
    replyTo: over.replyTo ?? [],
    date: over.date,
    internalDate: over.internalDate ?? over.date,
    size: over.size ?? 2048,
    flags: over.flags ?? new Set(),
    hasAttachments: false,
    listUnsubscribe: false,
    listUnsubscribeUrl: null,
    listUnsubscribePost: false
  }
}

/**
 * Seeds a deterministic synthetic mailbox matching the baseline benchmark shape
 * (70/15/13/2% INBOX/Sent/Archive/Junk, ~2.5 msgs/thread, 2,000 senders, 300 domains,
 * HTML + plain text bodies, 60% pre-annotated INBOX), with an optional floor on
 * recent unannotated INBOX messages so short runs always have triage work.
 */
export function seedContentionMailbox(
  db: Database.Database,
  options: { total: number; seed?: number; minTriageEligible?: number }
): { totalMessages: number; initialTriageEligible: number } {
  const total = Math.max(10, Math.floor(options.total))
  const r = createRng(options.seed ?? 42)
  const now = Date.now()
  const minTriageEligible = Math.max(0, Math.min(total, options.minTriageEligible ?? 60))

  db.prepare(
    `INSERT INTO accounts (email, provider, credential_type, imap_host, imap_port, smtp_host,
       smtp_port, color, created_at, account_name, ai_enabled)
     VALUES ('owner@example.org', 'imap', 'password', 'imap.test', 993, 'smtp.test', 465, '#000', ?, 'Bench', 1)`
  ).run(now - 400 * 86_400_000)
  const acc = (db.prepare('SELECT id FROM accounts').get() as { id: number }).id
  const folder = (path: string, special: string | null): number =>
    Number(
      db
        .prepare('INSERT INTO folders (account_id, path, special_use) VALUES (?, ?, ?)')
        .run(acc, path, special).lastInsertRowid
    )
  const inbox = folder('INBOX', '\\Inbox')
  const sent = folder('Sent', '\\Sent')
  const archive = folder('Archive', '\\Archive')
  const junk = folder('Junk', '\\Junk')

  const annotate = db.prepare(
    `INSERT OR IGNORE INTO ai_annotations (message_id, category, priority, summary, action_items_json,
       needs_reply, confidence, model, prompt_version, created_at)
     VALUES (?, 'work', 3, 'Kurzfassung', '[]', 0, 0.8, 'bench', ?, ?)`
  )

  const threadRoots: string[] = []
  let triageEligibleCount = 0
  const recentCutoff = now - TRIAGE_WINDOW_MS

  const tx = db.transaction((from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const remaining = total - i
      const forceRecentUnannotated =
        triageEligibleCount < minTriageEligible &&
        remaining <= minTriageEligible - triageEligibleCount
      const roll = r()
      const folderId = forceRecentUnannotated
        ? inbox
        : roll < 0.7
          ? inbox
          : roll < 0.85
            ? sent
            : roll < 0.98
              ? archive
              : junk
      const reply = threadRoots.length > 0 && r() < 0.6
      const parent = reply
        ? threadRoots[Math.floor(r() * Math.min(threadRoots.length, 4000))]
        : null
      const msgId = `<contention-${i}@example.org>`
      const sender = `sender${Math.floor(r() * 2000)}@firma${Math.floor(r() * 300)}.example`
      const date = forceRecentUnannotated
        ? now - (2 * 3600_000 + Math.floor(r() * 14 * 86_400_000))
        : now - Math.floor(r() * 365 * 86_400_000)

      const res = upsertEnvelope(
        db,
        acc,
        folderId,
        makeSyntheticEnvelope({
          uid: i + 1,
          messageId: msgId,
          inReplyTo: parent,
          references: parent ? [parent] : [],
          subject: `${reply ? 'Re: ' : ''}${sentence(r, 4)}`,
          fromAddr: folderId === sent ? 'owner@example.org' : sender,
          fromName: 'Absender Name',
          to: [{ name: null, address: folderId === sent ? sender : 'owner@example.org' }],
          date
        })
      )
      if (!res) continue
      if (!reply) threadRoots.unshift(msgId)
      const text = Array.from({ length: 6 }, () => sentence(r, 14)).join('. ')
      storeBody(db, res.messageId, {
        messageId: msgId,
        inReplyTo: parent,
        references: [],
        subject: null,
        from: null,
        to: [],
        cc: [],
        replyTo: [],
        date,
        text: r() < 0.5 ? text : null,
        html: `<html><body><table><tr><td><p>${text}</p><p>${text}</p><a href="https://x.example/a">Link</a></td></tr></table></body></html>`,
        snippet: text.slice(0, 120),
        attachments: []
      })
      const shouldAnnotate = folderId === inbox && !forceRecentUnannotated && r() < 0.6
      if (shouldAnnotate) {
        annotate.run(res.messageId, PROMPT_VERSION, now)
      } else if (folderId === inbox && date >= recentCutoff) {
        triageEligibleCount += 1
      }
    }
  })

  for (let i = 0; i < total; i += 2000) tx(i, Math.min(total, i + 2000))
  return { totalMessages: total, initialTriageEligible: triageEligibleCount }
}
