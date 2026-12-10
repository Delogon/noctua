import { performance } from 'node:perf_hooks'
import type Database from 'better-sqlite3-multiple-ciphers'
import { foldSharpS } from './fold'

/**
 * Typo-tolerant sender lookup (M92): "letzte Mail von jens buetfisch" must
 * find "Bütefisch, Jens <jens.buetefisch@…>" even though the query drops an
 * "e" and the index folds ü→u. Query terms are matched against the tokens of
 * every known sender (name words + address local-part) with a bounded edit
 * distance; matched senders feed a dedicated recency-ordered candidate list
 * into search fusion and the owl retrieval basket.
 */

/** Levenshtein distance with early exit once `max` is exceeded. */
export function boundedLevenshtein(a: string, b: string, max: number): number {
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > max) return max + 1
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j++) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, substitution)
      rowMin = Math.min(rowMin, current[j])
    }
    if (rowMin > max) return max + 1
    previous = current
  }
  return previous[b.length]
}

/** Lowercase, fold ß→ss and strip diacritics — mirrors the FTS folding. */
export function normalizeToken(raw: string): string {
  for (let i = 0; i < raw.length; i++) {
    if (raw.charCodeAt(i) > 127) {
      return foldSharpS(raw.toLocaleLowerCase('de-DE'))
        .normalize('NFD')
        .replace(/\p{M}+/gu, '')
    }
  }
  return raw.toLowerCase()
}

export function allowedDistance(length: number): number {
  if (length <= 4) return 0
  if (length <= 6) return 1
  return 2
}

/** Generic mailbox words that must never identify a sender. */
export const GENERIC_TOKENS = new Set([
  'info',
  'kontakt',
  'contact',
  'office',
  'noreply',
  'no-reply',
  'newsletter',
  'service',
  'support',
  'team',
  'hallo',
  'hello'
])

export interface SenderRow {
  addr: string
  name: string | null
  weight: number
}

export function senderTokens(row: SenderRow): string[] {
  const local = row.addr.split('@')[0] ?? ''
  const parts = [...local.split(/[._\-+]/), ...(row.name ?? '').split(/[\s,._\-"']+/)]
  return [...new Set(parts.map(normalizeToken).filter((token) => token.length >= 3))]
}

export interface FuzzySenderMatch {
  addr: string
  distance: number
  weight: number
}

/**
 * Sender inventory as a token index: each distinct token once, grouped by
 * length, pointing to the senders that carry it. Rebuilt when new messages
 * arrived (max id changed) or after SENDER_INDEX_TTL_MS (deletes, renames).
 */
interface SenderIndex {
  maxId: number
  builtAt: number
  senders: SenderRow[]
  senderIndexByAddr: Map<string, number>
  tokensByLength: Map<number, Map<string, number[]>>
}

/**
 * Covering scan of `idx_msg_from_addr_lower(lower(from_addr), from_name)`.
 * Avoids `GROUP BY` on the expression index (which otherwise probes the
 * encrypted `messages` table for every row) and streams contiguous groups in
 * index order. Exported for the query-plan test.
 */
export const SENDER_SCAN_SQL = `SELECT lower(from_addr) AS addr, from_name AS name
       FROM messages
       WHERE lower(from_addr) > ''`

const SENDER_INDEX_TTL_MS = 60_000
const SENDER_SLICE_BUDGET_MS = 14
const SENDER_CHUNK_SIZE = 4_096
const senderIndexes = new WeakMap<Database.Database, SenderIndex>()
const inflightBuilds = new WeakMap<Database.Database, Promise<SenderIndex>>()

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

function indexSenderTokens(
  tokensByLength: Map<number, Map<string, number[]>>,
  sender: SenderRow,
  index: number
): void {
  for (const token of senderTokens(sender)) {
    if (GENERIC_TOKENS.has(token)) continue
    let byToken = tokensByLength.get(token.length)
    if (!byToken) tokensByLength.set(token.length, (byToken = new Map()))
    const owners = byToken.get(token)
    if (owners) owners.push(index)
    else byToken.set(token, [index])
  }
}

function aggregateRawSenders(
  rows: Array<[string, string | null]>,
  from: number,
  to: number,
  senders: SenderRow[],
  senderIndexByAddr: Map<string, number>
): void {
  let prevAddr = senders.length > 0 ? senders[senders.length - 1].addr : ''
  let prevRow = senders.length > 0 ? senders[senders.length - 1] : null
  for (let i = from; i < to; i++) {
    const [addr, name] = rows[i]
    if (prevRow !== null && addr === prevAddr) {
      prevRow.weight += 1
      if (name !== null && (prevRow.name === null || name > prevRow.name)) {
        prevRow.name = name
      }
      continue
    }
    const existingIndex = senderIndexByAddr.get(addr)
    if (existingIndex !== undefined) {
      const existing = senders[existingIndex]
      existing.weight += 1
      if (name !== null && (existing.name === null || name > existing.name)) {
        existing.name = name
      }
      prevAddr = addr
      prevRow = existing
    } else {
      const next: SenderRow = { addr, name, weight: 1 }
      senderIndexByAddr.set(addr, senders.length)
      senders.push(next)
      prevAddr = addr
      prevRow = next
    }
  }
}

function tryIncrementalUpdate(
  db: Database.Database,
  cached: SenderIndex,
  maxId: number
): SenderIndex | null {
  if (maxId < cached.maxId || maxId - cached.maxId > 1_000) return null
  const delta = db
    .prepare(
      `SELECT lower(from_addr), from_name
       FROM messages
       WHERE id > ? AND id <= ? AND lower(from_addr) > ''`
    )
    .raw(true)
    .all(cached.maxId, maxId) as Array<[string, string | null]>

  // If any existing sender's max(from_name) changes, fall back to a full rebuild
  // so no stale token from an older display name can linger.
  const addedIndices: number[] = []
  for (let i = 0; i < delta.length; i++) {
    const [addr, name] = delta[i]
    const existingIndex = cached.senderIndexByAddr.get(addr)
    if (existingIndex !== undefined) {
      const existing = cached.senders[existingIndex]
      if (name !== null && (existing.name === null || name > existing.name)) {
        return null
      }
    }
  }
  for (let i = 0; i < delta.length; i++) {
    const [addr, name] = delta[i]
    const existingIndex = cached.senderIndexByAddr.get(addr)
    if (existingIndex !== undefined) {
      cached.senders[existingIndex].weight += 1
    } else {
      const nextIndex = cached.senders.length
      const next: SenderRow = { addr, name, weight: 1 }
      cached.senderIndexByAddr.set(addr, nextIndex)
      cached.senders.push(next)
      addedIndices.push(nextIndex)
    }
  }
  for (const idx of addedIndices) {
    indexSenderTokens(cached.tokensByLength, cached.senders[idx], idx)
  }
  cached.maxId = maxId
  return cached
}

function senderIndex(db: Database.Database): SenderIndex {
  const maxId = (db.prepare('SELECT max(id) FROM messages').pluck().get() as number | null) ?? 0
  const now = Date.now()
  const cached = senderIndexes.get(db)
  if (cached && now - cached.builtAt < SENDER_INDEX_TTL_MS) {
    if (cached.maxId === maxId) return cached
    const updated = tryIncrementalUpdate(db, cached, maxId)
    if (updated) return updated
  }
  const rawRows = db.prepare(SENDER_SCAN_SQL).raw(true).all() as Array<[string, string | null]>
  const senders: SenderRow[] = []
  const senderIndexByAddr = new Map<string, number>()
  aggregateRawSenders(rawRows, 0, rawRows.length, senders, senderIndexByAddr)
  const tokensByLength = new Map<number, Map<string, number[]>>()
  for (let i = 0; i < senders.length; i++) {
    indexSenderTokens(tokensByLength, senders[i], i)
  }
  const index: SenderIndex = { maxId, builtAt: now, senders, senderIndexByAddr, tokensByLength }
  senderIndexes.set(db, index)
  return index
}

async function senderIndexAsync(db: Database.Database): Promise<SenderIndex> {
  const maxId = (db.prepare('SELECT max(id) FROM messages').pluck().get() as number | null) ?? 0
  const now = Date.now()
  const cached = senderIndexes.get(db)
  if (cached && now - cached.builtAt < SENDER_INDEX_TTL_MS) {
    if (cached.maxId === maxId) return cached
    const updated = tryIncrementalUpdate(db, cached, maxId)
    if (updated) return updated
  }
  const inflight = inflightBuilds.get(db)
  if (inflight) {
    const built = await inflight
    if (built.maxId >= maxId && Date.now() - built.builtAt < SENDER_INDEX_TTL_MS) return built
  }

  const build = (async (): Promise<SenderIndex> => {
    let sliceStart = performance.now()
    const rawRows = db.prepare(SENDER_SCAN_SQL).raw(true).all() as Array<[string, string | null]>
    const senders: SenderRow[] = []
    const senderIndexByAddr = new Map<string, number>()
    for (let pos = 0; pos < rawRows.length; pos += SENDER_CHUNK_SIZE) {
      if (performance.now() - sliceStart >= SENDER_SLICE_BUDGET_MS) {
        await yieldToEventLoop()
        sliceStart = performance.now()
      }
      aggregateRawSenders(
        rawRows,
        pos,
        Math.min(rawRows.length, pos + SENDER_CHUNK_SIZE),
        senders,
        senderIndexByAddr
      )
    }
    const tokensByLength = new Map<number, Map<string, number[]>>()
    for (let pos = 0; pos < senders.length; pos += SENDER_CHUNK_SIZE) {
      if (performance.now() - sliceStart >= SENDER_SLICE_BUDGET_MS) {
        await yieldToEventLoop()
        sliceStart = performance.now()
      }
      const end = Math.min(senders.length, pos + SENDER_CHUNK_SIZE)
      for (let i = pos; i < end; i++) {
        indexSenderTokens(tokensByLength, senders[i], i)
      }
    }
    const index: SenderIndex = {
      maxId,
      builtAt: Date.now(),
      senders,
      senderIndexByAddr,
      tokensByLength
    }
    senderIndexes.set(db, index)
    return index
  })()

  inflightBuilds.set(db, build)
  try {
    return await build
  } finally {
    if (inflightBuilds.get(db) === build) inflightBuilds.delete(db)
  }
}

function matchAgainstSenderIndex(
  index: SenderIndex,
  candidates: string[],
  maxResults: number
): FuzzySenderMatch[] {
  const { senders, tokensByLength } = index
  // Best distance per sender; each distinct token is compared once, and only
  // tokens whose length is within the edit budget
  const best = new Map<number, number>()
  for (const term of candidates) {
    const budget = allowedDistance(term.length)
    for (let length = term.length - budget; length <= term.length + budget; length++) {
      for (const [token, owners] of tokensByLength.get(length) ?? []) {
        const distance = boundedLevenshtein(term, token, budget)
        if (distance > budget) continue
        for (const owner of owners) {
          const previous = best.get(owner)
          if (previous === undefined || distance < previous) best.set(owner, distance)
        }
      }
    }
  }

  return [...best.entries()]
    .map(([i, distance]) => ({
      addr: senders[i].addr,
      distance,
      weight: senders[i].weight
    }))
    .sort(
      (a, b) =>
        a.distance - b.distance ||
        b.weight - a.weight ||
        (a.addr < b.addr ? -1 : a.addr > b.addr ? 1 : 0)
    )
    .slice(0, maxResults)
}

function senderCandidates(terms: string[]): string[] {
  return terms.map(normalizeToken).filter((term) => term.length >= 4 && !GENERIC_TOKENS.has(term))
}

/**
 * Match query terms against all known senders. Returns the best few sender
 * addresses, closest edit distance first, message count as tie-breaker.
 */
export function fuzzySenderMatches(
  db: Database.Database,
  terms: string[],
  maxResults = 3
): FuzzySenderMatch[] {
  const candidates = senderCandidates(terms)
  if (candidates.length === 0) return []
  return matchAgainstSenderIndex(senderIndex(db), candidates, maxResults)
}

function querySenderMessageIds(
  db: Database.Database,
  matched: FuzzySenderMatch[],
  limit: number,
  accountId?: number
): number[] {
  if (matched.length === 0) return []
  const placeholders = matched.map(() => '?').join(', ')
  return (
    db
      .prepare(
        `SELECT m.id FROM messages m
         JOIN folders f ON f.id = m.folder_id
         WHERE lower(m.from_addr) IN (${placeholders})
           AND m.draft = 0
           AND lower(replace(coalesce(f.special_use, ''), char(92), ''))
               NOT IN ('junk', 'spam', 'trash', 'drafts')
           AND lower(trim(f.path))
               NOT IN ('junk', 'spam', 'trash', 'drafts', 'entwürfe', 'papierkorb')
           AND (? IS NULL OR m.account_id = ?)
         ORDER BY coalesce(m.date, m.internal_date, 0) DESC
         LIMIT ?`
      )
      .all(...matched.map((m) => m.addr), accountId ?? null, accountId ?? null, limit) as Array<{
      id: number
    }>
  ).map((row) => row.id)
}

/** Newest messages of the matched senders — a ranked list for search fusion. */
export function fuzzySenderMessageIds(
  db: Database.Database,
  terms: string[],
  limit: number,
  accountId?: number
): number[] {
  return querySenderMessageIds(db, fuzzySenderMatches(db, terms), limit, accountId)
}

/**
 * Async variant for foreground search: warms the sender token index in
 * time-sliced JS chunks with zero open DB cursors across event-loop yields.
 */
export async function fuzzySenderMessageIdsAsync(
  db: Database.Database,
  terms: string[],
  limit: number,
  accountId?: number
): Promise<number[]> {
  const candidates = senderCandidates(terms)
  if (candidates.length === 0) return []
  const index = await senderIndexAsync(db)
  return querySenderMessageIds(db, matchAgainstSenderIndex(index, candidates, 3), limit, accountId)
}

/** Newest thread keys of the matched senders — for the owl retrieval basket. */
export function fuzzySenderThreadKeys(
  db: Database.Database,
  terms: string[],
  limit: number
): string[] {
  const matched = fuzzySenderMatches(db, terms)
  if (matched.length === 0) return []
  const placeholders = matched.map(() => '?').join(', ')
  return (
    db
      .prepare(
        `SELECT m.thread_key, max(coalesce(m.date, m.internal_date, 0)) AS newest
         FROM messages m
         JOIN folders f ON f.id = m.folder_id
         WHERE lower(m.from_addr) IN (${placeholders})
           AND m.draft = 0
           AND lower(replace(coalesce(f.special_use, ''), char(92), ''))
               NOT IN ('junk', 'spam', 'trash', 'drafts')
           AND lower(trim(f.path))
               NOT IN ('junk', 'spam', 'trash', 'drafts', 'entwürfe', 'papierkorb')
         GROUP BY m.thread_key
         ORDER BY newest DESC
         LIMIT ?`
      )
      .all(...matched.map((m) => m.addr), limit) as Array<{ thread_key: string }>
  ).map((row) => row.thread_key)
}
