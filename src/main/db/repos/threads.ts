import type Database from 'better-sqlite3-multiple-ciphers'
import { isSecurityNotification } from './tasks'
import { taskAddresseeVerdict } from '../../ai/addressee'
import type {
  AiCategory,
  FolderListItem,
  MessageDetail,
  Recipient,
  ThreadListItem
} from '@shared/types'
import { folderLeaf, folderRole } from '@shared/folder-roles'
import { htmlToText } from '../../mail/parser'
import { isForwardWithoutRequest, textBeforeForwardedMessage } from '../../mail/forwarded'
import { isVisibleMailAttachment } from '../../mail/attachment-visibility'
import { metrics } from '../../diagnostics/metrics'
import { isSenderDomainVerified } from './message-headers'

interface ThreadAggRow {
  thread_key: string
  account_id: number
  max_date: number
  cnt: number
  unread_cnt: number
  flagged: number
  has_att: number
}

function parseRecipients(json: string | null): Recipient[] {
  if (!json) return []
  try {
    return (JSON.parse(json) as Array<{ name?: string | null; address?: string }>)
      .filter((r) => r.address)
      .map((r) => ({ name: r.name ?? null, address: r.address! }))
  } catch {
    return []
  }
}

/** Up to three recipient labels (name, else address) from a to_json value. */
function recipientLabels(json: string | null): string[] {
  if (!json) return []
  try {
    return (JSON.parse(json) as Array<{ name?: string; address?: string }>)
      .map((x) => x.name || x.address || '')
      .filter(Boolean)
      .slice(0, 3)
  } catch {
    return []
  }
}

/** Thread keys of the current page as a JSON array parameter for `json_each`. */
const PAGE_KEYS = 'SELECT value FROM json_each(?)'

interface TaskCandidate {
  thread_key: string
  message_id: number
  status: string
  title: string
  due_date: string | null
  subject: string | null
}

interface ActionCandidate {
  thread_key: string
  message_id: number
  label: string | null
  due: string | null
  addressed_to_me: number
  to_json: string | null
  cc_json: string | null
  from_addr: string | null
  subject: string | null
  special_use: string | null
  account_email: string | null
  account_display_name: string | null
  account_name: string | null
}

/**
 * Builds the list rows for one page with a fixed number of set-based queries
 * (was ~8 queries per thread, ~2,400 statements for 300 rows). Every query
 * looks at all messages of the thread, independent of the listed folder, and
 * orders ties like the old per-thread queries did: newest date, then newest id.
 */
function buildThreadItems(db: Database.Database, aggs: ThreadAggRow[]): ThreadListItem[] {
  if (aggs.length === 0) return []
  const keys = JSON.stringify(aggs.map((agg) => agg.thread_key))

  const latest = new Map(
    (
      db
        .prepare(
          `SELECT thread_key, subject, snippet FROM (
             SELECT m.thread_key, m.subject, m.snippet,
                    row_number() OVER (PARTITION BY m.thread_key ORDER BY m.date DESC, m.id DESC) rn
             FROM messages m WHERE m.thread_key IN (${PAGE_KEYS})
           ) WHERE rn = 1`
        )
        .all(keys) as Array<{ thread_key: string; subject: string | null; snippet: string | null }>
    ).map((row) => [row.thread_key, row])
  )

  const toJson = new Map(
    (
      db
        .prepare(
          `SELECT thread_key, to_json FROM (
             SELECT m.thread_key, m.to_json,
                    row_number() OVER (PARTITION BY m.thread_key ORDER BY m.date DESC, m.id DESC) rn
             FROM messages m WHERE m.thread_key IN (${PAGE_KEYS}) AND m.to_json IS NOT NULL
           ) WHERE rn = 1`
        )
        .all(keys) as Array<{ thread_key: string; to_json: string }>
    ).map((row) => [row.thread_key, row.to_json])
  )

  // Up to three distinct sender names, ordered by their most recent message
  const fromNames = new Map<string, string[]>()
  for (const row of db
    .prepare(
      `SELECT thread_key, from_name FROM (
         SELECT thread_key, from_name,
                row_number() OVER (PARTITION BY thread_key ORDER BY min(pos)) rk
         FROM (
           SELECT m.thread_key, m.from_name,
                  row_number() OVER (PARTITION BY m.thread_key ORDER BY m.date DESC, m.id DESC) pos
           FROM messages m WHERE m.thread_key IN (${PAGE_KEYS}) AND m.from_name IS NOT NULL
         )
         GROUP BY thread_key, from_name
       ) WHERE rk <= 3 ORDER BY thread_key, rk`
    )
    .all(keys) as Array<{ thread_key: string; from_name: string }>) {
    const list = fromNames.get(row.thread_key) ?? []
    list.push(row.from_name)
    fromNames.set(row.thread_key, list)
  }

  const accounts = db.prepare('SELECT id, color, email FROM accounts').all() as Array<{
    id: number
    color: string | null
    email: string
  }>
  const colors = new Map(accounts.map((row) => [row.id, row.color]))
  const ownEmails = new Set(accounts.map((row) => asciiLower(row.email)))
  const isOwnMail = (
    fromAddr: string | null | undefined,
    specialUse: string | null | undefined
  ): boolean => {
    if (specialUse === '\\Sent') return true
    if (!fromAddr) return false
    return ownEmails.has(asciiLower(fromAddr.trim()))
  }

  // AI view of the thread: category/summary of the newest annotated message,
  // priority as the maximum across the thread; user override beats the model.
  const ai = new Map(
    (
      db
        .prepare(
          `SELECT thread_key, cat, summary, needs_reply, max_priority FROM (
             SELECT m.thread_key, coalesce(a.user_override_category, a.category) cat, a.summary,
                    a.needs_reply, max(a.priority) OVER (PARTITION BY m.thread_key) max_priority,
                    row_number() OVER (PARTITION BY m.thread_key ORDER BY m.date DESC, m.id DESC) rn
             FROM ai_annotations a JOIN messages m ON m.id = a.message_id
             WHERE m.thread_key IN (${PAGE_KEYS})
           ) WHERE rn = 1`
        )
        .all(keys) as Array<{
        thread_key: string
        cat: string
        summary: string | null
        needs_reply: number
        max_priority: number | null
      }>
    ).map((row) => [row.thread_key, row])
  )

  // Letterpress: the owl's task suggestion + decision state.
  // accepted/dismissed = a task exists with its source in this thread;
  // suggested = annotation has action_items, but no task yet.
  const tasks = new Map(
    (
      db
        .prepare(
          `SELECT thread_key, message_id, status, title, due_date, subject FROM (
             SELECT m.thread_key, m.id message_id, t.status, t.title, t.due_date, m.subject,
                    row_number() OVER (PARTITION BY m.thread_key ORDER BY t.created_at DESC, t.id DESC) rn
             FROM tasks t
             JOIN messages m ON t.source_kind = 'mail' AND m.id = t.source_id
             JOIN folders f ON f.id = m.folder_id
             WHERE m.thread_key IN (${PAGE_KEYS})
               AND coalesce(f.special_use, '') <> '\\Sent'
               AND NOT EXISTS (SELECT 1 FROM accounts own WHERE lower(own.email) = lower(m.from_addr))
           ) WHERE rn = 1`
        )
        .all(keys) as TaskCandidate[]
    ).map((row) => [row.thread_key, row])
  )
  const actions = new Map(
    (
      db
        .prepare(
          `SELECT * FROM (
             SELECT m.thread_key, m.id message_id,
                    json_extract(a.action_items_json, '$[0].title') label,
                    json_extract(a.action_items_json, '$[0].due') due,
                    a.addressed_to_me, m.to_json, m.cc_json, m.from_addr, m.subject, f.special_use,
                    acc.email account_email, acc.display_name account_display_name, acc.account_name,
                    row_number() OVER (PARTITION BY m.thread_key ORDER BY m.date DESC, m.id DESC) rn
             FROM ai_annotations a JOIN messages m ON m.id = a.message_id
             JOIN folders f ON f.id = m.folder_id
             LEFT JOIN accounts acc ON acc.id = m.account_id
             WHERE m.thread_key IN (${PAGE_KEYS})
               AND json_array_length(coalesce(a.action_items_json, '[]')) > 0
           ) WHERE rn = 1`
        )
        .all(keys) as ActionCandidate[]
    ).map((row) => [row.thread_key, row])
  )

  // Body text only for the few messages that carry a task or an action item
  const bodyIds = [...tasks.values(), ...actions.values()].map((row) => row.message_id)
  const bodies = new Map<number, string>()
  if (bodyIds.length > 0) {
    for (const row of db
      .prepare(
        `SELECT message_id, text_plain, html_raw FROM message_bodies
         WHERE message_id IN (${PAGE_KEYS})`
      )
      .all(JSON.stringify([...new Set(bodyIds)])) as Array<{
      message_id: number
      text_plain: string | null
      html_raw: string | null
    }>) {
      bodies.set(row.message_id, row.text_plain?.trim() || htmlToText(row.html_raw ?? ''))
    }
  }
  const bodyOf = (messageId: number): string => bodies.get(messageId) ?? ''

  return aggs.map((agg) => {
    const last = latest.get(agg.thread_key)
    const toNames = recipientLabels(toJson.get(agg.thread_key) ?? null)
    const annotation = ai.get(agg.thread_key)
    const taskRow = tasks.get(agg.thread_key)
    const actionItem = actions.get(agg.thread_key)

    let taskState: 'suggested' | 'accepted' | 'dismissed' | 'none' = 'none'
    let suggestedTask: { label: string; due: string | null } | null = null
    const visibleTask =
      taskRow && !isForwardWithoutRequest(taskRow.subject, bodyOf(taskRow.message_id))
        ? taskRow
        : undefined
    if (visibleTask) {
      taskState = visibleTask.status === 'dismissed' ? 'dismissed' : 'accepted'
      suggestedTask = { label: visibleTask.title, due: visibleTask.due_date }
    } else if (
      actionItem?.label &&
      !isSecurityNotification(last?.subject) &&
      // Addressee gate: 'none' (distribution list/Bcc, CC only, other salutation)
      // shows no suggestion either; 'suggest' and 'create' allow the strip.
      taskAddresseeVerdict({
        accountEmail: actionItem.account_email,
        displayName: actionItem.account_display_name,
        accountName: actionItem.account_name,
        toJson: actionItem.to_json,
        ccJson: actionItem.cc_json,
        bodyText: textBeforeForwardedMessage(actionItem.subject, bodyOf(actionItem.message_id)),
        addressedToMe: actionItem.addressed_to_me !== 0
      }) !== 'none' &&
      !isOwnMail(actionItem.from_addr, actionItem.special_use) &&
      !isForwardWithoutRequest(actionItem.subject, bodyOf(actionItem.message_id))
    ) {
      taskState = 'suggested'
      suggestedTask = { label: actionItem.label, due: actionItem.due }
    }

    return {
      threadKey: agg.thread_key,
      accountId: agg.account_id,
      accountColor: colors.get(agg.account_id) ?? '#7c7ff2',
      subject: last?.subject ?? null,
      snippet: last?.snippet ?? null,
      fromNames: fromNames.get(agg.thread_key) ?? [],
      toNames,
      date: agg.max_date,
      messageCount: agg.cnt,
      unread: agg.unread_cnt > 0,
      flagged: agg.flagged === 1,
      hasAttachments: agg.has_att === 1,
      aiCategory: (annotation?.cat as AiCategory) ?? null,
      aiPriority: annotation ? annotation.max_priority : null,
      aiSummary: annotation?.summary ?? null,
      needsReply: annotation?.needs_reply === 1,
      suggestedTask,
      taskState
    }
  })
}

const THREAD_AGG_SELECT = `
  SELECT m.thread_key, m.account_id,
         max(coalesce(m.date, m.internal_date, 0)) AS max_date,
         count(*) AS cnt,
         sum(CASE WHEN m.seen = 0 THEN 1 ELSE 0 END) AS unread_cnt,
         max(m.flagged) AS flagged,
         max(m.has_attachments) AS has_att
  FROM messages m`

const MBOX_SPECIAL: Record<'inbox' | 'sent' | 'spam', string> = {
  inbox: '\\Inbox',
  sent: '\\Sent',
  spam: '\\Junk'
}

/** Matches SQLite's ASCII-only lower() function. */
function asciiLower(value: string): string {
  return value.replace(/[A-Z]/g, (c) => c.toLowerCase())
}

interface FolderKeyRow {
  eff_date: number
  thread_key: string
}

interface FolderCursor {
  iter: IterableIterator<FolderKeyRow>
  head: FolderKeyRow
}

/**
 * Matches SQLite's default BINARY collation (UTF-8 byte order) rather than
 * JavaScript's UTF-16 code-unit comparison or localeCompare.
 */
export function compareSqliteBinary(a: string, b: string): number {
  if (a === b) return 0
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
}

/**
 * Descending order matching `ORDER BY coalesce(date, internal_date, 0) DESC, thread_key DESC`.
 * Returns > 0 when `a` ranks ahead of `b`.
 */
function compareFolderKeyRows(a: FolderKeyRow, b: FolderKeyRow): number {
  if (a.eff_date !== b.eff_date) return a.eff_date > b.eff_date ? 1 : -1
  return compareSqliteBinary(a.thread_key, b.thread_key)
}

function heapSiftUp(heap: FolderCursor[], idx: number): void {
  let i = idx
  while (i > 0) {
    const parent = (i - 1) >> 1
    if (compareFolderKeyRows(heap[i].head, heap[parent].head) <= 0) break
    const tmp = heap[i]
    heap[i] = heap[parent]
    heap[parent] = tmp
    i = parent
  }
}

function heapSiftDown(heap: FolderCursor[], idx: number): void {
  const n = heap.length
  let i = idx
  for (;;) {
    const left = (i << 1) + 1
    const right = left + 1
    let best = i
    if (left < n && compareFolderKeyRows(heap[left].head, heap[best].head) > 0) best = left
    if (right < n && compareFolderKeyRows(heap[right].head, heap[best].head) > 0) best = right
    if (best === i) break
    const tmp = heap[i]
    heap[i] = heap[best]
    heap[best] = tmp
    i = best
  }
}

/**
 * Step 1 cursor query: streams a single folder's (effective date, thread_key)
 * directly from covering index `idx_msg_folder_effdate_thread` with zero table
 * probes and zero temp B-trees.
 */
export const THREAD_TOP_KEYS_BY_FOLDER_SQL = `SELECT coalesce(date, internal_date, 0) AS eff_date, thread_key
  FROM messages
  WHERE folder_id = ?
  ORDER BY coalesce(date, internal_date, 0) DESC, thread_key DESC`

/**
 * Step 2 aggregate query: computes live per-thread counts/flags/max_date for ONLY
 * the winning `thread_key`s in the selected folders. Unary `+` on `folder_id`
 * and `account_id` pins the planner to `idx_msg_thread (thread_key=?)` both
 * before and after ANALYZE.
 */
export function threadAggregateInFoldersSql(
  folderCount: number,
  hasAccountFilter: boolean
): string {
  if (folderCount <= 0) {
    throw new RangeError('threadAggregateInFoldersSql requires at least one folder')
  }
  const folderClause =
    folderCount === 1
      ? '+m.folder_id = ?'
      : `+m.folder_id IN (${Array.from({ length: folderCount }, () => '?').join(', ')})`
  const accountClause = hasAccountFilter ? ' AND +m.account_id = ?' : ''
  return `${THREAD_AGG_SELECT}
  WHERE m.thread_key IN (${PAGE_KEYS})
    AND ${folderClause}${accountClause}
  GROUP BY m.thread_key
  ORDER BY max_date DESC, m.thread_key DESC`
}

/**
 * Exact date-ordered K-way descending merge across the selected folder cursors.
 *
 * Index-row bound: visits every index entry strictly above the k-th winning
 * thread's cutoff `(d_k, key_k)` (all of which belong to the winning k-1 threads),
 * plus the k-th winning row itself and at most `folderIds.length - 1` lookahead
 * heads. Bounded above by `min(N_F, sum_{i=1..k} count_F(T_i) + F - 1)`.
 * Under long runs of repeated thread keys (mega-threads), correctness takes
 * precedence and the scan advances through the repeated keys rather than
 * applying a lossy pre-limit.
 */
export function selectTopThreadKeys(
  db: Database.Database,
  folderIds: readonly number[],
  limit: number
): { keys: string[]; scanned: number } {
  if (folderIds.length === 0 || Number.isNaN(limit) || limit <= 0) {
    return { keys: [], scanned: 0 }
  }
  const maxKeys = Number.isFinite(limit) ? Math.floor(limit) : Number.POSITIVE_INFINITY
  if (maxKeys <= 0) return { keys: [], scanned: 0 }

  const picked = new Set<string>()
  let scanned = 0

  if (folderIds.length === 1) {
    const iter = db
      .prepare(THREAD_TOP_KEYS_BY_FOLDER_SQL)
      .iterate(folderIds[0]) as IterableIterator<FolderKeyRow>
    let closeError: unknown
    try {
      for (const row of iter) {
        scanned += 1
        picked.add(row.thread_key)
        if (picked.size >= maxKeys) break
      }
    } finally {
      try {
        iter.return?.()
      } catch (err) {
        closeError = err
      }
    }
    if (closeError !== undefined) throw closeError
    return { keys: [...picked], scanned }
  }

  // Each folder prepares its own Statement instance so cursors safely interleave
  // in better-sqlite3 (one Statement handle cannot run concurrent iterators).
  const opened: IterableIterator<FolderKeyRow>[] = []
  const heap: FolderCursor[] = []
  let closeError: unknown
  try {
    for (const fid of folderIds) {
      const iter = db
        .prepare(THREAD_TOP_KEYS_BY_FOLDER_SQL)
        .iterate(fid) as IterableIterator<FolderKeyRow>
      opened.push(iter)
      const first = iter.next()
      if (!first.done) {
        scanned += 1
        heap.push({ iter, head: first.value })
        heapSiftUp(heap, heap.length - 1)
      }
    }

    while (heap.length > 0 && picked.size < maxKeys) {
      const top = heap[0]
      picked.add(top.head.thread_key)
      if (picked.size >= maxKeys) break
      const next = top.iter.next()
      if (!next.done) {
        scanned += 1
        top.head = next.value
        heapSiftDown(heap, 0)
      } else {
        const last = heap.pop()!
        if (heap.length > 0) {
          heap[0] = last
          heapSiftDown(heap, 0)
        }
      }
    }
  } finally {
    for (const iter of opened) {
      try {
        iter.return?.()
      } catch (err) {
        if (closeError === undefined) closeError = err
      }
    }
  }
  if (closeError !== undefined) throw closeError

  return { keys: [...picked], scanned }
}

function resolveTargetFolderIds(
  db: Database.Database,
  accountId: number | undefined,
  mbox: 'inbox' | 'sent' | 'spam',
  folderId: number | undefined
): number[] {
  if (folderId != null) {
    if (accountId != null) {
      return db
        .prepare('SELECT id FROM folders WHERE id = ? AND account_id = ?')
        .pluck()
        .all(folderId, accountId) as number[]
    }
    return db.prepare('SELECT id FROM folders WHERE id = ?').pluck().all(folderId) as number[]
  }
  if (accountId != null) {
    return db
      .prepare('SELECT id FROM folders WHERE special_use = ? AND account_id = ?')
      .pluck()
      .all(MBOX_SPECIAL[mbox], accountId) as number[]
  }
  return db
    .prepare('SELECT id FROM folders WHERE special_use = ?')
    .pluck()
    .all(MBOX_SPECIAL[mbox]) as number[]
}

export function listThreads(
  db: Database.Database,
  limit: number,
  accountId?: number,
  mbox: 'inbox' | 'sent' | 'spam' = 'inbox',
  folderId?: number
): ThreadListItem[] {
  if (Number.isNaN(limit) || limit <= 0) return []
  // Folder view: exactly one folder. Otherwise the unified view across the
  // special-use folders — \Junk thus only shows up when SPAM is explicitly selected.
  const folderIds = resolveTargetFolderIds(db, accountId, mbox, folderId)
  if (folderIds.length === 0) return []

  const endTopKeys = metrics.span('db.threads.topKeys')
  let top: { keys: string[]; scanned: number } = { keys: [], scanned: 0 }
  try {
    top = selectTopThreadKeys(db, folderIds, limit)
  } finally {
    endTopKeys({
      folders: folderIds.length,
      scanned: top.scanned,
      picked: top.keys.length
    })
  }
  if (top.keys.length === 0) return []

  const params: unknown[] = [JSON.stringify(top.keys), ...folderIds]
  if (accountId != null) params.push(accountId)
  const rows = db
    .prepare(threadAggregateInFoldersSql(folderIds.length, accountId != null))
    .all(...params) as ThreadAggRow[]
  return metrics.time('db.threads.buildItems', () => buildThreadItems(db, rows), {
    rows: rows.length
  })
}

/**
 * Folder tree per account for the folder view: only folders with envelopes
 * (full sync). Trash/Drafts/"All Mail" stay out.
 */
export const LIST_FOLDERS_SQL = `SELECT f.id, f.account_id, f.path, f.delimiter, f.special_use,
       count(DISTINCT m.thread_key) AS threads,
       count(DISTINCT CASE WHEN m.seen = 0 THEN m.thread_key END) AS unread
  FROM folders f LEFT JOIN messages m ON m.folder_id = f.id
  WHERE f.sync_mode = 'full'
  GROUP BY f.id
  ORDER BY f.account_id, f.path COLLATE NOCASE`

export function listFolders(db: Database.Database): FolderListItem[] {
  const rows = db.prepare(LIST_FOLDERS_SQL).all() as Array<{
    id: number
    account_id: number
    path: string
    delimiter: string | null
    special_use: string | null
    threads: number
    unread: number
  }>
  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    path: r.path,
    name: folderLeaf(r.path, r.delimiter),
    delimiter: r.delimiter,
    role: folderRole(r.special_use),
    threadCount: r.threads,
    unreadCount: r.unread
  }))
}

/** Setting: sender approval for remote images only with an authenticated From domain. */
export const REMOTE_IMAGES_VERIFIED_ONLY_KEY = 'mail.remoteImagesVerifiedOnly'

export function imagesAllowKey(addr: string): string {
  return `images.allow.${addr.toLowerCase()}`
}

interface ThreadMessageRow {
  id: number
  account_id: number
  folder_id: number
  subject: string | null
  from_name: string | null
  from_addr: string | null
  to_json: string | null
  cc_json: string | null
  reply_to: string | null
  date: number | null
  seen: number
  flagged: number
  has_attachments: number
  body_state: 'none' | 'full' | null
  list_unsubscribe: number
  text_plain: string | null
  html_raw: string | null
  raw_headers: string | null
  raw_headers_truncated: number
  sec_format: 'pgp-mime' | 'inline' | 'smime' | null
  sec_encrypted: number | null
  sec_decryption: 'none' | 'ok' | 'failed' | null
  sec_signature: 'none' | 'valid' | 'invalid' | 'unknown_key' | 'mismatch' | null
  sec_signer_fpr: string | null
  sec_signer_addr: string | null
}

interface ThreadAttachmentRow {
  message_id: number
  id: number
  filename: string | null
  mime_type: string | null
  size: number | null
  content_id: string | null
}

export function getThreadMessages(db: Database.Database, threadKey: string): MessageDetail[] {
  const rows = db
    .prepare(
      `SELECT m.id, m.account_id, m.folder_id, m.subject, m.from_name, m.from_addr,
              m.to_json, m.cc_json, m.reply_to, m.date, m.seen, m.flagged, m.has_attachments,
              m.body_state, m.list_unsubscribe, b.text_plain, b.html_raw,
              h.raw_headers, h.raw_headers_truncated,
              s.format AS sec_format, s.encrypted AS sec_encrypted, s.decryption AS sec_decryption,
              s.signature AS sec_signature, s.signer_fingerprint AS sec_signer_fpr,
              s.signer_address AS sec_signer_addr
       FROM messages m
       LEFT JOIN message_bodies b ON b.message_id = m.id
       LEFT JOIN message_header_details h ON h.message_id = m.id
       LEFT JOIN message_security s ON s.message_id = m.id
       WHERE m.thread_key = ?
       ORDER BY coalesce(m.date, m.internal_date, 0) ASC`
    )
    .all(threadKey) as ThreadMessageRow[]
  if (rows.length === 0) return []

  const attachmentsByMessage = new Map<number, ThreadAttachmentRow[]>()
  const attachmentRows = db
    .prepare(
      `SELECT message_id, id, filename, mime_type, size, content_id
       FROM attachments
       WHERE message_id IN (SELECT value FROM json_each(?))
       ORDER BY message_id, CAST(part_id AS INTEGER), id`
    )
    .all(JSON.stringify(rows.map((r) => r.id))) as ThreadAttachmentRow[]
  for (const att of attachmentRows) {
    let list = attachmentsByMessage.get(att.message_id)
    if (!list) {
      list = []
      attachmentsByMessage.set(att.message_id, list)
    }
    list.push(att)
  }

  const settingKeys = new Set<string>([
    'privacy.localOnly',
    'mail.remoteImagesDefault',
    REMOTE_IMAGES_VERIFIED_ONLY_KEY
  ])
  for (const r of rows) settingKeys.add(imagesAllowKey(r.from_addr ?? ''))
  const settingsMap = new Map<string, string>()
  const settingRows = db
    .prepare('SELECT key, value FROM settings WHERE key IN (SELECT value FROM json_each(?))')
    .all(JSON.stringify([...settingKeys])) as Array<{ key: string; value: string }>
  for (const s of settingRows) settingsMap.set(s.key, s.value)

  // Local only: no automatic remote images — neither sender approval nor
  // the global default apply; "show images" per message stays possible.
  const localOnly = settingsMap.get('privacy.localOnly') === '1'
  const remoteDefault = settingsMap.get('mail.remoteImagesDefault') === '1'
  // SEC-9: the per-sender approval only applies when the receiving server
  // authenticated the From domain (DMARC, or aligned DKIM) — otherwise anyone
  // could spoof an allowed sender to load tracking images. On by default;
  // only an explicit '0' falls back to the plain From address.
  const verifiedOnly = settingsMap.get(REMOTE_IMAGES_VERIFIED_ONLY_KEY) !== '0'
  const senderAllowed = (r: ThreadMessageRow): boolean => {
    const fromAddr = r.from_addr ?? ''
    if (settingsMap.get(imagesAllowKey(fromAddr)) !== '1') return false
    if (!verifiedOnly) return true
    return isSenderDomainVerified(r.raw_headers ?? null, r.raw_headers_truncated === 1, fromAddr)
  }

  return rows.map((r) => {
    const bodyState = r.body_state ?? 'none'
    const html = r.html_raw ?? null
    const attachments = (attachmentsByMessage.get(r.id) ?? [])
      .filter((attachment) =>
        isVisibleMailAttachment(
          {
            mimeType: attachment.mime_type ?? null,
            filename: attachment.filename ?? null,
            contentId: attachment.content_id ?? null
          },
          html
        )
      )
      .map((a) => ({
        id: a.id,
        filename: a.filename ?? null,
        mimeType: a.mime_type ?? null,
        size: a.size ?? null
      }))

    return {
      listUnsubscribe: r.list_unsubscribe === 1,
      // Default BLOCKED (design 3b, privacy promise): remote images load only
      // if the user allowed them globally ('1') OR the (verified) sender is on
      // the allowlist. Explicitly stored values keep their meaning.
      // Remote content of an end-to-end encrypted mail never loads on its own:
      // a request would tell the sender (or an attacker, EFAIL) it was decrypted.
      remoteImagesAllowed:
        !localOnly && r.sec_encrypted !== 1 && (remoteDefault || senderAllowed(r)),
      security: r.sec_format
        ? {
            format: r.sec_format,
            encrypted: r.sec_encrypted === 1,
            decryption: r.sec_decryption ?? 'none',
            signature: r.sec_signature ?? 'none',
            signerFingerprint: r.sec_signer_fpr ?? null,
            signerAddress: r.sec_signer_addr ?? null
          }
        : null,
      id: r.id,
      accountId: r.account_id,
      folderId: r.folder_id,
      subject: r.subject ?? null,
      fromName: r.from_name ?? null,
      fromAddr: r.from_addr ?? null,
      to: parseRecipients(r.to_json),
      cc: parseRecipients(r.cc_json),
      replyTo: parseRecipients(r.reply_to),
      date: r.date ?? null,
      seen: r.seen === 1,
      flagged: r.flagged === 1,
      hasAttachments: bodyState === 'full' ? attachments.length > 0 : r.has_attachments === 1,
      bodyText: r.text_plain ?? null,
      bodyHtml: html,
      bodyState,
      attachments
    }
  })
}

/**
 * Thread counts per folder (for the segmented control), optionally per account.
 * Starts from the folders (a folder belongs to exactly one account) and counts
 * from the covering index idx_msg_folder_thread, without reading message rows.
 */
export const MBOX_COUNT_SQL = `SELECT count(DISTINCT m.thread_key) n FROM folders f
  CROSS JOIN messages m INDEXED BY idx_msg_folder_thread ON m.folder_id = f.id
  WHERE f.special_use = ? AND (? IS NULL OR f.account_id = ?)`

export function mboxCounts(
  db: Database.Database,
  accountId?: number
): { inbox: number; sent: number; spam: number } {
  const row = (special: string): number =>
    (db.prepare(MBOX_COUNT_SQL).get(special, accountId ?? null, accountId ?? null) as { n: number })
      .n
  return { inbox: row('\\Inbox'), sent: row('\\Sent'), spam: row('\\Junk') }
}

export function overrideThreadCategory(
  db: Database.Database,
  threadKey: string,
  category: string
): void {
  db.prepare(
    `UPDATE ai_annotations SET user_override_category = ?
     WHERE message_id IN (SELECT id FROM messages WHERE thread_key = ?)`
  ).run(category, threadKey)
}
