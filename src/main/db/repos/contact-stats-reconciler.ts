import type Database from 'better-sqlite3-multiple-ciphers'
import {
  accumulateName,
  appendOptimisticSentAddrs,
  clearOptimisticSentAddrs,
  computeAccountSignature,
  CONTACT_DISPLAY_NAME_SQL,
  CONTACT_INBOX_REBUILD_SQL,
  CONTACT_SENT_REBUILD_SQL,
  DISPLAY_NAME_LOOKUP_SLICE,
  extractSentAddresses,
  getTracking,
  pickWinningDisplayName,
  queryDisplayNameForAddr,
  querySentAggregatesForAddrs,
  READ_SLICE_SIZE,
  readOptimisticSentAddrs,
  readSyncState,
  refreshCleanSignatureIfComplete,
  sqliteLower,
  WRITE_SLICE_SIZE,
  writeSyncState,
  yieldEventLoop,
  type ActiveRebuildDirty,
  type ContactStatRow,
  type ContactStatsDelta,
  type ContactStatsReconcileResult,
  type ContactStatsSyncResult
} from './contact-stats-state'

interface ContactAccum {
  sent: number
  received: number
  last: number
}

function recordSent(stats: Map<string, ContactAccum>, addr: string, msgDate: number): void {
  const cur = stats.get(addr)
  if (cur) {
    cur.sent += 1
    if (msgDate > cur.last) cur.last = msgDate
  } else {
    stats.set(addr, { sent: 1, received: 0, last: msgDate })
  }
}

function recordReceived(stats: Map<string, ContactAccum>, addr: string, msgDate: number): void {
  const cur = stats.get(addr)
  if (cur) {
    cur.received += 1
    if (msgDate > cur.last) cur.last = msgDate
  } else {
    stats.set(addr, { sent: 0, received: 1, last: msgDate })
  }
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
}

async function scanSingleAccountMessages(
  db: Database.Database,
  accountId: number,
  sentFolderIds: Set<number>,
  inboxFolderIds: Set<number>,
  stats: Map<string, ContactAccum>,
  nameStats: Map<string, Map<string, { count: number; latest: number }>>
): Promise<number> {
  // Single-account fast path: one streaming pass over messages collects
  // Sent counts, Inbox counts, last_interaction, and display names together.
  const chunkStmt = db.prepare(
    `SELECT id, account_id, folder_id, from_addr, from_name, to_json, date, internal_date
     FROM messages WHERE id > ? ORDER BY id LIMIT ?`
  )
  let slices = 0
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
          for (const addr of extractSentAddresses(r.to_json)) recordSent(stats, addr, msgDate)
        } else if (inboxFolderIds.has(r.folder_id) && r.from_addr !== null) {
          recordReceived(stats, sqliteLower(r.from_addr), msgDate)
        }
      }
    }
    lastId = rows[rows.length - 1].id
    if (rows.length < READ_SLICE_SIZE) break
    await yieldEventLoop()
  }
  return slices
}

async function scanMultiAccountFolders(
  db: Database.Database,
  sentFolderIds: Set<number>,
  inboxFolderIds: Set<number>,
  stats: Map<string, ContactAccum>
): Promise<number> {
  let slices = 0
  const relevantFolderIds = [...sentFolderIds, ...inboxFolderIds]
  if (relevantFolderIds.length === 0) return slices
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
          for (const addr of extractSentAddresses(r.to_json)) recordSent(stats, addr, msgDate)
        } else if (r.from_addr !== null) {
          recordReceived(stats, sqliteLower(r.from_addr), msgDate)
        }
      }
      lastUid = rows[rows.length - 1].uid
      if (rows.length < READ_SLICE_SIZE) break
      await yieldEventLoop()
    }
  }
  return slices
}

async function resolveMultiAccountDisplayNames(
  db: Database.Database,
  stats: Map<string, ContactAccum>,
  directNames: Map<string, string | null>,
  nameStats: Map<string, Map<string, { count: number; latest: number }>>
): Promise<number> {
  let slices = 0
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
  return slices
}

async function writeChunksInSlices<T>(
  db: Database.Database,
  items: T[],
  isInvalidated: () => boolean,
  writeItem: (item: T) => void
): Promise<{ slices: number; rowsWritten: number }> {
  let slices = 0
  let rowsWritten = 0
  for (let i = 0; i < items.length; i += WRITE_SLICE_SIZE) {
    await yieldEventLoop()
    if (isInvalidated()) break
    const slice = items.slice(i, i + WRITE_SLICE_SIZE)
    db.transaction(() => {
      for (const item of slice) writeItem(item)
    })()
    slices += 1
    rowsWritten += slice.length
  }
  return { slices, rowsWritten }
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

      const stats = new Map<string, ContactAccum>()
      const nameStats = new Map<string, Map<string, { count: number; latest: number }>>()
      const directNames = new Map<string, string | null>()

      if (accountCount <= 1) {
        slices += await scanSingleAccountMessages(
          db,
          accountId,
          sentFolderIds,
          inboxFolderIds,
          stats,
          nameStats
        )
      } else {
        slices += await scanMultiAccountFolders(db, sentFolderIds, inboxFolderIds, stats)
        slices += await resolveMultiAccountDisplayNames(db, stats, directNames, nameStats)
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

        const insertRes = await writeChunksInSlices(
          db,
          toInsert,
          () => activeDirty.invalidated,
          (row) => {
            insertStmt.run(
              accountId,
              row.addr,
              row.sent_count,
              row.received_count,
              row.last_interaction,
              row.display_name
            )
          }
        )
        slices += insertRes.slices
        totalRowsWritten += insertRes.rowsWritten

        if (!activeDirty.invalidated) {
          const updateRes = await writeChunksInSlices(
            db,
            toUpdate,
            () => activeDirty.invalidated,
            (row) => {
              updateStmt.run(
                row.sent_count,
                row.received_count,
                row.last_interaction,
                row.display_name,
                accountId,
                row.addr
              )
            }
          )
          slices += updateRes.slices
          totalRowsWritten += updateRes.rowsWritten
        }

        if (!activeDirty.invalidated) {
          const deleteRes = await writeChunksInSlices(
            db,
            toDelete,
            () => activeDirty.invalidated,
            (addr) => {
              deleteStmt.run(accountId, addr)
            }
          )
          slices += deleteRes.slices
          totalRowsWritten += deleteRes.rowsWritten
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

  return { mode: 'sliced', rebuilt: false, slices, rowsWritten: totalRowsWritten }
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
