import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { cpus, loadavg, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import type Database from 'better-sqlite3-multiple-ciphers'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { invokeContract } from '@shared/ipc-contract'
import {
  buildFtsMatch,
  evidenceExcerpt,
  queryTerms,
  searchRowsSql,
  searchSemantic,
  semanticIndexStatus
} from '@main/search/semantic'
import { fuzzySenderMatches, fuzzySenderMessageIds } from '@main/search/fuzzy-sender'
import { mboxCounts } from '@main/db/repos/threads'
import { CACHE_SIZE_KIB } from '@main/db/optimize'
import { analysePlan } from '@main/diagnostics/benchmark'
import { sqlFingerprint } from '@main/diagnostics/metrics'
import { createLargeMailbox, type LargeMailbox } from './large-mailbox-fixture'

// Profile of the UI/IPC search path (`search:semantic` → searchSemantic on the
// main thread → zod output validation) on the deterministic 50k encrypted
// SQLCipher mailbox fixture (`createLargeMailbox`). Runs only on request:
//
//   NOCTUA_PERF_SEARCH=1 NOCTUA_PERF_MESSAGES=50000 NOCTUA_PERF_LABEL=before \
//     ./node_modules/.bin/vitest run test/local/search-stall.profile.local.test.ts --reporter=verbose
//
// Measures end-to-end wall time, longest synchronous main-thread slice (via
// setImmediate heartbeat), slices >= 50 ms, queued mailbox interaction wait
// (`mboxCounts(db)`), per-phase SQL/JS timelines, isolated sub-phase timings,
// and full EXPLAIN QUERY PLAN for every captured statement.

const enabled = process.env.NOCTUA_PERF_SEARCH === '1'
const localDescribe = enabled ? describe : describe.skip
const TOTAL = Number(process.env.NOCTUA_PERF_MESSAGES ?? 50_000)
const RUNS = Number(process.env.NOCTUA_PERF_RUNS ?? 7)
const LABEL = process.env.NOCTUA_PERF_LABEL ?? 'run'

const UI_LIMIT = 8
const BENCH_LIMIT = 30
const BENCH_QUERY = 'rechnung meeting'

const round = (n: number): number => Math.round(n * 100) / 100

interface Stats {
  n: number
  minMs: number
  medianMs: number
  maxMs: number
  samples: number[]
}

function stats(values: number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b)
  return {
    n: sorted.length,
    minMs: round(sorted[0] ?? 0),
    medianMs: round(sorted[Math.floor(sorted.length / 2)] ?? 0),
    maxMs: round(sorted.at(-1) ?? 0),
    samples: values.map(round)
  }
}

function gitHead(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

// ---------------------------------------------------------------------------
// SQL tracing + EXPLAIN QUERY PLAN capture
// ---------------------------------------------------------------------------

interface SqlEvent {
  sql: string
  args: unknown[]
  start: number
  end: number
  rows: number
}

interface CapturedPlan {
  sql: string
  rawSql: string
  args: unknown[]
  usedBy: Set<string>
}

function traceDb(db: Database.Database): {
  events: SqlEvent[]
  captured: Map<string, CapturedPlan>
  setTag: (tag: string | null) => void
} {
  const events: SqlEvent[] = []
  const captured = new Map<string, CapturedPlan>()
  let activeTag: string | null = null
  const prepare = db.prepare.bind(db)

  const rowsOf = (method: string, result: unknown): number => {
    if (method === 'all') return Array.isArray(result) ? result.length : 0
    if (method === 'get') return result === undefined ? 0 : 1
    return (result as { changes?: number } | undefined)?.changes ?? 0
  }

  db.prepare = ((sql: string) => {
    const stmt = prepare(sql)
    for (const method of ['run', 'get', 'all'] as const) {
      const original = stmt[method] as (...args: unknown[]) => unknown
      Object.defineProperty(stmt, method, {
        configurable: true,
        writable: true,
        value: (...args: unknown[]): unknown => {
          const start = performance.now()
          const result = original.apply(stmt, args)
          const end = performance.now()
          if (activeTag) {
            events.push({ sql, args, start, end, rows: rowsOf(method, result) })
            if (/^\s*(?:WITH|SELECT|INSERT|UPDATE|DELETE)/i.test(sql)) {
              const fp = sqlFingerprint(sql)
              const existing = captured.get(fp)
              if (existing) existing.usedBy.add(activeTag)
              else captured.set(fp, { sql: fp, rawSql: sql, args, usedBy: new Set([activeTag]) })
            }
          }
          return result
        }
      })
    }
    const origIterate = stmt.iterate as (...args: unknown[]) => IterableIterator<unknown>
    Object.defineProperty(stmt, 'iterate', {
      configurable: true,
      writable: true,
      value: (...args: unknown[]): IterableIterator<unknown> => {
        const tag = activeTag
        if (tag && /^\s*(?:WITH|SELECT)/i.test(sql)) {
          const fp = sqlFingerprint(sql)
          const existing = captured.get(fp)
          if (existing) existing.usedBy.add(tag)
          else captured.set(fp, { sql: fp, rawSql: sql, args, usedBy: new Set([tag]) })
        }
        const start = performance.now()
        const inner = origIterate.apply(stmt, args)
        let rows = 0
        let finished = false
        const finish = (): void => {
          if (finished) return
          finished = true
          if (tag) events.push({ sql, args, start, end: performance.now(), rows })
        }
        const wrapped: IterableIterator<unknown> = {
          [Symbol.iterator]() {
            return wrapped
          },
          next() {
            const step = inner.next()
            if (step.done) finish()
            else rows += 1
            return step
          },
          return(value?: unknown) {
            finish()
            return inner.return ? inner.return(value) : { done: true, value }
          },
          throw(err?: unknown) {
            finish()
            if (inner.throw) return inner.throw(err)
            throw err
          }
        }
        return wrapped
      }
    })
    return stmt
  }) as typeof db.prepare

  return {
    events,
    captured,
    setTag: (tag) => {
      activeTag = tag
    }
  }
}

type Phase =
  | 'fts'
  | 'sender.maxId'
  | 'sender.groupBy'
  | 'sender.ids'
  | 'hydrate.meta'
  | 'hydrate.full'
  | 'status'
  | 'vectors'
  | 'other'

function phaseOf(sql: string): Phase {
  const s = sql.trim()
  if (/FROM messages_fts/i.test(s) && /MATCH/i.test(s)) return 'fts'
  if (/^SELECT max\(id\) FROM messages/i.test(s)) return 'sender.maxId'
  if (/^SELECT lower\(from_addr\)/i.test(s)) return 'sender.groupBy'
  if (/^SELECT m\.id FROM messages m\s+JOIN folders f/i.test(s)) return 'sender.ids'
  if (/message_bodies/i.test(s) && /FROM messages m/i.test(s)) return 'hydrate.full'
  if (/FROM messages m/i.test(s) && /m\.thread_key/i.test(s) && /m\.id IN/i.test(s)) {
    return 'hydrate.meta'
  }
  if (/^SELECT count\(\*\)/i.test(s) || /^SELECT\s+count\(\*\)/i.test(s) || /searchable/i.test(s)) {
    return 'status'
  }
  if (/message_vecs/i.test(s) && /distance/i.test(s)) return 'vectors'
  return 'other'
}

const JS_AFTER: Partial<Record<Phase, string>> = {
  fts: 'js.afterFts',
  'sender.groupBy': 'js.senderMatch',
  'sender.ids': 'js.rankFusion',
  'hydrate.meta': 'js.dedupeByThread',
  'hydrate.full': 'js.hitsAndExcerpts',
  status: 'js.finish'
}

interface Timeline {
  totalMs: number
  sqlMs: number
  jsMs: number
  sql: Array<{ phase: Phase; ms: number; rows: number }>
  js: Array<{ phase: string; ms: number }>
}

function buildTimeline(events: SqlEvent[], start: number, end: number): Timeline {
  const sqlList: Timeline['sql'] = []
  const jsList: Timeline['js'] = []
  let cursor = start
  let prevPhase: Phase | null = null
  let sqlMs = 0
  let jsMs = 0

  for (const ev of events) {
    if (ev.start > cursor) {
      const gap = ev.start - cursor
      jsMs += gap
      jsList.push({
        phase: (prevPhase && JS_AFTER[prevPhase]) ?? 'js.start',
        ms: round(gap)
      })
    }
    const phase = phaseOf(ev.sql)
    const dur = ev.end - ev.start
    sqlMs += dur
    sqlList.push({ phase, ms: round(dur), rows: ev.rows })
    prevPhase = phase
    cursor = Math.max(cursor, ev.end)
  }
  if (end > cursor) {
    const gap = end - cursor
    jsMs += gap
    jsList.push({
      phase: (prevPhase && JS_AFTER[prevPhase]) ?? 'js.finish',
      ms: round(gap)
    })
  }
  return {
    totalMs: round(end - start),
    sqlMs: round(sqlMs),
    jsMs: round(jsMs),
    sql: sqlList,
    js: jsList
  }
}

// ---------------------------------------------------------------------------
// Main-thread slice & mailbox interaction contention measurement
// ---------------------------------------------------------------------------

interface Slices {
  maxSliceMs: number
  over50: number
  blocksOver5ms: number[]
}

async function withHeartbeat<T>(
  run: () => Promise<T>,
  interaction?: () => unknown
): Promise<{
  result: T
  elapsedMs: number
  slices: Slices
  interactionWaitMs: number | null
  interactionDurationMs: number | null
}> {
  const gaps: number[] = []
  let interactionWaitMs: number | null = null
  let interactionDurationMs: number | null = null
  let running = true
  let last = performance.now()

  const beat = (): void => {
    if (!running) return
    const now = performance.now()
    gaps.push(now - last)
    last = performance.now()
    setImmediate(beat)
  }

  setImmediate(beat)
  await new Promise((resolve) => setImmediate(resolve))
  gaps.length = 0
  last = performance.now()

  // Queue a realistic mailbox interaction (as a renderer IPC call would) right
  // as the search starts. If the search never yields to the event loop, this
  // waits for the entire search duration; if the search yields between slices,
  // it runs after the first slice.
  const queuedAt = performance.now()
  const interactionDone = interaction
    ? new Promise<void>((resolve) => {
        setImmediate(() => {
          interactionWaitMs = performance.now() - queuedAt
          const t0 = performance.now()
          interaction()
          interactionDurationMs = performance.now() - t0
          // Exclude the interaction's own runtime from the next search slice gap.
          last = performance.now()
          resolve()
        })
      })
    : Promise.resolve()

  const start = performance.now()
  let result!: T
  try {
    result = await run()
  } finally {
    const end = performance.now()
    gaps.push(end - last)
    running = false
  }
  const elapsedMs = performance.now() - start
  await interactionDone
  const blocksOver5ms = gaps.filter((g) => g >= 5).map(round)
  return {
    result,
    elapsedMs,
    slices: {
      maxSliceMs: round(Math.max(0, ...gaps)),
      over50: gaps.filter((g) => g >= 50).length,
      blocksOver5ms
    },
    interactionWaitMs: interactionWaitMs === null ? null : round(interactionWaitMs),
    interactionDurationMs: interactionDurationMs === null ? null : round(interactionDurationMs)
  }
}

interface QueryReport {
  id: string
  query: string
  limit: number
  cacheMode: 'warm' | 'cold'
  terms: string[]
  ftsMatch: string
  hits: number
  mode: string
  wall: Stats
  longestSlice: Stats
  slicesOver50Total: number
  interactionWait: Stats
  statementsPerRun: number
  lastTimeline: Timeline
}

describe.skip('placeholder keeps describe imported when disabled', () => {
  it('noop', () => {
    expect(true).toBe(true)
  })
})

localDescribe(`Search stall profile (${TOTAL} messages, ${LABEL})`, () => {
  let mailbox: LargeMailbox | null = null

  afterEach(() => {
    vi.restoreAllMocks()
    mailbox?.close()
    mailbox = null
  })

  it(
    'profiles UI/IPC search path, isolates phases, and captures query plans',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'noctua-search-profile-'))
      mailbox = createLargeMailbox(dir, TOTAL)
      const db = mailbox.db
      const tracer = traceDb(db)

      const fileBytes = statSync(mailbox.path).size
      const pageCount = db.pragma('page_count', { simple: true }) as number
      const ftsBytes =
        (
          db.prepare(`SELECT sum(length(block)) AS bytes FROM messages_fts_data`).get() as {
            bytes: number | null
          }
        ).bytes ?? 0
      const ftsDocs = (
        db.prepare(`SELECT count(*) AS n FROM messages_fts_docsize`).get() as { n: number }
      ).n

      let syntheticNow = Date.now()
      vi.spyOn(Date, 'now').mockImplementation(() => syntheticNow)

      const runQueryCase = async (
        id: string,
        query: string,
        limit: number,
        cacheMode: 'warm' | 'cold',
        runs: number
      ): Promise<QueryReport> => {
        const wall: number[] = []
        const longest: number[] = []
        const waits: number[] = []
        let slicesOver50Total = 0
        let lastHits = 0
        let lastMode = ''
        let lastStatements = 0
        let lastTimeline: Timeline = { totalMs: 0, sqlMs: 0, jsMs: 0, sql: [], js: [] }

        for (let i = 0; i < runs + 1; i++) {
          if (cacheMode === 'cold') {
            // Advance monotonic clock past 60s TTL so indexStatus + senderIndex rebuild
            syntheticNow += 65_000
          }
          // Let any background/scheduled refresh settle before next run
          await new Promise((resolve) => setImmediate(resolve))

          const measured = await withHeartbeat(
            async () => {
              tracer.events.length = 0
              tracer.setTag(id)
              const t0 = performance.now()
              try {
                const res = await searchSemantic(
                  db,
                  { q: query, limit },
                  { embedQuery: async () => [] }
                )
                // Validate output with the real IPC contract schema
                invokeContract['search:semantic'].output.parse(res)
                return { res, t0, t1: performance.now() }
              } finally {
                tracer.setTag(null)
              }
            },
            () => mboxCounts(db)
          )

          if (i === 0) continue // discard 1 warmup run for OS/page-cache stability
          wall.push(measured.elapsedMs)
          longest.push(measured.slices.maxSliceMs)
          waits.push(measured.interactionWaitMs ?? 0)
          slicesOver50Total += measured.slices.over50
          lastHits = measured.result.res.hits.length
          lastMode = measured.result.res.mode
          lastStatements = tracer.events.length
          if (i === runs) {
            lastTimeline = buildTimeline([...tracer.events], measured.result.t0, measured.result.t1)
          }
        }

        return {
          id,
          query,
          limit,
          cacheMode,
          terms: queryTerms(query),
          ftsMatch: buildFtsMatch(query),
          hits: lastHits,
          mode: lastMode,
          wall: stats(wall),
          longestSlice: stats(longest),
          slicesOver50Total,
          interactionWait: stats(waits),
          statementsPerRun: lastStatements,
          lastTimeline
        }
      }

      // 1) End-to-end UI/IPC search cases
      const cases: Array<{ id: string; q: string; limit: number; cacheMode: 'warm' | 'cold' }> = [
        { id: 'common.bench.warm(30)', q: BENCH_QUERY, limit: BENCH_LIMIT, cacheMode: 'warm' },
        { id: 'common.bench.cold(30)', q: BENCH_QUERY, limit: BENCH_LIMIT, cacheMode: 'cold' },
        { id: 'common.ui.warm(8)', q: BENCH_QUERY, limit: UI_LIMIT, cacheMode: 'warm' },
        { id: 'common.ui.cold(8)', q: BENCH_QUERY, limit: UI_LIMIT, cacheMode: 'cold' },
        { id: 'single-common.ui.warm(8)', q: 'rechnung', limit: UI_LIMIT, cacheMode: 'warm' },
        { id: 'medium-df.ui.warm(8)', q: 'firma29', limit: UI_LIMIT, cacheMode: 'warm' },
        { id: 'low-df.ui.warm(8)', q: 'firma45', limit: UI_LIMIT, cacheMode: 'warm' },
        { id: 'rare-df.ui.warm(8)', q: 'sender123', limit: UI_LIMIT, cacheMode: 'warm' },
        {
          id: 'typo-sender.ui.warm(8)',
          q: 'mail von sendr123',
          limit: UI_LIMIT,
          cacheMode: 'warm'
        },
        {
          id: 'address.ui.warm(8)',
          q: 'sender123@firma45.example',
          limit: UI_LIMIT,
          cacheMode: 'warm'
        },
        { id: 'no-hit.ui.warm(8)', q: 'zebraquatsch', limit: UI_LIMIT, cacheMode: 'warm' },
        { id: 'short.ui.warm(8)', q: 're', limit: UI_LIMIT, cacheMode: 'warm' },
        { id: 'empty.ui.warm(8)', q: '   ', limit: UI_LIMIT, cacheMode: 'warm' }
      ]

      const queryReports: QueryReport[] = []
      for (const c of cases) {
        queryReports.push(await runQueryCase(c.id, c.q, c.limit, c.cacheMode, RUNS))
      }

      // 2) Isolated sub-phase probes on the same 50k DB
      const timeSync = (fn: () => unknown, n = 5): Stats => {
        fn() // warmup
        const vals: number[] = []
        for (let i = 0; i < n; i++) {
          const t0 = performance.now()
          fn()
          vals.push(performance.now() - t0)
        }
        return stats(vals)
      }

      const commonMatch = buildFtsMatch(BENCH_QUERY)
      const singleMatch = buildFtsMatch('rechnung')
      const mediumMatch = buildFtsMatch('firma29')
      const rareMatch = buildFtsMatch('sender123')

      const dfCounts = {
        commonOr: (
          db
            .prepare(`SELECT count(*) AS n FROM messages_fts WHERE messages_fts MATCH ?`)
            .get(commonMatch) as { n: number }
        ).n,
        singleCommon: (
          db
            .prepare(`SELECT count(*) AS n FROM messages_fts WHERE messages_fts MATCH ?`)
            .get(singleMatch) as { n: number }
        ).n,
        mediumDf: (
          db
            .prepare(`SELECT count(*) AS n FROM messages_fts WHERE messages_fts MATCH ?`)
            .get(mediumMatch) as { n: number }
        ).n,
        rareDf: (
          db
            .prepare(`SELECT count(*) AS n FROM messages_fts WHERE messages_fts MATCH ?`)
            .get(rareMatch) as { n: number }
        ).n
      }

      const ftsCommonIds240 = (
        db
          .prepare(
            `SELECT rowid AS id FROM messages_fts WHERE messages_fts MATCH ?
             ORDER BY bm25(messages_fts, 8.0, 4.0, 1.5, 1.0) LIMIT 240`
          )
          .all(commonMatch) as Array<{ id: number }>
      ).map((r) => r.id)
      const ftsCommonIds30 = ftsCommonIds240.slice(0, 30)
      const ftsCommonIds8 = ftsCommonIds240.slice(0, 8)
      const hydrated240 = db.prepare(searchRowsSql(ftsCommonIds240.length)).all(...ftsCommonIds240)
      const hydrated30 = hydrated240.slice(0, 30)
      const hydrated8 = hydrated240.slice(0, 8)
      const benchTerms = queryTerms(BENCH_QUERY)

      const isolated = {
        dfCounts,
        ftsMatchCountOnlyCommon: timeSync(() =>
          db
            .prepare(`SELECT count(*) FROM messages_fts WHERE messages_fts MATCH ?`)
            .get(commonMatch)
        ),
        ftsBm25NoJoinCommon240: timeSync(() =>
          db
            .prepare(
              `SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?
               ORDER BY bm25(messages_fts, 8.0, 4.0, 1.5, 1.0) LIMIT 240`
            )
            .all(commonMatch)
        ),
        ftsBm25NoJoinCommon64: timeSync(() =>
          db
            .prepare(
              `SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?
               ORDER BY bm25(messages_fts, 8.0, 4.0, 1.5, 1.0) LIMIT 64`
            )
            .all(commonMatch)
        ),
        ftsBm25NoJoinSingle64: timeSync(() =>
          db
            .prepare(
              `SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?
               ORDER BY bm25(messages_fts, 8.0, 4.0, 1.5, 1.0) LIMIT 64`
            )
            .all(singleMatch)
        ),
        ftsBm25NoJoinMedium64: timeSync(() =>
          db
            .prepare(
              `SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?
               ORDER BY bm25(messages_fts, 8.0, 4.0, 1.5, 1.0) LIMIT 64`
            )
            .all(mediumMatch)
        ),
        ftsBm25NoJoinRare64: timeSync(() =>
          db
            .prepare(
              `SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?
               ORDER BY bm25(messages_fts, 8.0, 4.0, 1.5, 1.0) LIMIT 64`
            )
            .all(rareMatch)
        ),
        ftsCurrentJoinCommon240: timeSync(() =>
          db
            .prepare(
              `SELECT m.id AS messageId
               FROM messages_fts
               JOIN messages m ON m.id = messages_fts.rowid
               JOIN folders f ON f.id = m.folder_id
               WHERE messages_fts MATCH ?
                 AND m.draft = 0
                 AND lower(replace(coalesce(f.special_use, ''), char(92), ''))
                     NOT IN ('junk', 'spam', 'trash', 'drafts')
                 AND lower(trim(f.path))
                     NOT IN ('junk', 'spam', 'trash', 'drafts', 'entwürfe', 'papierkorb')
               ORDER BY bm25(messages_fts, 8.0, 4.0, 1.5, 1.0),
                        coalesce(m.date, m.internal_date, 0) DESC
               LIMIT 240`
            )
            .all(commonMatch)
        ),
        ftsCurrentJoinCommon64: timeSync(() =>
          db
            .prepare(
              `SELECT m.id AS messageId
               FROM messages_fts
               JOIN messages m ON m.id = messages_fts.rowid
               JOIN folders f ON f.id = m.folder_id
               WHERE messages_fts MATCH ?
                 AND m.draft = 0
                 AND lower(replace(coalesce(f.special_use, ''), char(92), ''))
                     NOT IN ('junk', 'spam', 'trash', 'drafts')
                 AND lower(trim(f.path))
                     NOT IN ('junk', 'spam', 'trash', 'drafts', 'entwürfe', 'papierkorb')
               ORDER BY bm25(messages_fts, 8.0, 4.0, 1.5, 1.0),
                        coalesce(m.date, m.internal_date, 0) DESC
               LIMIT 64`
            )
            .all(commonMatch)
        ),
        fuzzySenderCold: timeSync(() => {
          syntheticNow += 65_000
          return fuzzySenderMessageIds(db, benchTerms, 24)
        }),
        fuzzySenderWarmNoHit: timeSync(() => fuzzySenderMatches(db, benchTerms)),
        fuzzySenderWarmTypoHit: timeSync(() => fuzzySenderMessageIds(db, ['sendr123'], 24)),
        semanticIndexStatusUncached: timeSync(() => semanticIndexStatus(db)),
        hydrateFull240: timeSync(() =>
          db.prepare(searchRowsSql(ftsCommonIds240.length)).all(...ftsCommonIds240)
        ),
        hydrateFull30: timeSync(() =>
          db.prepare(searchRowsSql(ftsCommonIds30.length)).all(...ftsCommonIds30)
        ),
        hydrateFull8: timeSync(() =>
          db.prepare(searchRowsSql(ftsCommonIds8.length)).all(...ftsCommonIds8)
        ),
        excerpt240: timeSync(() => {
          for (const row of hydrated240) evidenceExcerpt(row as never, benchTerms)
        }),
        excerpt30: timeSync(() => {
          for (const row of hydrated30) evidenceExcerpt(row as never, benchTerms)
        }),
        excerpt8: timeSync(() => {
          for (const row of hydrated8) evidenceExcerpt(row as never, benchTerms)
        })
      }

      // 3) EXPLAIN QUERY PLAN for every captured statement
      const plans: Array<{
        sql: string
        usedBy: string[]
        plan: string[]
        fullScans: string[]
        indexScans: string[]
        tempBtrees: number
      }> = []
      for (const entry of tracer.captured.values()) {
        try {
          const rows = db
            .prepare(`EXPLAIN QUERY PLAN ${entry.rawSql}`)
            .all(...entry.args) as Array<{
            detail: string
          }>
          const lines = rows.map((r) => r.detail)
          plans.push({
            sql: entry.sql,
            usedBy: [...entry.usedBy],
            plan: lines,
            ...analysePlan(lines)
          })
        } catch {
          // Virtual table plan unavailable without valid binding
        }
      }

      const payload = {
        at: new Date().toISOString(),
        label: LABEL,
        gitHead: gitHead(),
        node: process.version,
        cpu: cpus()[0]?.model,
        cores: cpus().length,
        loadavg: loadavg().map(round),
        messages: TOTAL,
        runs: RUNS,
        seedMs: mailbox.seedMs,
        optimizeMs: mailbox.optimizeMs,
        db: {
          fileBytes,
          pageCount,
          cacheSizeKib: CACHE_SIZE_KIB,
          ftsBytes,
          ftsDocs
        },
        queries: queryReports,
        isolated,
        plans
      }

      const out =
        process.env.NOCTUA_PERF_OUT ??
        join(process.cwd(), 'test', 'local', 'out', `search-stall-${TOTAL}-${LABEL}.json`)
      mkdirSync(dirname(out), { recursive: true })
      writeFileSync(out, JSON.stringify(payload, null, 2))

      console.log(
        [
          `\nSearch stall profile (${TOTAL} msgs, label=${LABEL}, seed=${mailbox.seedMs}ms, opt=${mailbox.optimizeMs}ms)`,
          `  ${'case'.padEnd(28)} ${'wallMed'.padStart(8)} ${'wallMax'.padStart(8)} ${'sliceMed'.padStart(9)} ${'sliceMax'.padStart(9)} ${'>50'.padStart(4)} ${'waitMed'.padStart(8)} ${'sql'.padStart(4)} ${'hits'.padStart(4)}`,
          ...queryReports.map(
            (r) =>
              `  ${r.id.padEnd(28)} ${String(r.wall.medianMs).padStart(8)} ${String(r.wall.maxMs).padStart(8)} ${String(r.longestSlice.medianMs).padStart(9)} ${String(r.longestSlice.maxMs).padStart(9)} ${String(r.slicesOver50Total).padStart(4)} ${String(r.interactionWait.medianMs).padStart(8)} ${String(r.statementsPerRun).padStart(4)} ${String(r.hits).padStart(4)}`
          ),
          `\nIsolated medians (ms):`,
          ...Object.entries(isolated)
            .filter(([k]) => k !== 'dfCounts')
            .map(
              ([k, v]) =>
                `  ${k.padEnd(32)} ${String((v as Stats).medianMs).padStart(8)} ms (max ${(v as Stats).maxMs})`
            ),
          `  DF counts: ${JSON.stringify(dfCounts)}`,
          `  Plans captured: ${plans.length}`,
          `  -> ${out}`
        ].join('\n')
      )

      expect(queryReports.length).toBe(cases.length)
    },
    30 * 60_000
  )
})
