import { performance } from 'node:perf_hooks'
import type Database from 'better-sqlite3-multiple-ciphers'
import { ftsTerms } from './query'
import {
  ftsCacheMayBeCold,
  searchableFolderIds,
  SLICE_BUDGET_MS,
  yieldToEventLoop
} from './searchable'

export interface RankedMessage {
  messageId: number
}

interface ScoredCandidate {
  messageId: number
  score: number
  sortDate: number
}

const DENSE_SCORE_MAX_ID = 500_000
const DENSE_PROMOTE_THRESHOLD = 2_048
const VERIFY_BATCH_SIZE = 256

/**
 * FTS5 BM25 over `t1 OR t2` is strictly additive across terms up to 1-ULP
 * hardware FMA rounding (~1e-21 on small scores). Treating scores within a
 * tiny relative epsilon as tied ensures exact `sortDate DESC` tie-breaking.
 */
function scoresTied(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(1e-18, Math.abs(a) * 1e-12)
}

function compareScored(a: ScoredCandidate, b: ScoredCandidate): number {
  if (!scoresTied(a.score, b.score)) return a.score - b.score
  return b.sortDate - a.sortDate || a.messageId - b.messageId
}

/** Bounded max-heap (worst score at index 0) for O(N log K) top-K extraction. */
function pushTopK(
  heapId: Int32Array,
  heapScore: Float64Array,
  size: number,
  capacity: number,
  id: number,
  score: number
): number {
  if (size < capacity) {
    let i = size
    heapId[i] = id
    heapScore[i] = score
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (
        heapScore[i] < heapScore[parent] ||
        (heapScore[i] === heapScore[parent] && heapId[i] <= heapId[parent])
      ) {
        break
      }
      const ti = heapId[i]
      heapId[i] = heapId[parent]
      heapId[parent] = ti
      const ts = heapScore[i]
      heapScore[i] = heapScore[parent]
      heapScore[parent] = ts
      i = parent
    }
    return size + 1
  }
  if (score > heapScore[0] || (score === heapScore[0] && id >= heapId[0])) return size
  heapId[0] = id
  heapScore[0] = score
  let i = 0
  while (true) {
    let worst = i
    const left = (i << 1) + 1
    const right = left + 1
    if (
      left < capacity &&
      (heapScore[left] > heapScore[worst] ||
        (heapScore[left] === heapScore[worst] && heapId[left] > heapId[worst]))
    ) {
      worst = left
    }
    if (
      right < capacity &&
      (heapScore[right] > heapScore[worst] ||
        (heapScore[right] === heapScore[worst] && heapId[right] > heapId[worst]))
    ) {
      worst = right
    }
    if (worst === i) break
    const ti = heapId[i]
    heapId[i] = heapId[worst]
    heapId[worst] = ti
    const ts = heapScore[i]
    heapScore[i] = heapScore[worst]
    heapScore[worst] = ts
    i = worst
  }
  return size
}

function verifyFtsBatch(
  db: Database.Database,
  ids: number[],
  folderIds: number[],
  accountId: number | undefined
): Map<number, number> {
  if (ids.length === 0) return new Map()
  const idPlaceholders = Array.from({ length: ids.length }, () => '?').join(',')
  const folderPlaceholders = Array.from({ length: folderIds.length }, () => '?').join(',')
  const rows = db
    .prepare(
      `SELECT m.id, coalesce(m.date, m.internal_date, 0) AS sortDate
       FROM messages m
       WHERE m.id IN (${idPlaceholders})
         AND m.draft = 0
         AND +m.folder_id IN (${folderPlaceholders})
         AND (? IS NULL OR +m.account_id = ?)`
    )
    .raw(true)
    .all(...ids, ...folderIds, accountId ?? null, accountId ?? null) as Array<[number, number]>
  const valid = new Map<number, number>()
  for (let i = 0; i < rows.length; i++) valid.set(rows[i][0], rows[i][1])
  return valid
}

/**
 * Per-term additive FTS5/BM25 retrieval without joining `messages` during the
 * posting-list scan.
 *
 * Why: joining `messages` inside `ORDER BY bm25(...)` probes the encrypted
 * `messages` table for every matching posting (50k probes on common terms),
 * thrashing the 32 MiB SQLCipher cache and blocking the main thread for
 * 80–175 ms in a single call. Evaluating each term independently (closed SQL
 * calls, zero open cursors across event-loop yields) keeps individual slices
 * under 50 ms while computing exact additive BM25 scores and exact
 * `(bm25 ASC, sortDate DESC)` ordering.
 */
export async function ftsCandidatesAsync(
  db: Database.Database,
  query: string,
  limit: number,
  accountId?: number
): Promise<RankedMessage[]> {
  const terms = ftsTerms(query)
  if (terms.length === 0) return []
  const folderIds = searchableFolderIds(db, accountId)
  if (folderIds.length === 0) return []
  const maxId = (db.prepare('SELECT max(id) FROM messages').pluck().get() as number | null) ?? 0
  if (maxId <= 0) return []

  const ftsStmt = db
    .prepare(
      `SELECT rowid, bm25(messages_fts, 8.0, 4.0, 1.5, 1.0)
       FROM messages_fts
       WHERE messages_fts MATCH ?`
    )
    .raw(true)
  const coldFts = ftsCacheMayBeCold.get(db) !== false
  const ftsCountStmt = coldFts
    ? db.prepare(`SELECT count(*) FROM messages_fts WHERE messages_fts MATCH ?`).pluck()
    : null

  let sparse: Map<number, number> | null = new Map()
  let denseScores: Float64Array | null = null
  let denseSeen: Uint8Array | null = null
  let totalMatched = 0
  let sliceStart = performance.now()

  for (let t = 0; t < terms.length; t++) {
    const quoted = `"${terms[t].replace(/"/g, '""')}"`
    if (ftsCountStmt) {
      const matchedCount = ftsCountStmt.get(quoted) as number
      if (matchedCount === 0) continue
      if (performance.now() - sliceStart >= SLICE_BUDGET_MS) {
        await yieldToEventLoop()
        sliceStart = performance.now()
      }
    }
    const rows = ftsStmt.all(quoted) as Array<[number, number]>
    if (sparse && rows.length > DENSE_PROMOTE_THRESHOLD && maxId <= DENSE_SCORE_MAX_ID) {
      denseScores = new Float64Array(maxId + 1)
      denseSeen = new Uint8Array(maxId + 1)
      for (const [id, score] of sparse) {
        if (id >= 0 && id <= maxId) {
          denseScores[id] = score
          denseSeen[id] = 1
        }
      }
      sparse = null
    }
    if (denseScores && denseSeen) {
      for (let i = 0; i < rows.length; i++) {
        const id = rows[i][0]
        if (id < 0 || id > maxId) continue
        if (denseSeen[id] === 0) {
          denseSeen[id] = 1
          denseScores[id] = rows[i][1]
          totalMatched += 1
        } else {
          denseScores[id] += rows[i][1]
        }
      }
    } else if (sparse) {
      for (let i = 0; i < rows.length; i++) {
        const id = rows[i][0]
        const prev = sparse.get(id)
        if (prev === undefined) {
          sparse.set(id, rows[i][1])
          totalMatched += 1
        } else {
          sparse.set(id, prev + rows[i][1])
        }
      }
    }
    if (performance.now() - sliceStart >= SLICE_BUDGET_MS) {
      await yieldToEventLoop()
      sliceStart = performance.now()
    }
  }
  ftsCacheMayBeCold.set(db, false)

  if (totalMatched === 0) return []

  // Fast path: extract the top `poolCapacity` by BM25 via a bounded max-heap
  // and verify them in closed 256-id rowid batches against `messages`.
  const poolCapacity = Math.min(totalMatched, Math.max(limit * 4, VERIFY_BATCH_SIZE))
  const heapId = new Int32Array(poolCapacity)
  const heapScore = new Float64Array(poolCapacity)
  let heapLen = 0

  if (denseScores && denseSeen) {
    for (let id = 1; id <= maxId; id++) {
      if (denseSeen[id] === 0) continue
      heapLen = pushTopK(heapId, heapScore, heapLen, poolCapacity, id, denseScores[id])
    }
  } else if (sparse) {
    for (const [id, score] of sparse) {
      heapLen = pushTopK(heapId, heapScore, heapLen, poolCapacity, id, score)
    }
  }

  const poolMaxScore = heapLen > 0 ? heapScore[0] : 0
  const initialPool: Array<{ id: number; score: number }> = new Array(heapLen)
  const checkedIds = new Set<number>()
  for (let i = 0; i < heapLen; i++) {
    initialPool[i] = { id: heapId[i], score: heapScore[i] }
    checkedIds.add(heapId[i])
  }
  initialPool.sort((a, b) => a.score - b.score || a.id - b.id)

  const accepted: ScoredCandidate[] = []
  for (let pos = 0; pos < initialPool.length; pos += VERIFY_BATCH_SIZE) {
    const batch = initialPool.slice(pos, pos + VERIFY_BATCH_SIZE)
    const valid = verifyFtsBatch(
      db,
      batch.map((entry) => entry.id),
      folderIds,
      accountId
    )
    for (let i = 0; i < batch.length; i++) {
      const sortDate = valid.get(batch[i].id)
      if (sortDate !== undefined) {
        accepted.push({ messageId: batch[i].id, score: batch[i].score, sortDate })
      }
    }
  }

  let cutoffScore = Number.POSITIVE_INFINITY
  if (accepted.length >= limit) {
    accepted.sort((a, b) => a.score - b.score)
    cutoffScore = accepted[limit - 1].score
  }

  const needFallback =
    heapLen < totalMatched &&
    (accepted.length < limit ||
      cutoffScore >= poolMaxScore ||
      scoresTied(cutoffScore, poolMaxScore))

  if (needFallback) {
    const remaining: Array<{ id: number; score: number }> = []
    if (denseScores && denseSeen) {
      for (let id = 1; id <= maxId; id++) {
        if (denseSeen[id] === 0 || checkedIds.has(id)) continue
        const score = denseScores[id]
        if (accepted.length < limit || score < cutoffScore || scoresTied(score, cutoffScore)) {
          remaining.push({ id, score })
        }
      }
    } else if (sparse) {
      for (const [id, score] of sparse) {
        if (checkedIds.has(id)) continue
        if (accepted.length < limit || score < cutoffScore || scoresTied(score, cutoffScore)) {
          remaining.push({ id, score })
        }
      }
    }
    remaining.sort((a, b) => a.score - b.score || a.id - b.id)
    for (let pos = 0; pos < remaining.length; pos += VERIFY_BATCH_SIZE) {
      if (
        accepted.length >= limit &&
        remaining[pos].score > cutoffScore &&
        !scoresTied(remaining[pos].score, cutoffScore)
      ) {
        break
      }
      if (performance.now() - sliceStart >= SLICE_BUDGET_MS) {
        await yieldToEventLoop()
        sliceStart = performance.now()
      }
      const batch = remaining.slice(pos, pos + VERIFY_BATCH_SIZE)
      const valid = verifyFtsBatch(
        db,
        batch.map((entry) => entry.id),
        folderIds,
        accountId
      )
      for (let i = 0; i < batch.length; i++) {
        const sortDate = valid.get(batch[i].id)
        if (sortDate !== undefined) {
          accepted.push({ messageId: batch[i].id, score: batch[i].score, sortDate })
        }
      }
      if (accepted.length >= limit) {
        accepted.sort((a, b) => a.score - b.score)
        cutoffScore = accepted[limit - 1].score
      }
    }
  }

  accepted.sort(compareScored)
  return accepted.slice(0, limit).map((row) => ({ messageId: row.messageId }))
}
