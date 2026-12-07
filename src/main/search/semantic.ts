import { performance } from 'node:perf_hooks'
import type Database from 'better-sqlite3-multiple-ciphers'
import type { SemanticSearchHit, SemanticSearchIndex, SemanticSearchSignal } from '@shared/types'
import { embedQuery, embeddingIndexer } from '../ai/embeddings'
import { htmlToText } from '../mail/parser'
import { foldSharpS } from './fold'
import { fuzzySenderMessageIdsAsync } from './fuzzy-sender'
import { dedupeByThread, reciprocalRankFusion } from './ranking'

export interface SemanticSearchInput {
  q: string
  limit: number
  accountId?: number
}

export interface SemanticSearchResult {
  hits: SemanticSearchHit[]
  index: SemanticSearchIndex
  mode: 'hybrid' | 'fulltext'
}

interface RankedMessage {
  messageId: number
}

interface SearchRow {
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

interface SearchMetaRow {
  message_id: number
  thread_key: string
  mail_date: number | null
}

export interface SemanticSearchDependencies {
  embedQuery?: (text: string) => Promise<Float32Array[]>
  vectorCandidates?: (
    db: Database.Database,
    vector: Float32Array,
    limit: number,
    accountId?: number
  ) => RankedMessage[]
}

// `draft` also catches drafts in folders without special-use. The
// normalized special-use check covers \Junk/\Spam, \Trash and \Drafts.
const SEARCHABLE_MESSAGE_SQL = `
  m.draft = 0
  AND lower(replace(coalesce(f.special_use, ''), char(92), ''))
      NOT IN ('junk', 'spam', 'trash', 'drafts')
  AND lower(trim(f.path))
      NOT IN ('junk', 'spam', 'trash', 'drafts', 'entwürfe', 'papierkorb')`

const STOP_WORDS = new Set([
  // Natural German questions
  'aber',
  'als',
  'auch',
  'auf',
  'aus',
  'bei',
  'bin',
  'bis',
  'das',
  'dass',
  'der',
  'die',
  'dieser',
  'diese',
  'dieses',
  'eine',
  'einer',
  'einem',
  'einen',
  'email',
  'mail',
  'für',
  'hat',
  'habe',
  'haben',
  'ich',
  'im',
  'in',
  'ist',
  'mir',
  'mit',
  'meine',
  'meiner',
  'mich',
  'nach',
  'oder',
  'sie',
  'sind',
  'und',
  'von',
  'wann',
  'war',
  'was',
  'wegen',
  'welche',
  'welcher',
  'welchem',
  'welchen',
  'wer',
  'wie',
  'wo',
  'wurde',
  'wurden',
  'zum',
  'zur',
  // English questions in a mixed mailbox
  'a',
  'an',
  'and',
  'are',
  'did',
  'do',
  'email',
  'for',
  'from',
  'how',
  'i',
  'in',
  'is',
  'mail',
  'me',
  'my',
  'of',
  'on',
  'the',
  'to',
  'was',
  'what',
  'when',
  'where',
  'which',
  'who',
  'with'
])

function rawQueryTokens(query: string): string[] {
  return (query.toLocaleLowerCase('de-DE').match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (token) => token.length >= 2
  )
}

/** Meaningful terms for the local FTS path. */
export function queryTerms(query: string): string[] {
  const raw = rawQueryTokens(query)
  const meaningful = raw.filter((token) => !STOP_WORDS.has(token))
  return [...new Set(meaningful.length > 0 ? meaningful : raw)].slice(0, 16)
}

const SLICE_BUDGET_MS = 14
const DENSE_SCORE_MAX_ID = 500_000
const DENSE_PROMOTE_THRESHOLD = 2_048
const VERIFY_BATCH_SIZE = 256
const STATUS_CHUNK_IDS = 15_000

/**
 * Tracks whether `messages_fts_data` pages may be cold in the 32 MiB SQLCipher
 * page cache (true on a fresh DB handle or after a large `messages` status scan).
 * When cold, pre-warming each term's posting lists via `count(*)` and yielding
 * before `bm25()` splits encrypted page decryption (~25 ms) from scoring (~39 ms)
 * so even a cold-cache common-term slice stays below 50 ms.
 */
const ftsCacheMayBeCold = new WeakMap<Database.Database, boolean>()

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

function ftsTerms(query: string): string[] {
  return queryTerms(query)
    .map((term) => foldSharpS(term))
    .filter((term) => term.length >= 3)
}

/**
 * Only self-built, quoted terms reach MATCH. With the trigram index a quoted
 * term matches any substring — this is what makes German compounds findable
 * ("tafeln" → "großflächentafeln"). Terms below three characters cannot hit
 * the trigram index and are dropped; ß is folded to ss like at index time.
 */
export function buildFtsMatch(query: string): string {
  return ftsTerms(query)
    .map((term) => `"${term.replace(/"/g, '""')}"`)
    .join(' OR ')
}

function searchableFolderIds(db: Database.Database, accountId?: number): number[] {
  return db
    .prepare(
      `SELECT f.id
         FROM folders f
         WHERE lower(replace(coalesce(f.special_use, ''), char(92), ''))
               NOT IN ('junk', 'spam', 'trash', 'drafts')
           AND lower(trim(f.path))
               NOT IN ('junk', 'spam', 'trash', 'drafts', 'entwürfe', 'papierkorb')
           AND (? IS NULL OR f.account_id = ?)`
    )
    .pluck()
    .all(accountId ?? null, accountId ?? null) as number[]
}

interface ScoredCandidate {
  messageId: number
  score: number
  sortDate: number
}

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
async function ftsCandidatesAsync(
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

function vectorBlob(vector: Float32Array): Buffer {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength)
}

export function sqliteVectorCandidates(
  db: Database.Database,
  vector: Float32Array,
  limit: number,
  accountId?: number
): RankedMessage[] {
  // Fetch more neighbors than needed in the end: forbidden folders and
  // other accounts are only filtered out after the vec0 KNN step.
  const k = Math.min(500, Math.max(64, limit * 6))
  return db
    .prepare(
      `SELECT m.id AS messageId
       FROM (
         SELECT rowid, distance FROM message_vecs
         WHERE embedding MATCH ? AND k = ?
       ) knn
       JOIN messages m ON m.id = knn.rowid
       JOIN folders f ON f.id = m.folder_id
       WHERE ${SEARCHABLE_MESSAGE_SQL}
         AND (? IS NULL OR m.account_id = ?)
       ORDER BY knn.distance ASC
       LIMIT ?`
    )
    .all(vectorBlob(vector), k, accountId ?? null, accountId ?? null, limit) as RankedMessage[]
}

async function semanticCandidates(
  db: Database.Database,
  query: string,
  limit: number,
  accountId: number | undefined,
  dependencies: SemanticSearchDependencies
): Promise<RankedMessage[]> {
  try {
    const makeEmbedding = dependencies.embedQuery ?? embedQuery
    const vectors = await makeEmbedding(query)
    if (!vectors[0]) return []
    return (dependencies.vectorCandidates ?? sqliteVectorCandidates)(
      db,
      vectors[0],
      limit,
      accountId
    )
  } catch (error) {
    // Model not loaded yet, download offline or index empty: the
    // local full-text search stays usable without a visible error.
    console.warn(
      '[search] Semantischer Pfad nicht verfügbar, nutze Volltext:',
      error instanceof Error ? error.message : String(error)
    )
    return []
  }
}

const INDEX_STATUS_TTL_MS = 60_000
let indexStatusCache: {
  db: Database.Database
  key: number | 'all'
  at: number
  value: SemanticSearchIndex
} | null = null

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
  indexStatusCache = { db, key: accountId ?? 'all', at: Date.now(), value }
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
async function cachedIndexStatusAsync(
  db: Database.Database,
  accountId?: number
): Promise<SemanticSearchIndex> {
  const key = accountId ?? 'all'
  const now = Date.now()
  if (
    indexStatusCache &&
    indexStatusCache.db === db &&
    indexStatusCache.key === key &&
    now - indexStatusCache.at < INDEX_STATUS_TTL_MS
  ) {
    return indexStatusCache.value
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

function loadMeta(db: Database.Database, messageIds: number[]): Map<number, SearchMetaRow> {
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

function loadRows(db: Database.Database, messageIds: number[]): Map<number, SearchRow> {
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

/**
 * Fully local hybrid search: FTS5/BM25 and multilingual-e5/sqlite-vec
 * yield independent ranked message lists, RRF combines them. Only then
 * is it deduplicated per thread.
 */
export async function searchSemantic(
  db: Database.Database,
  input: SemanticSearchInput,
  dependencies: SemanticSearchDependencies = {}
): Promise<SemanticSearchResult> {
  const query = input.q.trim()
  const limit = Math.max(1, Math.min(100, input.limit))
  const candidateLimit = Math.min(400, Math.max(60, limit * 8))
  const terms = queryTerms(query)

  // Embedding generation starts before the FTS query and can thus do
  // model/I/O work in parallel.
  const vectorPromise = semanticCandidates(db, query, candidateLimit, input.accountId, dependencies)
  const lexical = await ftsCandidatesAsync(db, query, candidateLimit, input.accountId)
  // Typo-tolerant sender channel: "mail von jens buetfisch" finds the sender
  // even when FTS misses because of a dropped letter (M92).
  const senderIds = await fuzzySenderMessageIdsAsync(db, terms, 24, input.accountId)
  const semantic = await vectorPromise

  const ranked = reciprocalRankFusion([
    // Weight tuned on the 57-case real-mailbox gold set (M96): 1.3 keeps rare
    // exact matches from being diluted by the broad semantic candidate list.
    { signal: 'fulltext', messageIds: lexical.map((row) => row.messageId), weight: 1.3 },
    { signal: 'semantic', messageIds: semantic.map((row) => row.messageId) },
    { signal: 'sender', messageIds: senderIds, weight: 1.1 }
  ])

  // Stage 1: resolve only thread keys & dates so thread deduplication runs
  // BEFORE hydrating full bodies, attachments, and excerpts (8-30 winners
  // instead of up to 400+ raw candidates).
  const metaById = loadMeta(
    db,
    ranked.map((candidate) => candidate.messageId)
  )
  const dedupeEntries = ranked.flatMap((candidate) => {
    const meta = metaById.get(candidate.messageId)
    return meta ? [{ candidate, threadKey: meta.thread_key, date: meta.mail_date }] : []
  })
  const winningEntries = dedupeByThread(dedupeEntries, limit)

  // Stage 2: hydrate full rows, signals, and excerpts ONLY for the <= limit winners.
  const rowsById = loadRows(
    db,
    winningEntries.map((entry) => entry.candidate.messageId)
  )
  const hits = winningEntries.flatMap(({ candidate }): SemanticSearchHit[] => {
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

  return {
    hits,
    index: await cachedIndexStatusAsync(db, input.accountId),
    mode: semantic.length > 0 ? 'hybrid' : 'fulltext'
  }
}

/** Readable alias for evaluations and other main-process callers. */
export const semanticSearch = searchSemantic
