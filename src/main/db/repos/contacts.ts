import type Database from 'better-sqlite3-multiple-ciphers'
import { davNamesForEmails, searchDavContacts } from '../../contacts/repo'

const STATE_VERSION = 1
const STATE_KEY_PREFIX = 'contacts.stats.state.'
const OPTIMISTIC_KEY_PREFIX = 'contacts.stats.optimistic.'
const READ_SLICE_SIZE = 4_000
const WRITE_SLICE_SIZE = 1_000
const DISPLAY_NAME_LOOKUP_SLICE = 250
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

interface ContactStatRow {
  addr: string
  sent_count: number
  received_count: number
  last_interaction: number | null
  display_name: string | null
}

interface ActiveRebuildDirty {
  inbox: Set<string>
  sent: Set<string>
  displayName: Set<string>
  inboxMayDecrease: boolean
  drainOptimisticSent: boolean
  invalidated: boolean
  optimisticSent: Array<{ addr: string; sentAt: number }>
}

interface AccountTracking {
  mutationSeq: number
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

function getTracking(db: Database.Database, accountId: number): AccountTracking {
  let byAccount = dbTracking.get(db)
  if (!byAccount) {
    byAccount = new Map()
    dbTracking.set(db, byAccount)
  }
  let entry = byAccount.get(accountId)
  if (!entry) {
    entry = { mutationSeq: 0, inFlight: null, activeRebuildDirty: null }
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

function readSyncState(db: Database.Database, accountId: number): PersistedSyncState | null {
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

function writeSyncState(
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

function readOptimisticSentAddrs(db: Database.Database, accountId: number): string[] {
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

function appendOptimisticSentAddrs(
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

function clearOptimisticSentAddrs(db: Database.Database, accountId: number): void {
  db.prepare('DELETE FROM settings WHERE key = ?').run(optimisticKey(accountId))
}

/**
 * Cheap covering-index fingerprint of an account's \Inbox/\Sent folders and
 * contact_stats row count. Used to skip redundant full rebuilds on reconnect
 * while still detecting out-of-band DB modifications or incomplete recovery.
 */
function computeAccountSignature(db: Database.Database, accountId: number): string {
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

function refreshCleanSignatureIfComplete(db: Database.Database, accountId: number): void {
  const current = readSyncState(db, accountId)
  if (!current?.complete) return
  writeSyncState(db, accountId, true, computeAccountSignature(db, accountId))
}

/** Marks an account's contact_stats as needing full reconciliation (e.g. UIDVALIDITY reset). */
export function markContactStatsDirty(db: Database.Database, accountId: number): void {
  writeSyncState(db, accountId, false, null)
  const tracking = getTracking(db, accountId)
  tracking.mutationSeq += 1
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

function querySentAggregatesForAddrs(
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

function queryDisplayNameForAddr(db: Database.Database, addr: string): string | null {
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

/**
 * Atomically reconciles contact_stats for only the affected addresses by
 * recomputing exact values from `messages`. Idempotent on retried/duplicated
 * events, exact on deletions/moves, and updates display names across accounts.
 */
export function reconcileContactStatsDelta(
  db: Database.Database,
  accountId: number,
  delta: ContactStatsDelta
): ContactStatsReconcileResult {
  const inboxSet = new Set<string>()
  if (delta.inboxAddrs) {
    for (const raw of delta.inboxAddrs) inboxSet.add(sqliteLower(raw))
  }
  const sentSet = new Set<string>()
  if (delta.sentAddrs) {
    for (const raw of delta.sentAddrs) sentSet.add(sqliteLower(raw))
  }
  const nameSet = new Set<string>()
  if (delta.displayNameAddrs) {
    for (const raw of delta.displayNameAddrs) nameSet.add(sqliteLower(raw))
  }

  let updated = 0
  let deleted = 0
  let displayNamesUpdated = 0

  const tx = db.transaction(() => {
    if (delta.drainOptimisticSent) {
      for (const optAddr of readOptimisticSentAddrs(db, accountId)) {
        sentSet.add(sqliteLower(optAddr))
      }
    }
    if (inboxSet.size === 0 && sentSet.size === 0 && nameSet.size === 0) return

    const selectExisting = db.prepare(
      `SELECT sent_count, received_count, last_interaction, display_name
       FROM contact_stats WHERE account_id = ? AND addr = ?`
    )
    const selectInbox = db.prepare(
      `SELECT count(*) AS cnt, max(coalesce(m.date, 0)) AS last_date
       FROM messages m
       JOIN folders f ON f.id = m.folder_id
       WHERE lower(m.from_addr) = ? AND m.account_id = ? AND f.special_use = '\\Inbox'`
    )
    const upsertRow = db.prepare(
      `INSERT INTO contact_stats (account_id, addr, sent_count, received_count, last_interaction, display_name)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(account_id, addr) DO UPDATE SET
         sent_count = excluded.sent_count,
         received_count = excluded.received_count,
         last_interaction = excluded.last_interaction,
         display_name = excluded.display_name`
    )
    const deleteRow = db.prepare('DELETE FROM contact_stats WHERE account_id = ? AND addr = ?')

    const accountAddrs = new Set<string>([...inboxSet, ...sentSet])
    const existingCache = new Map<string, Omit<ContactStatRow, 'addr'> | undefined>()

    // If an Inbox message was deleted or its date decreased on a contact that also
    // has sent messages, recompute sent_last too so last_interaction cannot stay stale.
    if (delta.inboxMayDecrease) {
      for (const addr of inboxSet) {
        const ex = selectExisting.get(accountId, addr) as Omit<ContactStatRow, 'addr'> | undefined
        existingCache.set(addr, ex)
        if (!sentSet.has(addr) && ex && ex.sent_count > 0) {
          sentSet.add(addr)
        }
      }
    }

    const sentAgg = querySentAggregatesForAddrs(db, accountId, sentSet)
    const computedNames = new Map<string, string | null>()

    for (const addr of accountAddrs) {
      const existing = existingCache.has(addr)
        ? existingCache.get(addr)
        : (selectExisting.get(accountId, addr) as Omit<ContactStatRow, 'addr'> | undefined)
      const inbox = selectInbox.get(addr, accountId) as { cnt: number; last_date: number | null }
      const receivedCount = inbox.cnt
      const inboxLast = receivedCount > 0 ? (inbox.last_date ?? 0) : null

      let sentCount: number
      let sentLast: number | null
      if (sentSet.has(addr)) {
        const s = sentAgg.get(addr)
        sentCount = s?.count ?? 0
        sentLast = sentCount > 0 ? s!.last : null
      } else {
        sentCount = existing?.sent_count ?? 0
        sentLast = sentCount > 0 ? (existing?.last_interaction ?? 0) : null
      }

      if (sentCount === 0 && receivedCount === 0) {
        if (existing) {
          deleteRow.run(accountId, addr)
          deleted += 1
        }
        continue
      }

      const lastInteraction =
        sentLast !== null && inboxLast !== null
          ? Math.max(sentLast, inboxLast)
          : (sentLast ?? inboxLast ?? 0)

      const bestName = queryDisplayNameForAddr(db, addr)
      computedNames.set(addr, bestName)

      if (
        !existing ||
        existing.sent_count !== sentCount ||
        existing.received_count !== receivedCount ||
        existing.last_interaction !== lastInteraction ||
        existing.display_name !== bestName
      ) {
        upsertRow.run(accountId, addr, sentCount, receivedCount, lastInteraction, bestName)
        updated += 1
      }
    }

    if (delta.drainOptimisticSent) {
      clearOptimisticSentAddrs(db, accountId)
    }

    // Refresh display_name across ALL accounts that hold any touched sender address
    // (CONTACT_DISPLAY_NAME_SQL ranks from_name across all accounts and folders).
    if (nameSet.size > 0) {
      const findRows = db.prepare(
        `SELECT a.id AS accountId, cs.display_name AS displayName
         FROM accounts a
         JOIN contact_stats cs ON cs.account_id = a.id AND cs.addr = ?`
      )
      const updateName = db.prepare(
        'UPDATE contact_stats SET display_name = ? WHERE account_id = ? AND addr = ?'
      )
      for (const addr of nameSet) {
        const rows = findRows.all(addr) as Array<{ accountId: number; displayName: string | null }>
        const targets = rows.filter(
          (row) => !(row.accountId === accountId && accountAddrs.has(addr))
        )
        if (targets.length === 0) continue
        const bestName = computedNames.has(addr)
          ? computedNames.get(addr)!
          : queryDisplayNameForAddr(db, addr)
        computedNames.set(addr, bestName)
        for (const target of targets) {
          if (target.displayName !== bestName) {
            updateName.run(bestName, target.accountId, addr)
            displayNamesUpdated += 1
          }
        }
      }
    }

    refreshCleanSignatureIfComplete(db, accountId)
  })
  tx()

  const tracking = getTracking(db, accountId)
  tracking.mutationSeq += 1
  if (tracking.activeRebuildDirty) {
    for (const addr of inboxSet) tracking.activeRebuildDirty.inbox.add(addr)
    for (const addr of sentSet) tracking.activeRebuildDirty.sent.add(addr)
    for (const addr of nameSet) tracking.activeRebuildDirty.displayName.add(addr)
    if (delta.inboxMayDecrease) tracking.activeRebuildDirty.inboxMayDecrease = true
    if (delta.drainOptimisticSent) {
      tracking.activeRebuildDirty.drainOptimisticSent = true
      tracking.activeRebuildDirty.optimisticSent.length = 0
    }
  }

  return { updated, deleted, displayNamesUpdated }
}

/**
 * Rebuilds contact_stats for an account: sent_count from the recipients of the
 * Sent folder (priority boost "has Tim ever written to them?" + style examples),
 * received_count from the senders in the INBOX.
 */
export function rebuildContactStats(db: Database.Database, accountId: number): void {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM contact_stats WHERE account_id = ?').run(accountId)
    db.prepare(CONTACT_SENT_REBUILD_SQL).run(accountId)
    db.prepare(CONTACT_INBOX_REBUILD_SQL).run(accountId)
    db.prepare(CONTACT_DISPLAY_NAME_SQL).run(accountId)
  })
  tx()
  const tracking = getTracking(db, accountId)
  tracking.mutationSeq += 1
}

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

function pickWinningDisplayName(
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

function accumulateName(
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

/**
 * Full contact_stats reconciliation broken into short main-thread slices
 * (<50 ms each) with event-loop yields between slices. Computes exact diffs
 * against existing rows, persists recovery state across crashes, and replays
 * any live mutations that occurred while yielding.
 */
export async function rebuildContactStatsSliced(
  db: Database.Database,
  accountId: number
): Promise<ContactStatsSyncResult> {
  const tracking = getTracking(db, accountId)
  let slices = 0
  let totalRowsWritten = 0

  for (let attempt = 0; attempt < 3; attempt++) {
    const activeDirty: ActiveRebuildDirty = {
      inbox: new Set(),
      sent: new Set(),
      displayName: new Set(),
      inboxMayDecrease: false,
      drainOptimisticSent: false,
      invalidated: false,
      optimisticSent: []
    }
    tracking.activeRebuildDirty = activeDirty

    try {
      const sentFolderIds = new Set(
        (
          db
            .prepare(`SELECT id FROM folders WHERE account_id = ? AND special_use = '\\Sent'`)
            .all(accountId) as Array<{ id: number }>
        ).map((r) => r.id)
      )
      const inboxFolderIds = new Set(
        (
          db
            .prepare(`SELECT id FROM folders WHERE account_id = ? AND special_use = '\\Inbox'`)
            .all(accountId) as Array<{ id: number }>
        ).map((r) => r.id)
      )
      const accountCount = (db.prepare('SELECT count(*) AS n FROM accounts').get() as { n: number })
        .n

      const stats = new Map<string, { sent: number; received: number; last: number }>()
      const nameStats = new Map<string, Map<string, { count: number; latest: number }>>()
      const directNames = new Map<string, string | null>()

      if (accountCount <= 1) {
        // Single-account fast path: one streaming pass over messages collects
        // Sent counts, Inbox counts, last_interaction, and display names together.
        const chunkStmt = db.prepare(
          `SELECT id, account_id, folder_id, from_addr, from_name, to_json, date, internal_date
           FROM messages WHERE id > ? ORDER BY id LIMIT ?`
        )
        let lastId = 0
        while (true) {
          const rows = chunkStmt.all(lastId, READ_SLICE_SIZE) as Array<{
            id: number
            account_id: number
            folder_id: number
            from_addr: string | null
            from_name: string | null
            to_json: string | null
            date: number | null
            internal_date: number | null
          }>
          slices += 1
          if (rows.length === 0) break
          for (const r of rows) {
            const msgDate = r.date ?? 0
            if (r.from_addr !== null && r.from_name !== null) {
              accumulateName(
                nameStats,
                sqliteLower(r.from_addr),
                r.from_name,
                r.date ?? r.internal_date ?? 0
              )
            }
            if (r.account_id === accountId) {
              if (sentFolderIds.has(r.folder_id) && r.to_json) {
                for (const addr of extractSentAddresses(r.to_json)) {
                  const cur = stats.get(addr)
                  if (cur) {
                    cur.sent += 1
                    if (msgDate > cur.last) cur.last = msgDate
                  } else {
                    stats.set(addr, { sent: 1, received: 0, last: msgDate })
                  }
                }
              } else if (inboxFolderIds.has(r.folder_id) && r.from_addr !== null) {
                const addr = sqliteLower(r.from_addr)
                const cur = stats.get(addr)
                if (cur) {
                  cur.received += 1
                  if (msgDate > cur.last) cur.last = msgDate
                } else {
                  stats.set(addr, { sent: 0, received: 1, last: msgDate })
                }
              }
            }
          }
          lastId = rows[rows.length - 1].id
          if (rows.length < READ_SLICE_SIZE) break
          await yieldEventLoop()
        }
      } else {
        // Multi-account path: first scan only this account's \Sent and \Inbox folders
        // in (folder_id, uid) index order (no temp B-tree).
        const relevantFolderIds = [...sentFolderIds, ...inboxFolderIds]
        if (relevantFolderIds.length > 0) {
          const folderChunkStmt = db.prepare(
            `SELECT uid, folder_id, from_addr, to_json, date
             FROM messages WHERE folder_id = ? AND uid > ? ORDER BY uid LIMIT ?`
          )
          for (const folderId of relevantFolderIds) {
            const isSent = sentFolderIds.has(folderId)
            let lastUid = -1
            while (true) {
              const rows = folderChunkStmt.all(folderId, lastUid, READ_SLICE_SIZE) as Array<{
                uid: number
                folder_id: number
                from_addr: string | null
                to_json: string | null
                date: number | null
              }>
              slices += 1
              if (rows.length === 0) break
              for (const r of rows) {
                const msgDate = r.date ?? 0
                if (isSent) {
                  for (const addr of extractSentAddresses(r.to_json)) {
                    const cur = stats.get(addr)
                    if (cur) {
                      cur.sent += 1
                      if (msgDate > cur.last) cur.last = msgDate
                    } else {
                      stats.set(addr, { sent: 1, received: 0, last: msgDate })
                    }
                  }
                } else if (r.from_addr !== null) {
                  const addr = sqliteLower(r.from_addr)
                  const cur = stats.get(addr)
                  if (cur) {
                    cur.received += 1
                    if (msgDate > cur.last) cur.last = msgDate
                  } else {
                    stats.set(addr, { sent: 0, received: 1, last: msgDate })
                  }
                }
              }
              lastUid = rows[rows.length - 1].uid
              if (rows.length < READ_SLICE_SIZE) break
              await yieldEventLoop()
            }
          }
        }

        // Resolve display names across all accounts: index seeks for small contact
        // sets, or sliced scan filtered to stats.has(...) for large accounts.
        if (stats.size > 0 && stats.size <= 500) {
          const addrs = [...stats.keys()]
          for (let i = 0; i < addrs.length; i += DISPLAY_NAME_LOOKUP_SLICE) {
            if (i > 0) await yieldEventLoop()
            const slice = addrs.slice(i, i + DISPLAY_NAME_LOOKUP_SLICE)
            for (const addr of slice) directNames.set(addr, queryDisplayNameForAddr(db, addr))
            slices += 1
          }
        } else if (stats.size > 500) {
          const nameChunkStmt = db.prepare(
            `SELECT id, from_addr, from_name, date, internal_date
             FROM messages WHERE id > ? ORDER BY id LIMIT ?`
          )
          let lastId = 0
          while (true) {
            const rows = nameChunkStmt.all(lastId, READ_SLICE_SIZE) as Array<{
              id: number
              from_addr: string | null
              from_name: string | null
              date: number | null
              internal_date: number | null
            }>
            slices += 1
            if (rows.length === 0) break
            for (const r of rows) {
              if (r.from_addr === null || r.from_name === null) continue
              const lowerFrom = sqliteLower(r.from_addr)
              if (!stats.has(lowerFrom)) continue
              accumulateName(nameStats, lowerFrom, r.from_name, r.date ?? r.internal_date ?? 0)
            }
            lastId = rows[rows.length - 1].id
            if (rows.length < READ_SLICE_SIZE) break
            await yieldEventLoop()
          }
        }
      }

      if (activeDirty.invalidated) continue

      await yieldEventLoop()

      // Build desired rows and diff against existing contact_stats.
      const desired = new Map<string, ContactStatRow>()
      for (const [addr, s] of stats) {
        const displayName = directNames.has(addr)
          ? directNames.get(addr)!
          : pickWinningDisplayName(nameStats.get(addr))
        desired.set(addr, {
          addr,
          sent_count: s.sent,
          received_count: s.received,
          last_interaction: s.last,
          display_name: displayName
        })
      }
      slices += 1

      await yieldEventLoop()

      const existingRows = db
        .prepare(
          `SELECT addr, sent_count, received_count, last_interaction, display_name
           FROM contact_stats WHERE account_id = ?`
        )
        .all(accountId) as ContactStatRow[]
      const existingMap = new Map(existingRows.map((row) => [row.addr, row]))

      const toInsert: ContactStatRow[] = []
      const toUpdate: ContactStatRow[] = []
      const toDelete: string[] = []

      for (const [addr, next] of desired) {
        const prev = existingMap.get(addr)
        if (!prev) {
          toInsert.push(next)
        } else if (
          prev.sent_count !== next.sent_count ||
          prev.received_count !== next.received_count ||
          prev.last_interaction !== next.last_interaction ||
          prev.display_name !== next.display_name
        ) {
          toUpdate.push(next)
        }
      }
      for (const prev of existingRows) {
        if (!desired.has(prev.addr)) toDelete.push(prev.addr)
      }
      slices += 1

      if (activeDirty.invalidated) continue

      const totalDiff = toInsert.length + toUpdate.length + toDelete.length
      const insertStmt = db.prepare(
        `INSERT INTO contact_stats (account_id, addr, sent_count, received_count, last_interaction, display_name)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, addr) DO UPDATE SET
           sent_count = excluded.sent_count,
           received_count = excluded.received_count,
           last_interaction = excluded.last_interaction,
           display_name = excluded.display_name`
      )
      const updateStmt = db.prepare(
        `UPDATE contact_stats
         SET sent_count = ?, received_count = ?, last_interaction = ?, display_name = ?
         WHERE account_id = ? AND addr = ?`
      )
      const deleteStmt = db.prepare('DELETE FROM contact_stats WHERE account_id = ? AND addr = ?')

      const finalizeInTx = (): void => {
        if (activeDirty.invalidated) return
        if (
          activeDirty.inbox.size > 0 ||
          activeDirty.sent.size > 0 ||
          activeDirty.displayName.size > 0
        ) {
          reconcileContactStatsDelta(db, accountId, {
            inboxAddrs: activeDirty.inbox,
            sentAddrs: activeDirty.sent,
            displayNameAddrs: activeDirty.displayName,
            inboxMayDecrease: activeDirty.inboxMayDecrease,
            drainOptimisticSent: activeDirty.drainOptimisticSent
          })
        }
        if (activeDirty.optimisticSent.length > 0) {
          const optUpsert = db.prepare(
            `INSERT INTO contact_stats (account_id, addr, sent_count, received_count, last_interaction)
             VALUES (?, ?, 1, 0, ?)
             ON CONFLICT(account_id, addr) DO UPDATE SET
               sent_count = contact_stats.sent_count + 1,
               last_interaction = max(coalesce(contact_stats.last_interaction, 0), excluded.last_interaction)`
          )
          for (const item of activeDirty.optimisticSent) {
            optUpsert.run(accountId, item.addr, item.sentAt)
          }
          appendOptimisticSentAddrs(
            db,
            accountId,
            activeDirty.optimisticSent.map((item) => item.addr)
          )
        } else {
          clearOptimisticSentAddrs(db, accountId)
        }
        writeSyncState(db, accountId, true, computeAccountSignature(db, accountId))
      }

      if (totalDiff <= WRITE_SLICE_SIZE) {
        await yieldEventLoop()
        db.transaction(() => {
          for (const row of toInsert) {
            insertStmt.run(
              accountId,
              row.addr,
              row.sent_count,
              row.received_count,
              row.last_interaction,
              row.display_name
            )
          }
          for (const row of toUpdate) {
            updateStmt.run(
              row.sent_count,
              row.received_count,
              row.last_interaction,
              row.display_name,
              accountId,
              row.addr
            )
          }
          for (const addr of toDelete) deleteStmt.run(accountId, addr)
          finalizeInTx()
        })()
        slices += 1
        totalRowsWritten += totalDiff
      } else {
        // Persist incomplete marker before multi-slice writes so a crash midway
        // deterministically resumes and finishes reconciliation on restart.
        writeSyncState(db, accountId, false, null)

        for (let i = 0; i < toInsert.length; i += WRITE_SLICE_SIZE) {
          await yieldEventLoop()
          if (activeDirty.invalidated) break
          const slice = toInsert.slice(i, i + WRITE_SLICE_SIZE)
          db.transaction(() => {
            for (const row of slice) {
              insertStmt.run(
                accountId,
                row.addr,
                row.sent_count,
                row.received_count,
                row.last_interaction,
                row.display_name
              )
            }
          })()
          slices += 1
          totalRowsWritten += slice.length
        }

        for (let i = 0; i < toUpdate.length; i += WRITE_SLICE_SIZE) {
          await yieldEventLoop()
          if (activeDirty.invalidated) break
          const slice = toUpdate.slice(i, i + WRITE_SLICE_SIZE)
          db.transaction(() => {
            for (const row of slice) {
              updateStmt.run(
                row.sent_count,
                row.received_count,
                row.last_interaction,
                row.display_name,
                accountId,
                row.addr
              )
            }
          })()
          slices += 1
          totalRowsWritten += slice.length
        }

        for (let i = 0; i < toDelete.length; i += WRITE_SLICE_SIZE) {
          await yieldEventLoop()
          if (activeDirty.invalidated) break
          const slice = toDelete.slice(i, i + WRITE_SLICE_SIZE)
          db.transaction(() => {
            for (const addr of slice) deleteStmt.run(accountId, addr)
          })()
          slices += 1
          totalRowsWritten += slice.length
        }

        if (activeDirty.invalidated) continue

        await yieldEventLoop()
        db.transaction(() => {
          finalizeInTx()
        })()
        slices += 1
      }

      if (!activeDirty.invalidated) {
        return { mode: 'sliced', rebuilt: true, slices, rowsWritten: totalRowsWritten }
      }
    } finally {
      if (tracking.activeRebuildDirty === activeDirty) {
        tracking.activeRebuildDirty = null
      }
    }
  }

  return { mode: 'sliced', rebuilt: true, slices, rowsWritten: totalRowsWritten }
}

/**
 * Ensures an account's contact_stats matches its messages. Skips work in ~1 ms
 * when the persisted state & signature are already clean; otherwise runs a
 * coalesced sliced rebuild that keeps every main-thread slice well under 50 ms.
 */
export function ensureContactStatsSynced(
  db: Database.Database,
  accountId: number
): Promise<ContactStatsSyncResult> {
  const tracking = getTracking(db, accountId)
  if (tracking.inFlight) return tracking.inFlight

  const state = readSyncState(db, accountId)
  if (state?.complete && state.sig === computeAccountSignature(db, accountId)) {
    return Promise.resolve({ mode: 'noop', rebuilt: false, slices: 0, rowsWritten: 0 })
  }

  const run = rebuildContactStatsSliced(db, accountId).finally(() => {
    if (tracking.inFlight === run) tracking.inFlight = null
  })
  tracking.inFlight = run
  return run
}

export interface ContactSuggestion {
  addr: string
  name: string | null
}

function normalizeAddress(raw: string): string | null {
  const angleAddress = raw.match(/<([^<>]+)>/)?.[1]
  const address = (angleAddress ?? raw).trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : null
}

/** Writes successful SMTP recipients to the local history right away. */
export function recordSentContacts(
  db: Database.Database,
  accountId: number,
  recipients: string[],
  sentAt = Date.now()
): void {
  const addresses = [
    ...new Set(recipients.map(normalizeAddress).filter((addr): addr is string => !!addr))
  ]
  if (addresses.length === 0) return
  const upsert = db.prepare(
    `INSERT INTO contact_stats (account_id, addr, sent_count, received_count, last_interaction)
     VALUES (?, ?, 1, 0, ?)
     ON CONFLICT(account_id, addr) DO UPDATE SET
       sent_count = contact_stats.sent_count + 1,
       last_interaction = max(coalesce(contact_stats.last_interaction, 0), excluded.last_interaction)`
  )
  db.transaction(() => {
    for (const address of addresses) upsert.run(accountId, address, sentAt)
    appendOptimisticSentAddrs(db, accountId, addresses)
    refreshCleanSignatureIfComplete(db, accountId)
  })()
  const tracking = getTracking(db, accountId)
  tracking.mutationSeq += 1
  if (tracking.activeRebuildDirty) {
    for (const addr of addresses) {
      tracking.activeRebuildDirty.optimisticSent.push({ addr, sentAt })
    }
  }
}

/** Most recently used sender account for a contact already written to. */
export function preferredAccountForContact(db: Database.Database, address: string): number | null {
  const normalized = normalizeAddress(address)
  if (!normalized) return null
  const row = db
    .prepare(
      `SELECT cs.account_id AS accountId
       FROM contact_stats cs
       JOIN accounts a ON a.id = cs.account_id
       WHERE cs.addr = ? AND cs.sent_count > 0
       ORDER BY coalesce(cs.last_interaction, 0) DESC, cs.sent_count DESC, cs.account_id ASC
       LIMIT 1`
    )
    .get(normalized) as { accountId: number } | undefined
  return row?.accountId ?? null
}

/**
 * Recipient suggestions: first the local contact history (existing
 * ranking), then CardDAV contacts. Dedupe by address; if a history hit
 * lacks a name, it comes from the address book. Own
 * account addresses never appear.
 */
export function suggestContacts(
  db: Database.Database,
  query: string,
  limit: number
): ContactSuggestion[] {
  const local = suggestFromHistory(db, query, limit)
  let davRows: ReturnType<typeof searchDavContacts> = []
  try {
    davRows = searchDavContacts(db, query, limit * 2 + local.length)
  } catch {
    // Contact tables missing/locked: suggestions stay usable without the address book
  }
  if (davRows.length === 0) return local

  const davNames = new Map(davRows.map((r) => [r.addr, r.name]))
  const missing = local.filter((c) => !c.name).map((c) => c.addr)
  const looked = missing.length > 0 ? davNamesForEmails(db, missing) : new Map<string, string>()
  const out: ContactSuggestion[] = local.map((c) => ({
    addr: c.addr,
    name: c.name ?? davNames.get(c.addr) ?? looked.get(c.addr) ?? null
  }))
  if (out.length >= limit) return out
  const seen = new Set(out.map((c) => c.addr.toLowerCase()))
  const own = new Set(
    (
      db.prepare('SELECT lower(email) AS email FROM accounts').all() as Array<{ email: string }>
    ).map((r) => r.email)
  )
  for (const row of davRows) {
    if (out.length >= limit) break
    const key = row.addr.toLowerCase()
    if (seen.has(key) || own.has(key)) continue
    seen.add(key)
    out.push({ addr: row.addr, name: row.name })
  }
  return out
}

function suggestFromHistory(
  db: Database.Database,
  query: string,
  limit: number
): ContactSuggestion[] {
  const like = `%${query.toLowerCase().replace(/[%_]/g, '')}%`
  // Name and address both live in contact_stats (migration 023), so the search
  // stays on a 3k-row table. Previously every keystroke cost a
  // correlated search over all messages — seconds to minutes during
  // which the main process no longer answered any IPC.
  return db
    .prepare(
      `SELECT cs.addr AS addr,
              max(cs.display_name) AS name,
              sum(cs.sent_count * 3 + cs.received_count) AS weight,
              max(coalesce(cs.last_interaction, 0)) AS latest
       FROM contact_stats cs
       JOIN accounts own_account ON own_account.id = cs.account_id
       WHERE cs.addr <> lower(own_account.email)
         AND (cs.addr LIKE ? OR lower(coalesce(cs.display_name, '')) LIKE ?)
       GROUP BY cs.addr
       ORDER BY (sum(cs.sent_count) > 0) DESC, weight DESC, latest DESC
       LIMIT ?`
    )
    .all(like, like, limit) as ContactSuggestion[]
}
