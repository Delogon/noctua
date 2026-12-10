import type Database from 'better-sqlite3-multiple-ciphers'
import type { SemanticSearchHit, SemanticSearchIndex } from '@shared/types'
import { embedQuery } from '../ai/embeddings'
import { ftsCandidatesAsync, type RankedMessage } from './fts-retrieval'
import { fuzzySenderMessageIdsAsync } from './fuzzy-sender'
import {
  buildSearchHits,
  evidenceExcerpt,
  loadSearchMeta,
  loadSearchRows,
  searchMetaSql,
  searchRowsSql
} from './hydrate'
import { cachedIndexStatusAsync, embeddedCountSql, semanticIndexStatus } from './index-status'
import { buildFtsMatch, queryTerms } from './query'
import { dedupeByThread, reciprocalRankFusion } from './ranking'
import { SEARCHABLE_MESSAGE_SQL } from './searchable'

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

export interface SemanticSearchDependencies {
  embedQuery?: (text: string) => Promise<Float32Array[]>
  vectorCandidates?: (
    db: Database.Database,
    vector: Float32Array,
    limit: number,
    accountId?: number
  ) => RankedMessage[]
}

export {
  buildFtsMatch,
  embeddedCountSql,
  evidenceExcerpt,
  queryTerms,
  searchMetaSql,
  searchRowsSql,
  semanticIndexStatus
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
  const metaById = loadSearchMeta(
    db,
    ranked.map((candidate) => candidate.messageId)
  )
  const dedupeEntries = ranked.flatMap((candidate) => {
    const meta = metaById.get(candidate.messageId)
    return meta ? [{ candidate, threadKey: meta.thread_key, date: meta.mail_date }] : []
  })
  const winningEntries = dedupeByThread(dedupeEntries, limit)

  // Stage 2: hydrate full rows, signals, and excerpts ONLY for the <= limit winners.
  const rowsById = loadSearchRows(
    db,
    winningEntries.map((entry) => entry.candidate.messageId)
  )
  const hits = buildSearchHits(winningEntries, rowsById, terms)

  return {
    hits,
    index: await cachedIndexStatusAsync(db, input.accountId),
    mode: semantic.length > 0 ? 'hybrid' : 'fulltext'
  }
}

/** Readable alias for evaluations and other main-process callers. */
export const semanticSearch = searchSemantic
