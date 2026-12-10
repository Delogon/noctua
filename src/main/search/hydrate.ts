import type Database from 'better-sqlite3-multiple-ciphers'
import type { SemanticSearchHit, SemanticSearchSignal } from '@shared/types'
import { htmlToText } from '../mail/parser'
import { foldSharpS } from './fold'
import type { FusedSearchCandidate } from './ranking'
import { SEARCHABLE_MESSAGE_SQL } from './searchable'

export interface SearchRow {
  message_id: number
  thread_key: string
  account_id: number
  account_name: string | null
  account_email: string
  special_use: string | null
  subject: string | null
  from_name: string | null
  from_addr: string | null
  mail_date: number | null
  snippet: string | null
  text_plain: string | null
  html_raw: string | null
  attachment_names: string
}

export interface SearchMetaRow {
  message_id: number
  thread_key: string
  mail_date: number | null
}

/**
 * Lightweight Stage-1 lookup for thread deduplication: fetches only `thread_key`
 * and effective date for ranked candidates without touching `message_bodies`,
 * `attachments`, or `accounts`. `+m.folder_id` keeps the plan on rowid seeks.
 * Exported for the plan test.
 */
export function searchMetaSql(count: number): string {
  const placeholders = Array.from({ length: count }, () => '?').join(',')
  return `SELECT m.id AS message_id, m.thread_key,
              coalesce(m.date, m.internal_date) AS mail_date
       FROM messages m
       JOIN folders f ON f.id = +m.folder_id
       WHERE m.id IN (${placeholders})
         AND ${SEARCHABLE_MESSAGE_SQL}`
}

export function loadSearchMeta(
  db: Database.Database,
  messageIds: number[]
): Map<number, SearchMetaRow> {
  if (messageIds.length === 0) return new Map()
  const rows = db.prepare(searchMetaSql(messageIds.length)).all(...messageIds) as SearchMetaRow[]
  return new Map(rows.map((row) => [row.message_id, row]))
}

/**
 * Loads the result rows for a list of message ids. `+m.account_id` and
 * `+m.folder_id` keep the plan on rowid seeks for the id list: with planner
 * statistics SQLite otherwise walks every message of each account instead.
 * Exported for the plan test.
 */
export function searchRowsSql(count: number): string {
  const placeholders = Array.from({ length: count }, () => '?').join(',')
  return `SELECT m.id AS message_id, m.thread_key, m.account_id,
              a.account_name, a.email AS account_email, f.special_use,
              m.subject, m.from_name, m.from_addr,
              coalesce(m.date, m.internal_date) AS mail_date,
              m.snippet, b.text_plain, b.html_raw,
              coalesce((
                SELECT group_concat(a2.filename, ' ')
                FROM attachments a2
                WHERE a2.message_id = m.id AND a2.filename IS NOT NULL
              ), '') AS attachment_names
       FROM messages m
       JOIN accounts a ON a.id = +m.account_id
       JOIN folders f ON f.id = +m.folder_id
       LEFT JOIN message_bodies b ON b.message_id = m.id
       WHERE m.id IN (${placeholders})
         AND ${SEARCHABLE_MESSAGE_SQL}`
}

export function loadSearchRows(
  db: Database.Database,
  messageIds: number[]
): Map<number, SearchRow> {
  if (messageIds.length === 0) return new Map()
  const rows = db.prepare(searchRowsSql(messageIds.length)).all(...messageIds) as SearchRow[]
  return new Map(rows.map((row) => [row.message_id, row]))
}

function compactText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

export function evidenceExcerpt(row: SearchRow, terms: string[], maxLength = 240): string {
  const messageText =
    row.text_plain?.trim() || htmlToText(row.html_raw ?? '') || row.snippet || row.subject || ''
  const body = compactText(
    `${messageText}${row.attachment_names ? ` Anhang: ${row.attachment_names}` : ''}`
  )
  if (body.length <= maxLength) return body

  const lower = body.toLocaleLowerCase('de-DE')
  const foldedLower = foldSharpS(lower)
  const positions = terms
    .map((term) => {
      const needle = term.toLocaleLowerCase('de-DE')
      const direct = lower.indexOf(needle)
      // ß/ss-folded fallback: the offset drifts by one per preceding ß,
      // which is fine for positioning a 240-char excerpt window.
      return direct >= 0 ? direct : foldedLower.indexOf(foldSharpS(needle))
    })
    .filter((position) => position >= 0)
  const firstMatch = positions.length > 0 ? Math.min(...positions) : 0
  const start = Math.max(0, firstMatch - 64)
  const end = Math.min(body.length, start + maxLength)
  return `${start > 0 ? '…' : ''}${body.slice(start, end).trim()}${end < body.length ? '…' : ''}`
}

function mailboxFor(specialUse: string | null): SemanticSearchHit['mailbox'] {
  switch ((specialUse ?? '').toLocaleLowerCase('de-DE').replace(/^\\/, '')) {
    case 'inbox':
      return 'inbox'
    case 'sent':
      return 'sent'
    case 'archive':
      return 'archive'
    default:
      return 'other'
  }
}

function containsTerm(text: string | null, terms: string[]): boolean {
  const normalized = foldSharpS((text ?? '').toLocaleLowerCase('de-DE'))
  return terms.some((term) => normalized.includes(foldSharpS(term)))
}

function matchingTermCount(row: SearchRow, terms: string[]): number {
  const body = compactText(
    `${row.subject ?? ''} ${row.from_name ?? ''} ${row.from_addr ?? ''} ${row.text_plain ?? ''} ${row.snippet ?? ''} ${row.attachment_names}`
  ).toLocaleLowerCase('de-DE')
  return terms.filter((term) => body.includes(term)).length
}

export function buildSearchHits(
  winningEntries: Array<{ candidate: FusedSearchCandidate }>,
  rowsById: Map<number, SearchRow>,
  terms: string[]
): SemanticSearchHit[] {
  return winningEntries.flatMap(({ candidate }): SemanticSearchHit[] => {
    const row = rowsById.get(candidate.messageId)
    if (!row) return []
    const signals: SemanticSearchSignal[] = [...candidate.signals]
    if (containsTerm(row.subject, terms)) signals.push('subject')
    if (containsTerm(`${row.from_name ?? ''} ${row.from_addr ?? ''}`, terms)) {
      signals.push('sender')
    }
    const clear =
      (signals.includes('semantic') && signals.includes('fulltext')) ||
      signals.includes('subject') ||
      signals.includes('sender') ||
      (signals.includes('fulltext') && matchingTermCount(row, terms) >= 2)

    return [
      {
        messageId: row.message_id,
        threadKey: row.thread_key,
        accountId: row.account_id,
        accountName: row.account_name?.trim() || row.account_email,
        mailbox: mailboxFor(row.special_use),
        subject: row.subject,
        fromName: row.from_name,
        fromAddr: row.from_addr,
        date: row.mail_date,
        excerpt: evidenceExcerpt(row, terms),
        signals: [...new Set(signals)],
        confidence: clear ? 'clear' : 'possible'
      }
    ]
  })
}
