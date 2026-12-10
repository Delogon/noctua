import { performance } from 'node:perf_hooks'
import type Database from 'better-sqlite3-multiple-ciphers'
import type { SemanticSearchIndex } from '@shared/types'
import { embeddingIndexer } from '../ai/embeddings'
import {
  ftsCacheMayBeCold,
  searchableFolderIds,
  SLICE_BUDGET_MS,
  yieldToEventLoop
} from './searchable'

const STATUS_CHUNK_IDS = 15_000
const INDEX_STATUS_TTL_MS = 60_000

const indexStatusCache = new WeakMap<
  Database.Database,
  Map<number | 'all', { at: number; value: SemanticSearchIndex }>
>()

function buildIndexStatus(
  totalMessages: number,
  searchableMessages: number,
  embeddedMessages: number
): SemanticSearchIndex {
  return {
    totalMessages,
    searchableMessages,
    embeddedMessages,
    coverage: totalMessages === 0 ? 0 : embeddedMessages / totalMessages,
    ready: searchableMessages > 0 || embeddedMessages > 0
  }
}

function storeIndexStatusCache(
  db: Database.Database,
  accountId: number | undefined,
  value: SemanticSearchIndex
): SemanticSearchIndex {
  let byAccount = indexStatusCache.get(db)
  if (!byAccount) {
    byAccount = new Map()
    indexStatusCache.set(db, byAccount)
  }
  byAccount.set(accountId ?? 'all', { at: Date.now(), value })
  return value
}

/**
 * Counts embedded searchable messages, driving from `message_vecs` first via
 * `CROSS JOIN` so an empty or small vector table never scans `messages`.
 * Exported for the query-plan test.
 */
export function embeddedCountSql(folderCount: number): string {
  const folderPlaceholders = Array.from({ length: folderCount }, () => '?').join(',')
  return `SELECT count(*) AS count
       FROM message_vecs vec
       CROSS JOIN messages m ON m.id = vec.rowid
       WHERE m.draft = 0
         AND +m.folder_id IN (${folderPlaceholders})
         AND (? IS NULL OR +m.account_id = ?)`
}

function resolveEmbeddedMessages(
  db: Database.Database,
  folderIds: number[],
  totalMessages: number,
  accountId?: number
): number {
  // The running indexer additionally knows the content hash and model version and
  // is therefore more accurate for the global state than a mere vec0 count.
  // Checking it first avoids a redundant vec0 scan when the indexer is active.
  if (accountId == null) {
    try {
      const liveStatus = embeddingIndexer.getStatus()
      if (liveStatus.eligible > 0 || liveStatus.indexed > 0) {
        return Math.min(totalMessages, liveStatus.indexed)
      }
    } catch {
      // Partially migrated DB: fall through to vec0 count.
    }
  }
  if (folderIds.length === 0) return 0
  try {
    const row = db
      .prepare(embeddedCountSql(folderIds.length))
      .get(...folderIds, accountId ?? null, accountId ?? null) as { count: number }
    return row.count
  } catch {
    // sqlite-vec not loaded: the FTS status is still correct.
    return 0
  }
}

function countTotalAndSearchableFallback(
  db: Database.Database,
  folderIds: number[],
  accountId?: number
): { totalMessages: number; searchableMessages: number } {
  const folderPlaceholders = Array.from({ length: folderIds.length }, () => '?').join(',')
  const totalMessages = (
    db
      .prepare(
        `SELECT count(*) AS count
         FROM messages m
         WHERE m.draft = 0
           AND m.folder_id IN (${folderPlaceholders})
           AND (? IS NULL OR +m.account_id = ?)`
      )
      .get(...folderIds, accountId ?? null, accountId ?? null) as { count: number }
  ).count
  let searchableMessages = 0
  try {
    searchableMessages = (
      db
        .prepare(
          `SELECT count(*) AS count
           FROM messages_fts ft
           JOIN messages m ON m.id = ft.rowid
           WHERE m.draft = 0
             AND +m.folder_id IN (${folderPlaceholders})
             AND (? IS NULL OR +m.account_id = ?)`
        )
        .get(...folderIds, accountId ?? null, accountId ?? null) as { count: number }
    ).count
  } catch {
    // An old/partially migrated DB should not block the rest of the search.
  }
  return { totalMessages, searchableMessages }
}

export function semanticIndexStatus(
  db: Database.Database,
  accountId?: number
): SemanticSearchIndex {
  const folderIds = searchableFolderIds(db, accountId)
  if (folderIds.length === 0) {
    return storeIndexStatusCache(db, accountId, buildIndexStatus(0, 0, 0))
  }
  const folderPlaceholders = Array.from({ length: folderIds.length }, () => '?').join(',')
  let totalMessages: number
  let searchableMessages: number
  try {
    // Single pass counts both total and FTS-indexed searchable messages via the
    // lightweight `_docsize` PK shadow table instead of scanning `messages` twice.
    const counts = db
      .prepare(
        `SELECT count(*) AS total,
                coalesce(sum(EXISTS (SELECT 1 FROM messages_fts_docsize d WHERE d.id = m.id)), 0) AS searchable
         FROM messages m
         WHERE m.draft = 0
           AND m.folder_id IN (${folderPlaceholders})
           AND (? IS NULL OR +m.account_id = ?)`
      )
      .get(...folderIds, accountId ?? null, accountId ?? null) as {
      total: number
      searchable: number
    }
    totalMessages = counts.total
    searchableMessages = counts.searchable
  } catch {
    const fallback = countTotalAndSearchableFallback(db, folderIds, accountId)
    totalMessages = fallback.totalMessages
    searchableMessages = fallback.searchableMessages
  }

  const embeddedMessages = resolveEmbeddedMessages(db, folderIds, totalMessages, accountId)
  if (totalMessages >= STATUS_CHUNK_IDS) ftsCacheMayBeCold.set(db, true)
  return storeIndexStatusCache(
    db,
    accountId,
    buildIndexStatus(totalMessages, searchableMessages, embeddedMessages)
  )
}

/**
 * The index state only feeds the owl's footer, but counts across the
 * entire full-text and vector index for it. Warm calls return from the
 * 60-second cache immediately; cold refreshes chunk by `messages.id` range
 * using closed queries (zero open cursors across yields) so large mailboxes
 * stay well below a 50 ms main-thread slice.
 */
export async function cachedIndexStatusAsync(
  db: Database.Database,
  accountId?: number
): Promise<SemanticSearchIndex> {
  const key = accountId ?? 'all'
  const now = Date.now()
  const hit = indexStatusCache.get(db)?.get(key)
  if (hit && now - hit.at < INDEX_STATUS_TTL_MS) {
    return hit.value
  }

  const folderIds = searchableFolderIds(db, accountId)
  if (folderIds.length === 0) {
    return storeIndexStatusCache(db, accountId, buildIndexStatus(0, 0, 0))
  }
  const bounds = db
    .prepare(
      `SELECT (SELECT min(id) FROM messages) AS minId,
              (SELECT max(id) FROM messages) AS maxId`
    )
    .get() as { minId: number | null; maxId: number | null }
  if (bounds.minId === null || bounds.maxId === null) {
    return storeIndexStatusCache(db, accountId, buildIndexStatus(0, 0, 0))
  }
  if (bounds.maxId - bounds.minId < STATUS_CHUNK_IDS) {
    return semanticIndexStatus(db, accountId)
  }

  const folderPlaceholders = Array.from({ length: folderIds.length }, () => '?').join(',')
  let totalMessages = 0
  let searchableMessages = 0
  try {
    const chunkStmt = db.prepare(
      `SELECT count(*) AS total,
              coalesce(sum(EXISTS (SELECT 1 FROM messages_fts_docsize d WHERE d.id = m.id)), 0) AS searchable
       FROM messages m
       WHERE m.id >= ? AND m.id < ?
         AND m.draft = 0
         AND +m.folder_id IN (${folderPlaceholders})
         AND (? IS NULL OR +m.account_id = ?)`
    )
    let sliceStart = performance.now()
    for (let cursor = bounds.minId; cursor <= bounds.maxId; cursor += STATUS_CHUNK_IDS) {
      if (cursor > bounds.minId && performance.now() - sliceStart >= SLICE_BUDGET_MS) {
        await yieldToEventLoop()
        sliceStart = performance.now()
      }
      const chunk = chunkStmt.get(
        cursor,
        cursor + STATUS_CHUNK_IDS,
        ...folderIds,
        accountId ?? null,
        accountId ?? null
      ) as { total: number; searchable: number }
      totalMessages += chunk.total
      searchableMessages += chunk.searchable
    }
  } catch {
    const fallback = countTotalAndSearchableFallback(db, folderIds, accountId)
    totalMessages = fallback.totalMessages
    searchableMessages = fallback.searchableMessages
  }

  const embeddedMessages = resolveEmbeddedMessages(db, folderIds, totalMessages, accountId)
  if (totalMessages >= STATUS_CHUNK_IDS) ftsCacheMayBeCold.set(db, true)
  return storeIndexStatusCache(
    db,
    accountId,
    buildIndexStatus(totalMessages, searchableMessages, embeddedMessages)
  )
}
