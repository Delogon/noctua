import type Database from 'better-sqlite3-multiple-ciphers'

const STATE_VERSION = 1
const STATE_KEY_PREFIX = 'contacts.stats.state.'
const OPTIMISTIC_KEY_PREFIX = 'contacts.stats.optimistic.'
export const READ_SLICE_SIZE = 4_000
export const WRITE_SLICE_SIZE = 1_000
export const DISPLAY_NAME_LOOKUP_SLICE = 250
const SQL_IN_CHUNK_SIZE = 200

/**
 * Folder-first rebuild queries pinned to `(folder_id, uid)` via `CROSS JOIN` +
 * `m.uid >= 0`. Without `CROSS JOIN`, SQLite flips at 100k to scanning all rows
 * of `idx_msg_from_addr_lower` (random table probes, 699–888 ms); without the
 * `uid` range, it walks `idx_msg_inbox`/`idx_msg_folder_date` in random date
 * order (442–634 ms @ 100k) instead of sequential `uid` order (223 ms @ 100k).
 */
export const CONTACT_SENT_REBUILD_SQL = `INSERT INTO contact_stats (account_id, addr, sent_count, received_count, last_interaction)
  SELECT m.account_id, lower(json_extract(je.value, '$.address')), count(*), 0, max(coalesce(m.date, 0))
  FROM folders f
  CROSS JOIN messages m ON m.folder_id = f.id, json_each(m.to_json) AS je
  WHERE f.account_id = ? AND +m.account_id = f.account_id AND f.special_use = '\\Sent'
    AND m.uid >= 0 AND json_extract(je.value, '$.address') IS NOT NULL
  GROUP BY lower(json_extract(je.value, '$.address'))`

export const CONTACT_INBOX_REBUILD_SQL = `INSERT INTO contact_stats (account_id, addr, sent_count, received_count, last_interaction)
  SELECT m.account_id, lower(m.from_addr), 0, count(*), max(coalesce(m.date, 0))
  FROM folders f
  CROSS JOIN messages m ON m.folder_id = f.id
  WHERE f.account_id = ? AND +m.account_id = f.account_id AND f.special_use = '\\Inbox'
    AND m.uid >= 0 AND m.from_addr IS NOT NULL
  GROUP BY lower(m.from_addr)
  ON CONFLICT(account_id, addr) DO UPDATE SET
    received_count = excluded.received_count,
    last_interaction = max(contact_stats.last_interaction, excluded.last_interaction)`

/**
 * Most frequent display name per address, so the recipient suggestions
 * don't have to look it up from messages on every keystroke. Ties go to the
 * most recently used name, then alphabetically. The unary `+` matters: without
 * it SQLite walks the whole idx_msg_from_addr_lower index for every contact
 * (contacts × messages; 33 s at 20k messages) instead of seeking into it.
 */
export const CONTACT_DISPLAY_NAME_SQL = `UPDATE contact_stats SET display_name = (
    SELECT m.from_name FROM messages m
    WHERE lower(m.from_addr) = +contact_stats.addr AND m.from_name IS NOT NULL
    GROUP BY m.from_name
    ORDER BY count(*) DESC, max(coalesce(m.date, m.internal_date, 0)) DESC, m.from_name
    LIMIT 1
  )
  WHERE account_id = ?`

interface PersistedSyncState {
  v: number
  complete: boolean
  sig: string | null
}

export interface ContactStatRow {
  addr: string
  sent_count: number
  received_count: number
  last_interaction: number | null
  display_name: string | null
}

export interface ActiveRebuildDirty {
  inbox: Set<string>
  sent: Set<string>
  displayName: Set<string>
  inboxMayDecrease: boolean
  drainOptimisticSent: boolean
  invalidated: boolean
  optimisticSent: Array<{ addr: string; sentAt: number }>
}

export interface AccountTracking {
  inFlight: Promise<ContactStatsSyncResult> | null
  activeRebuildDirty: ActiveRebuildDirty | null
}

export interface ContactStatsDelta {
  /** Addresses whose \Inbox received_count / last_interaction / display_name may have changed. */
  inboxAddrs?: Iterable<string>
  /** Addresses whose \Sent sent_count / last_interaction may have changed. */
  sentAddrs?: Iterable<string>
  /** Addresses whose from_addr/from_name/date changed in any folder (refreshed across accounts). */
  displayNameAddrs?: Iterable<string>
  /** True when \Inbox rows were deleted or had their date reduced (may lower last_interaction). */
  inboxMayDecrease?: boolean
  /** True when \Sent changed so pending optimistic SMTP recipients should also be reconciled. */
  drainOptimisticSent?: boolean
}

export interface ContactStatsReconcileResult {
  updated: number
  deleted: number
  displayNamesUpdated: number
}

export interface ContactStatsSyncResult {
  mode: 'noop' | 'sliced'
  rebuilt: boolean
  slices: number
  rowsWritten: number
}

const dbTracking = new WeakMap<Database.Database, Map<number, AccountTracking>>()

export function getTracking(db: Database.Database, accountId: number): AccountTracking {
  let byAccount = dbTracking.get(db)
  if (!byAccount) {
    byAccount = new Map()
    dbTracking.set(db, byAccount)
  }
  let entry = byAccount.get(accountId)
  if (!entry) {
    entry = { inFlight: null, activeRebuildDirty: null }
    byAccount.set(accountId, entry)
  }
  return entry
}

/** Matches SQLite's built-in ASCII `lower()` exactly. */
export function sqliteLower(value: string): string {
  return value.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32))
}

/** Matches SQLite's BINARY collation (UTF-8 byte order) for display-name ties. */
function compareBinary(a: string, b: string): number {
  if (a === b) return 0
  return Buffer.compare(Buffer.from(a), Buffer.from(b))
}

export function normalizeContactAddr(addr: string | null | undefined): string | null {
  return addr === null || addr === undefined ? null : sqliteLower(addr)
}

/** Extracts lowercased recipient addresses matching `json_each(m.to_json)` + `$.address IS NOT NULL`. */
export function extractSentAddresses(toJson: string | null | undefined): string[] {
  if (!toJson) return []
  try {
    const parsed = JSON.parse(toJson) as unknown
    if (!Array.isArray(parsed)) return []
    const out: string[] = []
    for (const item of parsed) {
      if (item && typeof item === 'object' && 'address' in item) {
        const raw = (item as { address?: unknown }).address
        if (raw !== null && raw !== undefined) out.push(sqliteLower(String(raw)))
      }
    }
    return out
  } catch {
    return []
  }
}

function stateKey(accountId: number): string {
  return `${STATE_KEY_PREFIX}${accountId}`
}

function optimisticKey(accountId: number): string {
  return `${OPTIMISTIC_KEY_PREFIX}${accountId}`
}

export function readSyncState(db: Database.Database, accountId: number): PersistedSyncState | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(stateKey(accountId)) as
    { value: string } | undefined
  if (!row) return null
  try {
    const parsed = JSON.parse(row.value) as Partial<PersistedSyncState>
    if (parsed.v !== STATE_VERSION || typeof parsed.complete !== 'boolean') return null
    return {
      v: STATE_VERSION,
      complete: parsed.complete,
      sig: typeof parsed.sig === 'string' ? parsed.sig : null
    }
  } catch {
    return null
  }
}

export function writeSyncState(
  db: Database.Database,
  accountId: number,
  complete: boolean,
  sig: string | null
): void {
  const payload: PersistedSyncState = { v: STATE_VERSION, complete, sig }
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(stateKey(accountId), JSON.stringify(payload))
}

export function readOptimisticSentAddrs(db: Database.Database, accountId: number): string[] {
  const row = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get(optimisticKey(accountId)) as { value: string } | undefined
  if (!row) return []
  try {
    const parsed = JSON.parse(row.value) as unknown
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

export function appendOptimisticSentAddrs(
  db: Database.Database,
  accountId: number,
  addresses: string[]
): void {
  if (addresses.length === 0) return
  const merged = [...new Set([...readOptimisticSentAddrs(db, accountId), ...addresses])]
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(optimisticKey(accountId), JSON.stringify(merged))
}

export function clearOptimisticSentAddrs(db: Database.Database, accountId: number): void {
  db.prepare('DELETE FROM settings WHERE key = ?').run(optimisticKey(accountId))
}

/**
 * Cheap covering-index fingerprint of an account's \Inbox/\Sent folders and
 * contact_stats row count. Used to skip redundant full rebuilds on reconnect
 * while still detecting out-of-band DB modifications or incomplete recovery.
 */
export function computeAccountSignature(db: Database.Database, accountId: number): string {
  const folders = db
    .prepare(
      `SELECT f.id, f.special_use, count(m.id) AS cnt, coalesce(max(m.id), 0) AS max_id
       FROM folders f
       LEFT JOIN messages m ON m.folder_id = f.id
       WHERE f.account_id = ? AND f.special_use IN ('\\Inbox', '\\Sent')
       GROUP BY f.id
       ORDER BY f.id`
    )
    .all(accountId) as Array<{ id: number; special_use: string; cnt: number; max_id: number }>
  const csCount = (
    db.prepare('SELECT count(*) AS cnt FROM contact_stats WHERE account_id = ?').get(accountId) as {
      cnt: number
    }
  ).cnt
  const folderPart = folders.map((f) => `${f.id}:${f.special_use}:${f.cnt}:${f.max_id}`).join(',')
  return `${folderPart}|cs:${csCount}`
}

export function refreshCleanSignatureIfComplete(db: Database.Database, accountId: number): void {
  const current = readSyncState(db, accountId)
  if (!current?.complete) return
  writeSyncState(db, accountId, true, computeAccountSignature(db, accountId))
}

/** Marks an account's contact_stats as needing full reconciliation (e.g. UIDVALIDITY reset). */
export function markContactStatsDirty(db: Database.Database, accountId: number): void {
  writeSyncState(db, accountId, false, null)
  const tracking = getTracking(db, accountId)
  if (tracking.activeRebuildDirty) tracking.activeRebuildDirty.invalidated = true
}

/** Marks the owning account dirty when a folder is reset (atomic with the reset transaction). */
export function markContactStatsDirtyForFolder(db: Database.Database, folderId: number): void {
  const row = db.prepare('SELECT account_id FROM folders WHERE id = ?').get(folderId) as
    { account_id: number } | undefined
  if (row) markContactStatsDirty(db, row.account_id)
}

/**
 * Brand-new empty accounts start cleanly synchronized without needing a full
 * rebuild pass once initial backfill chunks incrementally populate them.
 */
export function markContactStatsCleanIfEmpty(db: Database.Database, accountId: number): void {
  if (readSyncState(db, accountId)?.complete) return
  const msg = db
    .prepare(
      `SELECT 1 FROM messages m
       JOIN folders f ON f.id = m.folder_id
       WHERE m.account_id = ? AND f.special_use IN ('\\Inbox', '\\Sent')
       LIMIT 1`
    )
    .get(accountId)
  if (msg) return
  const cs = db.prepare('SELECT 1 FROM contact_stats WHERE account_id = ? LIMIT 1').get(accountId)
  if (cs) return
  writeSyncState(db, accountId, true, computeAccountSignature(db, accountId))
}

export function querySentAggregatesForAddrs(
  db: Database.Database,
  accountId: number,
  sentAddrs: Set<string>
): Map<string, { count: number; last: number }> {
  const out = new Map<string, { count: number; last: number }>()
  if (sentAddrs.size === 0) return out
  const list = [...sentAddrs]
  if (list.length <= SQL_IN_CHUNK_SIZE) {
    const placeholders = list.map(() => '?').join(',')
    const rows = db
      .prepare(
        `SELECT lower(json_extract(je.value, '$.address')) AS addr,
                count(*) AS sent_count,
                max(coalesce(m.date, 0)) AS sent_last
         FROM folders f
         CROSS JOIN messages m ON m.folder_id = f.id, json_each(m.to_json) AS je
         WHERE f.account_id = ? AND +m.account_id = f.account_id AND f.special_use = '\\Sent'
           AND m.uid >= 0
           AND lower(json_extract(je.value, '$.address')) IN (${placeholders})
         GROUP BY lower(json_extract(je.value, '$.address'))`
      )
      .all(accountId, ...list) as Array<{ addr: string; sent_count: number; sent_last: number }>
    for (const row of rows) {
      out.set(row.addr, { count: row.sent_count, last: row.sent_last })
    }
    return out
  }

  // Large batch: single sequential uid-order pass over the account's \Sent messages.
  const rows = db
    .prepare(
      `SELECT m.to_json, m.date
       FROM folders f
       CROSS JOIN messages m ON m.folder_id = f.id
       WHERE f.account_id = ? AND +m.account_id = f.account_id AND f.special_use = '\\Sent'
         AND m.uid >= 0 AND m.to_json IS NOT NULL`
    )
    .all(accountId) as Array<{ to_json: string; date: number | null }>
  for (const row of rows) {
    const msgDate = row.date ?? 0
    for (const addr of extractSentAddresses(row.to_json)) {
      if (!sentAddrs.has(addr)) continue
      const cur = out.get(addr)
      if (cur) {
        cur.count += 1
        if (msgDate > cur.last) cur.last = msgDate
      } else {
        out.set(addr, { count: 1, last: msgDate })
      }
    }
  }
  return out
}

export function queryDisplayNameForAddr(db: Database.Database, addr: string): string | null {
  const row = db
    .prepare(
      `SELECT m.from_name AS name FROM messages m
       WHERE lower(m.from_addr) = ? AND m.from_name IS NOT NULL
       GROUP BY m.from_name
       ORDER BY count(*) DESC, max(coalesce(m.date, m.internal_date, 0)) DESC, m.from_name
       LIMIT 1`
    )
    .get(addr) as { name: string } | undefined
  return row?.name ?? null
}

export function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

export function pickWinningDisplayName(
  perAddr: Map<string, { count: number; latest: number }> | undefined
): string | null {
  if (!perAddr) return null
  let bestName: string | null = null
  let bestCount = -1
  let bestLatest = -Infinity
  for (const [name, info] of perAddr) {
    if (
      info.count > bestCount ||
      (info.count === bestCount && info.latest > bestLatest) ||
      (info.count === bestCount &&
        info.latest === bestLatest &&
        bestName !== null &&
        compareBinary(name, bestName) < 0)
    ) {
      bestName = name
      bestCount = info.count
      bestLatest = info.latest
    }
  }
  return bestName
}

export function accumulateName(
  nameStats: Map<string, Map<string, { count: number; latest: number }>>,
  lowerFrom: string,
  fromName: string,
  nameDate: number
): void {
  let perAddr = nameStats.get(lowerFrom)
  if (!perAddr) {
    perAddr = new Map()
    nameStats.set(lowerFrom, perAddr)
  }
  const entry = perAddr.get(fromName)
  if (entry) {
    entry.count += 1
    if (nameDate > entry.latest) entry.latest = nameDate
  } else {
    perAddr.set(fromName, { count: 1, latest: nameDate })
  }
}
