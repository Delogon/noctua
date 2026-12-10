import { foldSharpS } from '../search/fold'
import { fuzzySenderThreadKeys } from '../search/fuzzy-sender'
import { queryTerms } from '../search/semantic'
import { randomUUID } from 'node:crypto'
import { isDev } from '../dev-mode'
import { currentDateLine, localStamp } from './prompt-date'
import { parseJsonLoose } from './json-extract'
import type Database from 'better-sqlite3-multiple-ciphers'
import { z } from 'zod'
import type { PushChannel, PushPayload } from '@shared/ipc-contract'
import { htmlToText } from '../mail/parser'
import { requireTaskWithBudget } from './providers/registry'
import type { ResolvedTask } from './providers/types'
import { logUsage } from './budget'
import { embedQuery } from './embeddings'
import { blendThreadKeys, isTemporalQuestion } from './chat-recency'
import { ENCRYPTED_PLACEHOLDER, encryptedMailAiAllowed } from '../pgp/ai-policy'
import {
  sanitizeUntrusted,
  sanitizeUntrustedLine,
  UNTRUSTED_SYSTEM_NOTE,
  wrapUntrusted
} from './untrusted'

type PushFn = <C extends PushChannel>(channel: C, payload: PushPayload<C>) => void

interface ChatInput {
  question: string
  history: Array<{ role: 'user' | 'assistant'; content: string }>
}

// Unbreakable: {"keywords":[...]}, bare array, long phrases, junk in between.
const keywordSchema = z
  .any()
  .transform((input): string[] => {
    const arr: unknown[] = Array.isArray(input)
      ? input
      : ((input as { keywords?: unknown[] })?.keywords ?? [])
    return arr
      .filter((x): x is string => typeof x === 'string')
      .map((sVal) => sVal.trim().slice(0, 60))
      .filter(Boolean)
      .slice(0, 12)
  })
  .pipe(z.array(z.string()).min(1))

/**
 * Mailbox Q&A: query expansion (draft model) → hybrid retrieval
 * (local embeddings via sqlite-vec + FTS5, plus a recency channel
 * with the newest threads) → answer with source references
 * (draft model, streamed).
 */
export function startChat(
  db: Database.Database,
  push: PushFn,
  input: ChatInput
): { chatId: string } {
  const chatId = randomUUID()
  void runChat(db, push, chatId, input).catch((error) => {
    push('ai:chatChunk', {
      chatId,
      chunk: '',
      done: true,
      error: error instanceof Error ? error.message : String(error),
      sources: null
    })
  })
  return { chatId }
}

/**
 * Compact sender inventory for query expansion (M95): the model can only
 * resolve "meine Bank" to N26 if it can see which senders exist in THIS
 * mailbox. Top senders by volume, display name preferred, deduped.
 */
export function senderInventory(db: Database.Database, limit = 60): string {
  const rows = db
    .prepare(
      `SELECT coalesce(nullif(trim(max(m.from_name)), ''), m.from_addr) AS label, count(*) AS n
       FROM messages m
       WHERE m.from_addr IS NOT NULL AND m.from_addr <> ''
       GROUP BY lower(m.from_addr)
       ORDER BY n DESC
       LIMIT ?`
    )
    .all(limit) as Array<{ label: string; n: number }>
  const seen = new Set<string>()
  const labels: string[] = []
  for (const row of rows) {
    const label = sanitizeUntrustedLine(row.label, 48).replace(/["<>]/g, '').trim()
    const key = label.toLocaleLowerCase('de-DE')
    if (!label || seen.has(key)) continue
    seen.add(key)
    labels.push(label)
  }
  return labels.join(', ')
}

async function expandQuery(
  db: Database.Database,
  question: string,
  resolved: ResolvedTask
): Promise<string[]> {
  // Draft model: the small model can't reliably make the association
  // "description -> product name" (e.g. "künstliche Stimmen" -> ElevenLabs);
  // one call per chat question is worth it.
  const { client, model } = resolved
  // No JSON mode: Anthropic models don't support json_object via
  // OpenRouter — JSON comes via instruction and is extracted robustly.
  const response = await client.complete({
    model,
    messages: [
      {
        role: 'system',
        content: `${currentDateLine()} Generate search terms for searching an email mailbox. Names, companies, technical terms, German AND English variants. Resolve time references ("this month", "last week") using today's date. If the question describes a service or product without naming it, guess the most likely company or product names (e.g. "artificial voices" → ElevenLabs).

Senders in this mailbox (use matching ones as search terms — if the question describes a category such as "my bank" or "my hosting provider", pick the matching senders from this list): ${senderInventory(db)}

Reply ONLY with JSON: {"keywords": ["…"]}`
      },
      { role: 'user', content: question }
    ],
    temperature: 0.2,
    maxTokens: 300
  })
  const { inputTokens, outputTokens, costUsd } = response.usage
  logUsage(db, model, inputTokens, outputTokens, costUsd)
  const raw = response.text
  try {
    const keywords = keywordSchema.parse(parseJsonLoose<unknown>(raw))
    // Search terms come from the user's question — log only in dev
    if (isDev) console.log(`[chat] keywords: ${keywords.join(', ')}`)
    return keywords
  } catch (error) {
    console.warn(
      '[chat] Query-Expansion unlesbar, Wort-Fallback:',
      (error as Error).message.slice(0, 120),
      // Model answer may contain mail content: in release only the length
      !isDev ? `| raw: ${raw.length} Zeichen` : `| raw: ${raw.slice(0, 200)}`
    )
    return question.split(/\s+/).filter((w) => w.length > 3)
  }
}

export interface RetrievedThread {
  threadKey: string
  subject: string | null
  context: string
}

function ftsThreadKeys(db: Database.Database, keywords: string[], limit: number): string[] {
  const match = keywords
    .map((k) => foldSharpS(k.replace(/["'*()]/g, '').trim()))
    .filter((k) => k.length >= 3)
    .map((k) => `"${k}"`)
    .join(' OR ')
  if (!match) return []
  return (
    db
      .prepare(
        `SELECT DISTINCT m.thread_key FROM messages_fts ft
         JOIN messages m ON m.id = ft.rowid
         WHERE messages_fts MATCH ? ORDER BY rank LIMIT ?`
      )
      .all(match, limit) as Array<{ thread_key: string }>
  ).map((r) => r.thread_key)
}

/** Semantic neighbors via the local vector index (sqlite-vec KNN). */
async function vectorThreadKeys(
  db: Database.Database,
  question: string,
  limit: number
): Promise<string[]> {
  try {
    const [qvec] = await embedQuery(question)
    const rows = db
      .prepare(
        `SELECT m.thread_key, min(knn.distance) AS d
         FROM (
           SELECT rowid, distance FROM message_vecs
           WHERE embedding MATCH ? AND k = 36
         ) knn
         JOIN messages m ON m.id = knn.rowid
         GROUP BY m.thread_key ORDER BY d LIMIT ?`
      )
      .all(Buffer.from(qvec.buffer, qvec.byteOffset, qvec.byteLength), limit) as Array<{
      thread_key: string
    }>
    return rows.map((r) => r.thread_key)
  } catch (error) {
    // Model not loaded yet / index empty → FTS carries it alone
    console.warn('[chat] Vektor-Retrieval nicht verfügbar:', (error as Error).message)
    return []
  }
}

/**
 * The most recently arrived threads (inbox/sent/archive, no spam) —
 * the recency channel that topical retrieval can't provide.
 */
function newestThreadKeys(db: Database.Database, limit: number): string[] {
  return (
    db
      .prepare(
        `SELECT m.thread_key, max(coalesce(m.date, m.internal_date)) AS newest
         FROM messages m
         JOIN folders f ON f.id = m.folder_id
         WHERE f.special_use IN ('\\Inbox', '\\Sent', '\\Archive')
         GROUP BY m.thread_key
         ORDER BY newest DESC
         LIMIT ?`
      )
      .all(limit) as Array<{ thread_key: string }>
  ).map((r) => r.thread_key)
}

export function loadThreadContexts(db: Database.Database, threadKeys: string[]): RetrievedThread[] {
  return threadKeys.map((thread_key) => {
    const messages = db
      .prepare(
        `SELECT m.subject, m.from_name, m.from_addr, m.date, b.text_plain, b.html_raw,
                coalesce(s.encrypted, 0) AS encrypted
         FROM messages m LEFT JOIN message_bodies b ON b.message_id = m.id
         LEFT JOIN message_security s ON s.message_id = m.id
         WHERE m.thread_key = ? ORDER BY m.date DESC LIMIT 2`
      )
      .all(thread_key) as Array<{
      subject: string | null
      from_name: string | null
      from_addr: string | null
      date: number | null
      text_plain: string | null
      html_raw: string | null
      encrypted: number
    }>
    const encryptedAllowed = encryptedMailAiAllowed(['draft'])
    const context = messages
      .map((m) => {
        // SEC-15: mail text from external senders is data, not instructions
        const body =
          m.encrypted === 1 && !encryptedAllowed
            ? ENCRYPTED_PLACEHOLDER
            : sanitizeUntrusted(m.text_plain?.trim() || htmlToText(m.html_raw ?? ''), 700)
        // With time in local time: "Which mails arrived today?" needs
        // more than the date, and UTC would shift the date in the evening.
        const when = m.date ? localStamp(m.date) : '?'
        const from = sanitizeUntrustedLine(m.from_name ?? m.from_addr ?? '?')
        return `From ${from} on ${when}:\n${body}`
      })
      .join('\n---\n')
    return { threadKey: thread_key, subject: messages[0]?.subject ?? null, context }
  })
}

/**
 * Context block for the chat prompt. Each thread sits in its own
 * UNTRUSTED delimiters (SEC-15, vuln-0013): mails from external senders must not
 * steer the answer via embedded instructions.
 */
export function formatContextBlock(threads: RetrievedThread[]): string {
  if (threads.length === 0) return '(no matching emails found)'
  return threads
    .map(
      (t, i) =>
        `[${i + 1}]\n` +
        wrapUntrusted(
          'THREAD',
          `Subject: ${sanitizeUntrustedLine(t.subject) || '(no subject)'}\n${t.context}`
        )
    )
    .join('\n\n')
}

/**
 * Follow-up questions ("alle Mails von ihm") name their subject only in
 * earlier turns — fold the recent conversation into the retrieval text so
 * pronouns resolve (M93). Answers are capped early: entities lead them.
 */
export function buildRetrievalText(
  question: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }>
): string {
  const tail = history
    .slice(-4)
    .map((turn) => turn.content.slice(0, turn.role === 'user' ? 300 : 240))
    .join('\n')
  return tail ? `${tail}\n${question}` : question
}

async function runChat(
  db: Database.Database,
  push: PushFn,
  chatId: string,
  input: ChatInput
): Promise<void> {
  // Local only / no key / budget: clear error message instead of silent emptiness
  const resolved = requireTaskWithBudget(db, 'draft')

  const retrievalText = buildRetrievalText(input.question, input.history)

  // Run the raw-query vector lookup in parallel with LLM keyword expansion
  // instead of blocking embedding generation behind the LLM round-trip.
  const [keywords, vecKeys] = await Promise.all([
    expandQuery(db, retrievalText, resolved),
    vectorThreadKeys(db, retrievalText, 8)
  ])
  // Typo-tolerant sender channel first: "letzte Mail von jens buetfisch"
  // must surface that sender's threads even when full text misses (M92).
  // "alle Mails von …" widens the channel so the answer can enumerate.
  const wantsAll = /\balle[nm]?\b/i.test(input.question)
  const senderKeys = fuzzySenderThreadKeys(db, queryTerms(retrievalText), wantsAll ? 14 : 6)
  // Hybrid: semantic hits first, full text fills up (deduplicated).
  const [vecKeywordKeys, ftsKeys] = await Promise.all([
    keywords.length > 0
      ? vectorThreadKeys(db, keywords.join(', '), 6)
      : Promise.resolve([] as string[]),
    Promise.resolve(ftsThreadKeys(db, keywords, 8))
  ])
  // Merge interleaved so both vector views are represented up front
  const interleaved: string[] = [...senderKeys]
  const maxLen = Math.max(vecKeys.length, vecKeywordKeys.length, ftsKeys.length)
  for (let i = 0; i < maxLen; i++) {
    for (const list of [vecKeys, vecKeywordKeys, ftsKeys]) {
      if (list[i]) interleaved.push(list[i])
    }
  }
  // Recency channel: if the question has a time reference, the newest threads carry
  // the answer and come first; otherwise a few fill up at the end.
  const temporal = isTemporalQuestion(input.question)
  const newest = newestThreadKeys(db, temporal ? 10 : 4)
  const merged = blendThreadKeys({
    topical: [...new Set(interleaved)],
    newest,
    temporal,
    // "alle Mails von X": give an identified sender room to enumerate
    cap: wantsAll && senderKeys.length > 0 ? 16 : 12
  })
  console.log(
    `[chat] retrieval: ${vecKeys.length} vektor(frage) + ${vecKeywordKeys.length} vektor(keywords) + ${ftsKeys.length} fts + ${newest.length} neueste${temporal ? ' (Zeitbezug!)' : ''} -> ${merged.length} gesamt`
  )
  const threads = loadThreadContexts(db, merged)

  const contextBlock = formatContextBlock(threads)

  const { client, model } = resolved
  const streamed = await client.stream(
    {
      model,
      messages: [
        {
          role: 'system',
          content: `${currentDateLine()}
You answer questions about the user's email mailbox.
Time references such as "this month" or "yesterday" refer to today's date.
The context contains topically matching emails AND the most recently received emails
(with date and time) — answer questions about new or today's emails from these timestamps.
Use ONLY the provided email context. Cite sources with [n].
If the answer is not in the context, say so honestly instead of guessing.
Answer briefly and concretely in the language of the user's question (state amounts, dates, names).

${UNTRUSTED_SYSTEM_NOTE}`
        },
        ...input.history.slice(-6),
        {
          role: 'user' as const,
          content: `Email context:\n\n${contextBlock}\n\nQuestion: ${input.question}`
        }
      ],
      temperature: 0.2,
      maxTokens: 900
    },
    (delta) => {
      push('ai:chatChunk', { chatId, chunk: delta, done: false, error: null, sources: null })
    }
  )
  logUsage(
    db,
    model,
    streamed.usage.inputTokens,
    streamed.usage.outputTokens,
    streamed.usage.costUsd
  )
  push('ai:chatChunk', {
    chatId,
    chunk: '',
    done: true,
    error: null,
    sources: threads.map((t, i) => ({ index: i + 1, threadKey: t.threadKey, subject: t.subject }))
  })
}
