import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { describe, expect, it } from 'vitest'
import { applyFlagUpdates } from '@main/mail/ingest'
import { listFolders, listThreads, mboxCounts } from '@main/db/repos/threads'
import { metrics } from '@main/diagnostics/metrics'
import { instrumentDb } from '@main/diagnostics/db-profiler'
import { runBenchmark } from '@main/diagnostics/benchmark'
import { collectDatasetStats } from '@main/diagnostics/dataset'
import { seedLargeMailbox } from './large-mailbox-fixture'

// Benchmark with a synthetic large mailbox — reproduces „gets slow with large
// mailboxes" without a real account. Runs only on request:
//
//   NOCTUA_PERF_BENCH=1 NOCTUA_PERF_MESSAGES=50000 pnpm test:perf
//
// As in the app, the DB is SQLCipher-encrypted, WAL, on disk. Result
// (JSON) in NOCTUA_PERF_OUT or test/local/out/large-mailbox-<n>.json.
// The mailbox itself comes from test/local/large-mailbox-fixture.ts (shared
// with the search profile, so both measure the same data).

const enabled = process.env.NOCTUA_PERF_BENCH === '1'
const localDescribe = enabled ? describe : describe.skip
const TOTAL = Number(process.env.NOCTUA_PERF_MESSAGES ?? 20_000)

function timeIt(fn: () => unknown, runs = 3): { medianMs: number; maxMs: number } {
  const times: number[] = []
  for (let i = 0; i < runs; i++) {
    const t = performance.now()
    fn()
    times.push(performance.now() - t)
  }
  times.sort((a, b) => a - b)
  const round = (n: number): number => Math.round(n * 10) / 10
  return { medianMs: round(times[Math.floor(times.length / 2)]), maxMs: round(times.at(-1)!) }
}

localDescribe('Großpostfach-Benchmark (synthetisch, lokal)', () => {
  it(
    `misst Kernoperationen bei ${TOTAL} Nachrichten`,
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'noctua-perf-'))
      const db = openEncrypted(join(dir, 'bench.sqlite'), randomBytes(32).toString('hex'))
      try {
        loadVecExtension(db)
        db.pragma('journal_mode = WAL')
        db.pragma('synchronous = NORMAL')
        db.pragma('foreign_keys = ON')
        configureCache(db)
        runMigrations(db)
        __setTestDb(db)

        const seedStart = performance.now()
        seedLargeMailbox(db, TOTAL)
        const seedMs = Math.round(performance.now() - seedStart)
        // Like the app a minute after startup: planner statistics in place.
        // Checkpoint the seed's WAL first so only the analysis is timed.
        db.pragma('wal_checkpoint(TRUNCATE)')
        const optimizeStart = performance.now()
        optimizeDb(db, true)
        const optimizeMs = Math.round(performance.now() - optimizeStart)
        metrics.reset()
        metrics.enabled = true
        instrumentDb(db)

        const benchmark = await runBenchmark(db, { runs: 3 })

        // Sync window: 500 flag updates like incrementalSync, without a transaction
        const inboxId = (
          db.prepare(`SELECT id FROM folders WHERE special_use = '\\Inbox'`).get() as { id: number }
        ).id
        const uids = (
          db
            .prepare('SELECT uid FROM messages WHERE folder_id = ? ORDER BY uid DESC LIMIT 500')
            .all(inboxId) as Array<{ uid: number }>
        ).map((u) => u.uid)
        const flagPass = timeIt(() => {
          applyFlagUpdates(
            db,
            inboxId,
            uids.map((uid) => ({ uid, flags: new Set(['\\Seen']) }))
          )
        })
        // What a single messages:changed triggers in the renderer
        const refreshFanout = timeIt(() => {
          listThreads(db, 300, undefined, 'inbox')
          mboxCounts(db)
          listFolders(db)
        })

        const result = {
          messages: TOTAL,
          seedMs,
          optimizeMs,
          cases: benchmark.cases,
          extra: {
            'sync.flagPass(500 uids)': flagPass,
            'renderer.refreshFanout(list+counts+folders)': refreshFanout
          },
          fullScanQueries: benchmark.plans
            .filter((p) => p.fullScans.length > 0 || p.indexScans.length > 0)
            .map((p) => ({
              sql: p.sql.slice(0, 160),
              fullScans: p.fullScans,
              indexScans: p.indexScans,
              usedBy: p.usedBy
            })),
          dataset: collectDatasetStats(db, join(dir, 'bench.sqlite')).totals
        }
        const out =
          process.env.NOCTUA_PERF_OUT ??
          join(process.cwd(), 'test', 'local', 'out', `large-mailbox-${TOTAL}.json`)
        mkdirSync(dirname(out), { recursive: true })
        writeFileSync(out, JSON.stringify(result, null, 2))
        console.log(
          [
            `\nGroßpostfach-Benchmark: ${TOTAL} Nachrichten (Seed ${seedMs} ms, optimize ${optimizeMs} ms)`,
            ...benchmark.cases.map(
              (c) =>
                `  ${c.name.padEnd(40)} ${String(c.medianMs).padStart(9)} ms  ${String(c.statements).padStart(6)} SQL`
            ),
            ...Object.entries(result.extra).map(
              ([k, v]) => `  ${k.padEnd(40)} ${String(v.medianMs).padStart(9)} ms`
            ),
            `  Abfragen mit Tabellen-/Index-Vollscan: ${result.fullScanQueries.length} von ${benchmark.plans.length}`,
            `  → ${out}`
          ].join('\n')
        )
        expect(benchmark.cases.every((c) => c.error === null)).toBe(true)
      } finally {
        __setTestDb(null)
        db.close()
        rmSync(dir, { recursive: true, force: true })
      }
    },
    30 * 60_000
  )
})
