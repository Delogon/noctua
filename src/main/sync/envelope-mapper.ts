import type { FetchMessageObject, MessageAddressObject } from 'imapflow'
import { isTlsPinMismatch } from '../auth/loopback-tls'
import { isReauthError } from '../auth/reauth'
import type { EnvelopeData } from '../mail/ingest'
import type { FetchedMessageHeaderData } from '../db/repos/message-headers'

export const DEFAULT_ENVELOPE_BACKFILL_DAYS = 90
export const SEARCH_BACKFILL_DAYS = 183
/** After this many failed fetches the backfill skips a message (opening it still fetches). */
export const MAX_BODY_ATTEMPTS = 3
/** Larger messages are skipped by the background backfill (parser DoS defense); opening one still fetches it. */
export const MAX_BACKFILL_BODY_BYTES = 64 * 1024 * 1024

/** Upper limit for References — the newest (last) entries suffice for threading. */
const MAX_REFERENCES = 100
const SEARCHABLE_SPECIAL_USES = new Set(['\\Inbox', '\\Sent', '\\Archive'])

export type SyncState = 'idle' | 'connecting' | 'syncing' | 'error' | 'needs-reauth' | 'off'

export interface SyncEvents {
  onState: (state: SyncState, detail: string | null) => void
  onMessagesChanged: (folderId: number | null, threadKeys: string[]) => void
}

export interface FolderRow {
  id: number
  path: string
  special_use: string | null
  uidvalidity: number | null
  uidnext: number | null
  sync_mode: string
  envelope_backfill_since: number | null
  body_backfill_since: number | null
}

export const ENVELOPE_FETCH_OPTIONS: {
  uid: boolean
  flags: boolean
  envelope: boolean
  internalDate: boolean
  size: boolean
  bodyStructure: boolean
  threadId: boolean
  headers: string[]
} = {
  uid: true,
  flags: true,
  envelope: true,
  internalDate: true,
  size: true,
  bodyStructure: true,
  threadId: true,
  headers: ['references', 'list-unsubscribe', 'list-unsubscribe-post']
}

/**
 * Login rejected by the server (imapflow sets `authenticationFailed`)? Then
 * no reconnect loop helps — the user has to provide new credentials.
 */
export function isAuthFailure(error: unknown): boolean {
  const e = error as { authenticationFailed?: unknown; serverResponseCode?: unknown } | null
  return (
    e?.authenticationFailed === true ||
    e?.serverResponseCode === 'AUTHENTICATIONFAILED' ||
    // OAuth refresh failed (invalid_grant / interaction_required)
    isReauthError(error) ||
    // Bridge certificate changed: no retry loop, user confirms via password
    isTlsPinMismatch(error)
  )
}

/**
 * Next messages for the body backfill (parameters: folder id,
 * MAX_BODY_ATTEMPTS, cutoff, excluded ids, limit). Walks the partial index
 * idx_msg_body_pending (only messages without a body) newest first.
 */
export function pendingBodiesSql(excludedCount: number): string {
  const exclusion =
    excludedCount > 0 ? `AND id NOT IN (${Array(excludedCount).fill('?').join(',')})` : ''
  return `SELECT id, uid, thread_key FROM messages
    WHERE folder_id = ? AND body_state = 'none' AND body_attempts < ?
      AND (coalesce(date, internal_date) IS NULL OR coalesce(date, internal_date) >= ?)
      AND coalesce(size, 0) <= ${MAX_BACKFILL_BODY_BYTES}
      ${exclusion}
    ORDER BY coalesce(date, internal_date) DESC, id DESC
    LIMIT ?`
}

export function isSearchableFolder(folder: Pick<FolderRow, 'special_use'>): boolean {
  return folder.special_use !== null && SEARCHABLE_SPECIAL_USES.has(folder.special_use)
}

/**
 * An account's backfill limit as epoch milliseconds: a set
 * sync period (accounts.sync_days) applies to list AND search, 0 means
 * "sync everything" (limit 0). Without a setting the
 * default windows apply (90 days list, 183 days search).
 */
export function backfillCutoff(
  syncDays: number | null | undefined,
  searchable: boolean,
  now = Date.now()
): number {
  if (syncDays === 0) return 0
  const days = syncDays ?? (searchable ? SEARCH_BACKFILL_DAYS : DEFAULT_ENVELOPE_BACKFILL_DAYS)
  return now - days * 24 * 3600 * 1000
}

/**
 * Iterative instead of recursive: BODYSTRUCTURE comes from the server — a deeply
 * nested structure must not trigger a stack overflow that aborts the
 * ingest transaction again on every sync (SEC, vuln-0008).
 */
export function structureHasAttachments(root: unknown): boolean {
  const stack: unknown[] = [root]
  while (stack.length > 0) {
    const node = stack.pop()
    if (!node || typeof node !== 'object') continue
    const n = node as { disposition?: string; childNodes?: unknown[] }
    if (typeof n.disposition === 'string' && n.disposition.toLowerCase() === 'attachment')
      return true
    if (Array.isArray(n.childNodes)) {
      for (const child of n.childNodes) stack.push(child)
    }
  }
  return false
}

export function extractHeader(headers: Buffer | undefined, name: string): string | null {
  if (!headers) return null
  const pattern = new RegExp(`^${name}:[ \\t]*((?:[^\\r\\n]|\\r?\\n[ \\t])+)`, 'im')
  return headers.toString('binary').match(pattern)?.[1] ?? null
}

export function extractReferences(headers: Buffer | undefined): string[] {
  const refs = extractHeader(headers, 'references')?.match(/<[^<>]+>/g) ?? []
  return refs.length > MAX_REFERENCES ? refs.slice(-MAX_REFERENCES) : refs
}

export function mapHeaderAddresses(list?: MessageAddressObject[]): FetchedMessageHeaderData['to'] {
  return (list ?? [])
    .filter((address) => address.address)
    .map((address) => ({
      name: address.name?.trim() || null,
      address: address.address!.toLowerCase()
    }))
}

export function rawHeaderBlock(source: Buffer): Buffer {
  const crlfBoundary = source.indexOf('\r\n\r\n')
  if (crlfBoundary >= 0) return source.subarray(0, crlfBoundary)
  const lfBoundary = source.indexOf('\n\n')
  return lfBoundary >= 0 ? source.subarray(0, lfBoundary) : source
}

export function toEnvelopeData(msg: FetchMessageObject): EnvelopeData {
  const env = msg.envelope
  const from = env?.from?.[0]
  const mapAddr = (list?: Array<{ name?: string; address?: string }>): EnvelopeData['to'] =>
    (list ?? [])
      .filter((a) => a.address)
      .map((a) => ({ name: a.name?.trim() || null, address: a.address!.toLowerCase() }))
  return {
    uid: msg.uid,
    gmMsgid: msg.emailId ?? null,
    gmThrid: msg.threadId ?? null,
    messageId: env?.messageId ?? null,
    inReplyTo: env?.inReplyTo ?? null,
    references: extractReferences(msg.headers),
    subject: env?.subject ?? null,
    fromAddr: from?.address?.toLowerCase() ?? null,
    fromName: from?.name?.trim() || from?.address?.toLowerCase() || null,
    to: mapAddr(env?.to),
    cc: mapAddr(env?.cc),
    replyTo: mapAddr(env?.replyTo),
    date: env?.date ? new Date(env.date).getTime() : null,
    internalDate: msg.internalDate ? new Date(msg.internalDate).getTime() : null,
    size: msg.size ?? null,
    flags: msg.flags ?? new Set(),
    hasAttachments: structureHasAttachments(msg.bodyStructure),
    listUnsubscribe: extractHeader(msg.headers, 'list-unsubscribe') !== null,
    listUnsubscribeUrl: extractHeader(msg.headers, 'list-unsubscribe'),
    listUnsubscribePost:
      extractHeader(msg.headers, 'list-unsubscribe-post')?.toLowerCase().includes('one-click') ??
      false
  }
}
