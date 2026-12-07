import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, loadavg, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import Database from 'better-sqlite3-multiple-ciphers'
import * as sqliteVec from 'sqlite-vec'
import { describe, expect, it } from 'vitest'
import { migrations } from '@main/db/migrations'
import { runMigrations } from '@main/db/migrate'
import { applyKey, loadVecExtension, openEncrypted } from '@main/db/encryption'
import { CACHE_SIZE_KIB, configureCache, optimizeDb } from '@main/db/optimize'
import { applyFlagUpdates, storeBody, upsertEnvelope } from '@main/mail/ingest'
import {
  LIST_FOLDERS_SQL,
  MBOX_COUNT_SQL,
  THREAD_TOP_KEYS_BY_FOLDER_SQL,
  listFolders,
  listThreads,
  mboxCounts,
  selectTopThreadKeys,
  threadAggregateInFoldersSql
} from '@main/db/repos/threads'
import { instrumentDb, withSqlCapture } from '@main/diagnostics/db-profiler'
import { analysePlan } from '@main/diagnostics/benchmark'
import { metrics, sqlFingerprint } from '@main/diagnostics/metrics'
import { collectDatasetStats } from '@main/diagnostics/dataset'
import { makeEnvelope } from '../helpers/db'

// Targeted thread-list benchmark probe (independent of large-mailbox.bench.local.test.ts
// and large-mailbox-fixture.ts so it does not collide with the search worker).
// Uses the exact same deterministic synthetic mailbox generator (rng(42), WORDS,
// folder ratios, thread shape, body shape, annotations) so 50k and 100k fixtures
// match the baseline byte-for-byte in structure.
//
// Usage:
//   NOCTUA_THREAD_LIST_BENCH=1 NOCTUA_PERF_MESSAGES=50000 \
//     ./node_modules/.bin/vitest run test/local/thread-list.bench.local.test.ts --reporter=verbose

const enabled = process.env.NOCTUA_THREAD_LIST_BENCH === '1'
const localDescribe = enabled ? describe : describe.skip
const TOTAL = Number(process.env.NOCTUA_PERF_MESSAGES ?? 50_000)
const WARMUP_RUNS = Number(process.env.NOCTUA_PERF_WARMUP ?? 3)
const TIMED_RUNS = Number(process.env.NOCTUA_PERF_RUNS ?? 15)
const COLD_RUNS = Number(process.env.NOCTUA_PERF_COLD_RUNS ?? 3)
const MEASURE_FRESH_V41_SEED = process.env.NOCTUA_PERF_MEASURE_V41_SEED === '1'

function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const WORDS =
  'rechnung angebot termin projekt meeting bericht update frage antwort danke bitte woche montag freitag kunde team release budget planung vertrag lieferung'.split(
    ' '
  )

function sentence(r: () => number, n: number): string {
  return Array.from({ length: n }, () => WORDS[Math.floor(r() * WORDS.length)]).join(' ')
}

/** Exact deterministic synthetic mailbox matching the 50k/100k baseline fixture. */
function seedSyntheticMailbox(db: Database.Database, total: number): void {
  const r = rng(42)
  const now = Date.now()
  db.prepare(
    `INSERT INTO accounts (email, provider, credential_type, imap_host, imap_port, smtp_host,
       smtp_port, color, created_at, account_name)
     VALUES ('owner@example.org', 'imap', 'password', 'imap.test', 993, 'smtp.test', 465, '#000', ?, 'Bench')`
  ).run(now - 400 * 86_400_000)
  const acc = (db.prepare('SELECT id FROM accounts').get() as { id: number }).id
  const folder = (path: string, special: string | null): number =>
    Number(
      db
        .prepare(`INSERT INTO folders (account_id, path, special_use) VALUES (?, ?, ?)`)
        .run(acc, path, special).lastInsertRowid
    )
  const inbox = folder('INBOX', '\\Inbox')
  const sent = folder('Sent', '\\Sent')
  const archive = folder('Archive', '\\Archive')
  const junk = folder('Junk', '\\Junk')
  const annotate = db.prepare(
    `INSERT OR IGNORE INTO ai_annotations (message_id, category, priority, summary, action_items_json,
       needs_reply, confidence, model, prompt_version, created_at)
     VALUES (?, 'work', 3, 'Kurzfassung', '[]', 0, 0.8, 'bench', 6, ?)`
  )
  const threadRoots: string[] = []
  const tx = db.transaction((from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const roll = r()
      const folderId = roll < 0.7 ? inbox : roll < 0.85 ? sent : roll < 0.98 ? archive : junk
      const reply = threadRoots.length > 0 && r() < 0.6
      const parent = reply
        ? threadRoots[Math.floor(r() * Math.min(threadRoots.length, 4000))]
        : null
      const msgId = `<bench-${i}@example.org>`
      const sender = `sender${Math.floor(r() * 2000)}@firma${Math.floor(r() * 300)}.example`
      const date = now - Math.floor(r() * 365 * 86_400_000)
      const res = upsertEnvelope(
        db,
        acc,
        folderId,
        makeEnvelope({
          uid: i + 1,
          messageId: msgId,
          inReplyTo: parent,
          references: parent ? [parent] : [],
          subject: `${reply ? 'Re: ' : ''}${sentence(r, 4)}`,
          fromAddr: folderId === sent ? 'owner@example.org' : sender,
          fromName: 'Absender Name',
          to: [{ name: null, address: folderId === sent ? sender : 'owner@example.org' }],
          date
        })
      )
      if (!res) continue
      if (!reply) threadRoots.unshift(msgId)
      const text = Array.from({ length: 6 }, () => sentence(r, 14)).join('. ')
      storeBody(db, res.messageId, {
        messageId: msgId,
        inReplyTo: parent,
        references: [],
        subject: null,
        from: null,
        to: [],
        cc: [],
        replyTo: [],
        date,
        text: r() < 0.5 ? text : null,
        html: `<html><body><table><tr><td><p>${text}</p><p>${text}</p><a href="https://x.example/a">Link</a></td></tr></table></body></html>`,
        snippet: text.slice(0, 120),
        attachments: []
      })
      if (folderId === inbox && r() < 0.6) annotate.run(res.messageId, now)
    }
  })
  for (let i = 0; i < total; i += 2000) tx(i, Math.min(total, i + 2000))
}

const HISTORICAL_AGG_SQL = `SELECT m.thread_key, m.account_id,
       max(coalesce(m.date, m.internal_date, 0)) AS max_date,
       count(*) AS cnt,
       sum(CASE WHEN m.seen = 0 THEN 1 ELSE 0 END) AS unread_cnt,
       max(m.flagged) AS flagged,
       max(m.has_attachments) AS has_att
  FROM messages m
  JOIN folders f ON m.folder_id = f.id
  WHERE f.special_use = ?
  GROUP BY +m.thread_key
  ORDER BY max_date DESC
  LIMIT ?`

const HISTORICAL_PARITY_SQL = `SELECT m.thread_key, m.account_id,
       max(coalesce(m.date, m.internal_date, 0)) AS max_date,
       count(*) AS cnt,
       sum(CASE WHEN m.seen = 0 THEN 1 ELSE 0 END) AS unread_cnt,
       max(m.flagged) AS flagged,
       max(m.has_attachments) AS has_att
  FROM messages m
  JOIN folders f ON m.folder_id = f.id
  WHERE f.special_use = ?
  GROUP BY +m.thread_key
  ORDER BY max_date DESC, m.thread_key DESC
  LIMIT ?`

interface AggRow {
  thread_key: string
  account_id: number
  max_date: number
  cnt: number
  unread_cnt: number
  flagged: number
  has_att: number
}

interface TimingStats {
  warmupRuns: number
  runs: number
  samplesMs: number[]
  minMs: number
  medianMs: number
  p95Ms: number
  maxMs: number
  userCpuMs: number
  sysCpuMs: number
}

const round2 = (n: number): number => Math.round(n * 100) / 100

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return sorted[Math.max(0, idx)]
}

function measureWarm(fn: () => unknown, warmup = WARMUP_RUNS, runs = TIMED_RUNS): TimingStats {
  for (let i = 0; i < warmup; i++) fn()
  const samples: number[] = []
  const cpuBefore = process.cpuUsage()
  for (let i = 0; i < runs; i++) {
    const t = performance.now()
    fn()
    samples.push(round2(performance.now() - t))
  }
  const cpu = process.cpuUsage(cpuBefore)
  const sorted = [...samples].sort((a, b) => a - b)
  return {
    warmupRuns: warmup,
    runs,
    samplesMs: samples,
    minMs: sorted[0] ?? 0,
    medianMs: sorted[Math.floor(sorted.length / 2)] ?? 0,
    p95Ms: percentile(sorted, 95),
    maxMs: sorted.at(-1) ?? 0,
    userCpuMs: round2(cpu.user / 1000),
    sysCpuMs: round2(cpu.system / 1000)
  }
}

function openEncryptedBenchConn(dbPath: string, key: string): Database.Database {
  const conn = openEncrypted(dbPath, key)
  loadVecExtension(conn)
  conn.pragma('journal_mode = WAL')
  conn.pragma('synchronous = NORMAL')
  conn.pragma('foreign_keys = ON')
  configureCache(conn)
  return conn
}

function measureCold(
  dbPath: string,
  key: string,
  fn: (conn: Database.Database) => unknown,
  runs = COLD_RUNS
): { runs: number; samplesMs: number[]; minMs: number; medianMs: number; maxMs: number } {
  const samples: number[] = []
  for (let i = 0; i < runs; i++) {
    const conn = openEncryptedBenchConn(dbPath, key)
    try {
      const t = performance.now()
      fn(conn)
      samples.push(round2(performance.now() - t))
    } finally {
      conn.close()
    }
  }
  const sorted = [...samples].sort((a, b) => a - b)
  return {
    runs,
    samplesMs: samples,
    minMs: sorted[0] ?? 0,
    medianMs: sorted[Math.floor(sorted.length / 2)] ?? 0,
    maxMs: sorted.at(-1) ?? 0
  }
}

function capturePlans(
  db: Database.Database,
  label: string,
  run: () => void
): Array<{
  sql: string
  plan: string[]
  fullScans: string[]
  indexScans: string[]
  tempBtrees: number
}> {
  const captured = new Map<string, { sql: string; args: unknown[] }>()
  withSqlCapture((sql, args) => {
    const fp = sqlFingerprint(sql)
    if (!captured.has(fp)) captured.set(fp, { sql, args })
  }, run)
  const plans: Array<{
    sql: string
    plan: string[]
    fullScans: string[]
    indexScans: string[]
    tempBtrees: number
  }> = []
  for (const [fp, entry] of captured) {
    if (!/^\s*(?:WITH|SELECT|INSERT|UPDATE|DELETE)/i.test(entry.sql)) continue
    const rows = db.prepare(`EXPLAIN QUERY PLAN ${entry.sql}`).all(...entry.args) as Array<{
      detail: string
    }>
    const lines = rows.map((r) => r.detail)
    plans.push({ sql: fp, plan: lines, ...analysePlan(lines) })
  }
  if (plans.length === 0) throw new Error(`No plans captured for ${label}`)
  return plans
}

function verifyParity(
  db: Database.Database
): Record<string, { rows: number; exactMatch: boolean }> {
  const results: Record<string, { rows: number; exactMatch: boolean }> = {}
  const mboxSpecial: Record<'inbox' | 'sent' | 'spam', string> = {
    inbox: '\\Inbox',
    sent: '\\Sent',
    spam: '\\Junk'
  }
  for (const mbox of ['inbox', 'sent', 'spam'] as const) {
    const actual = listThreads(db, 300, undefined, mbox).map((t) => ({
      thread_key: t.threadKey,
      account_id: t.accountId,
      max_date: t.date,
      cnt: t.messageCount,
      unread: t.unread,
      flagged: t.flagged,
      has_att: t.hasAttachments
    }))
    const hist = (db.prepare(HISTORICAL_PARITY_SQL).all(mboxSpecial[mbox], 300) as AggRow[]).map(
      (r) => ({
        thread_key: r.thread_key,
        account_id: r.account_id,
        max_date: r.max_date,
        cnt: r.cnt,
        unread: r.unread_cnt > 0,
        flagged: r.flagged === 1,
        has_att: r.has_att === 1
      })
    )
    const exactMatch = JSON.stringify(actual) === JSON.stringify(hist)
    results[mbox] = { rows: actual.length, exactMatch }
    expect(actual, `parity mismatch for ${mbox}`).toEqual(hist)
  }
  return results
}

function collectDbStatSizes(db: Database.Database): Record<string, number> | null {
  try {
    const rows = db
      .prepare(
        `SELECT name, round(sum(pgsize) / 1048576.0, 2) AS mib
         FROM dbstat
         WHERE name IN (
           'messages', 'message_bodies', 'ai_annotations',
           'idx_msg_folder_effdate_thread', 'idx_msg_folder_thread',
           'idx_msg_folder_date', 'idx_msg_thread', 'idx_msg_inbox'
         )
         GROUP BY name
         ORDER BY mib DESC`
      )
      .all() as Array<{ name: string; mib: number }>
    return Object.fromEntries(rows.map((r) => [r.name, r.mib]))
  } catch {
    return null
  }
}

function measurePhase(
  db: Database.Database,
  dbPath: string,
  key: string,
  inboxId: number,
  sentId: number,
  spamId: number
): Record<string, unknown> {
  const loadBefore = loadavg().map(round2)
  const parity = verifyParity(db)

  const topKeysStats = {
    inbox: {
      folderMsgs: (
        db.prepare('SELECT count(*) n FROM messages WHERE folder_id = ?').get(inboxId) as {
          n: number
        }
      ).n,
      ...(() => {
        const r = selectTopThreadKeys(db, [inboxId], 300)
        return { picked: r.keys.length, scanned: r.scanned }
      })()
    },
    sent: {
      folderMsgs: (
        db.prepare('SELECT count(*) n FROM messages WHERE folder_id = ?').get(sentId) as {
          n: number
        }
      ).n,
      ...(() => {
        const r = selectTopThreadKeys(db, [sentId], 300)
        return { picked: r.keys.length, scanned: r.scanned }
      })()
    },
    spam: {
      folderMsgs: (
        db.prepare('SELECT count(*) n FROM messages WHERE folder_id = ?').get(spamId) as {
          n: number
        }
      ).n,
      ...(() => {
        const r = selectTopThreadKeys(db, [spamId], 300)
        return { picked: r.keys.length, scanned: r.scanned }
      })()
    }
  }

  // Full EXPLAIN QUERY PLAN capture
  const plans = {
    inboxList: capturePlans(db, 'inboxList', () => listThreads(db, 300, undefined, 'inbox')),
    mboxCounts: capturePlans(db, 'mboxCounts', () => mboxCounts(db)),
    foldersList: capturePlans(db, 'foldersList', () => listFolders(db)),
    historicalInboxAgg: (
      db.prepare(`EXPLAIN QUERY PLAN ${HISTORICAL_AGG_SQL}`).all('\\Inbox', 300) as Array<{
        detail: string
      }>
    ).map((r) => r.detail),
    step1Direct: (
      db.prepare(`EXPLAIN QUERY PLAN ${THREAD_TOP_KEYS_BY_FOLDER_SQL}`).all(inboxId) as Array<{
        detail: string
      }>
    ).map((r) => r.detail),
    step2Direct: (
      db
        .prepare(`EXPLAIN QUERY PLAN ${threadAggregateInFoldersSql(1, false)}`)
        .all(JSON.stringify(selectTopThreadKeys(db, [inboxId], 300).keys), inboxId) as Array<{
        detail: string
      }>
    ).map((r) => r.detail),
    mboxCountDirect: (
      db.prepare(`EXPLAIN QUERY PLAN ${MBOX_COUNT_SQL}`).all('\\Inbox', null, null) as Array<{
        detail: string
      }>
    ).map((r) => r.detail),
    listFoldersDirect: (
      db.prepare(`EXPLAIN QUERY PLAN ${LIST_FOLDERS_SQL}`).all() as Array<{ detail: string }>
    ).map((r) => r.detail)
  }

  // Cold samples (fresh encrypted connection per sample -> completely cold SQLite page cache)
  const cold = {
    'threads.list.inbox(300)': measureCold(dbPath, key, (c) =>
      listThreads(c, 300, undefined, 'inbox')
    ),
    'threads.list.sent(300)': measureCold(dbPath, key, (c) =>
      listThreads(c, 300, undefined, 'sent')
    ),
    'threads.list.spam(300)': measureCold(dbPath, key, (c) =>
      listThreads(c, 300, undefined, 'spam')
    ),
    'renderer.refreshFanout(list+counts+folders)': measureCold(dbPath, key, (c) => {
      listThreads(c, 300, undefined, 'inbox')
      mboxCounts(c)
      listFolders(c)
    }),
    'historical.agg.inbox(300)': measureCold(dbPath, key, (c) =>
      c.prepare(HISTORICAL_AGG_SQL).all('\\Inbox', 300)
    )
  }

  // Warm/steady samples (TIMED_RUNS after WARMUP_RUNS discarded)
  const uids500 = (
    db
      .prepare('SELECT uid FROM messages WHERE folder_id = ? ORDER BY uid DESC LIMIT 500')
      .all(inboxId) as Array<{ uid: number }>
  ).map((u) => u.uid)
  const bodySample = db
    .prepare(
      'SELECT id, message_id, date FROM messages WHERE folder_id = ? ORDER BY uid DESC LIMIT 200'
    )
    .all(inboxId) as Array<{ id: number; message_id: string; date: number | null }>

  const warm = {
    'threads.list.inbox(300)': measureWarm(() => listThreads(db, 300, undefined, 'inbox')),
    'threads.list.sent(300)': measureWarm(() => listThreads(db, 300, undefined, 'sent')),
    'threads.list.spam(300)': measureWarm(() => listThreads(db, 300, undefined, 'spam')),
    'threads.mboxCounts': measureWarm(() => mboxCounts(db)),
    'folders.list': measureWarm(() => listFolders(db)),
    'renderer.refreshFanout(list+counts+folders)': measureWarm(() => {
      listThreads(db, 300, undefined, 'inbox')
      mboxCounts(db)
      listFolders(db)
    }),
    'new.topKeys+agg.inbox(300)': measureWarm(() => {
      const top = selectTopThreadKeys(db, [inboxId], 300)
      db.prepare(threadAggregateInFoldersSql(1, false)).all(JSON.stringify(top.keys), inboxId)
    }),
    'historical.agg.inbox(300)': measureWarm(() =>
      db.prepare(HISTORICAL_AGG_SQL).all('\\Inbox', 300)
    ),
    'historical.agg.sent(300)': measureWarm(() =>
      db.prepare(HISTORICAL_AGG_SQL).all('\\Sent', 300)
    ),
    'sync.flagPass(500 uids)': measureWarm(() => {
      applyFlagUpdates(
        db,
        inboxId,
        uids500.map((uid) => ({ uid, flags: new Set(['\\Seen']) }))
      )
    }),
    'ingest.storeBody(200 msgs)': measureWarm(
      () => {
        db.exec('SAVEPOINT body_bench')
        try {
          for (const row of bodySample) {
            storeBody(db, row.id, {
              messageId: row.message_id,
              inReplyTo: null,
              references: [],
              subject: null,
              from: null,
              to: [],
              cc: [],
              replyTo: [],
              date: row.date,
              text: 'Updated plain text body for benchmark verification.',
              html: '<p>Updated plain text body for benchmark verification.</p>',
              snippet: 'Updated plain text body',
              attachments: []
            })
          }
        } finally {
          db.exec('ROLLBACK TO body_bench; RELEASE body_bench')
        }
      },
      1,
      5
    )
  }

  const stat1 =
    db.prepare(`SELECT count(*) n FROM sqlite_master WHERE name = 'sqlite_stat1'`).pluck().get() ===
    1
      ? (db
          .prepare(`SELECT tbl, idx, stat FROM sqlite_stat1 WHERE tbl = 'messages' ORDER BY idx`)
          .all() as Array<{ tbl: string; idx: string; stat: string }>)
      : []

  const loadAfter = loadavg().map(round2)
  return {
    loadAvgBefore: loadBefore,
    loadAvgAfter: loadAfter,
    exploratoryLoadContaminated: loadBefore[0] >= 1.5 || loadAfter[0] >= 1.5,
    parity,
    topKeysStats,
    sqliteStat1Messages: stat1,
    plans,
    cold,
    warm
  }
}

localDescribe('Targeted thread-list large-mailbox probe (50k/100k)', () => {
  it(
    `benchmarks thread-list pre/post ANALYZE, cold/warm, parity, and v40->v41 migration at ${TOTAL} messages`,
    () => {
      const dir = mkdtempSync(join(tmpdir(), `noctua-tl-bench-${TOTAL}-`))
      const dbPath = join(dir, 'bench-v40-to-v41.sqlite')
      const key = randomBytes(32).toString('hex')
      let db: Database.Database | null = null
      try {
        // 1. Seed authentic encrypted v40 DB (migrations 1..40 only) to capture baseline seedMs_v40
        db = new Database(dbPath)
        applyKey(db, key)
        sqliteVec.load(db)
        db.pragma('journal_mode = WAL')
        db.pragma('synchronous = NORMAL')
        db.pragma('foreign_keys = ON')
        configureCache(db)
        for (const m of migrations.filter((x) => x.version <= 40)) {
          db.transaction(() => {
            db!.exec(m.sql)
            db!.pragma(`user_version = ${m.version}`)
          })()
        }
        const seedV40Start = performance.now()
        seedSyntheticMailbox(db, TOTAL)
        const seedMsV40 = Math.round(performance.now() - seedV40Start)
        db.pragma('wal_checkpoint(TRUNCATE)')
        db.close()
        db = null

        // 2. Reopen via encrypted opener and time authentic v40 -> v41 migration (including .bak-v40 VACUUM INTO)
        db = openEncryptedBenchConn(dbPath, key)
        const migrateStart = performance.now()
        const migrated = runMigrations(db)
        const migrateTotalMs = Math.round(performance.now() - migrateStart)
        expect(migrated).toEqual({ from: 40, to: 41 })
        expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
        expect(db.pragma('foreign_key_check')).toEqual([])

        // Also time just CREATE INDEX build on the 50k/100k table by dropping & recreating in a timed step
        db.exec('DROP INDEX idx_msg_folder_effdate_thread')
        const idxStart = performance.now()
        db.exec(
          `CREATE INDEX idx_msg_folder_effdate_thread
             ON messages(folder_id, coalesce(date, internal_date, 0) DESC, thread_key DESC)`
        )
        const indexBuildOnlyMs = Math.round(performance.now() - idxStart)
        db.pragma('wal_checkpoint(TRUNCATE)')

        // Instrument DB so capturePlans captures Step 1 iterate() and all queries
        metrics.reset()
        metrics.enabled = true
        instrumentDb(db)

        const inboxId = (
          db.prepare(`SELECT id FROM folders WHERE special_use = '\\Inbox'`).get() as { id: number }
        ).id
        const sentId = (
          db.prepare(`SELECT id FROM folders WHERE special_use = '\\Sent'`).get() as { id: number }
        ).id
        const spamId = (
          db.prepare(`SELECT id FROM folders WHERE special_use = '\\Junk'`).get() as { id: number }
        ).id

        // 3. Pre-ANALYZE measurements
        const preAnalyze = measurePhase(db, dbPath, key, inboxId, sentId, spamId)

        // 4. Run optimizeDb(db, true) (ANALYZE) and measure post-ANALYZE
        const optStart = performance.now()
        optimizeDb(db, true)
        const optimizeMs = Math.round(performance.now() - optStart)
        db.pragma('wal_checkpoint(TRUNCATE)')

        const postAnalyze = measurePhase(db, dbPath, key, inboxId, sentId, spamId)
        const dbstatMib = collectDbStatSizes(db)
        const dataset = collectDatasetStats(db, dbPath).totals

        // 5. Optional fresh v41 seed to directly measure ingest overhead with migration 041 active
        let seedMsV41: number | null = null
        let ingestOverheadPct: number | null = null
        if (MEASURE_FRESH_V41_SEED) {
          const v41Path = join(dir, 'bench-v41-fresh.sqlite')
          const v41Db = openEncryptedBenchConn(v41Path, key)
          try {
            runMigrations(v41Db)
            const s = performance.now()
            seedSyntheticMailbox(v41Db, TOTAL)
            seedMsV41 = Math.round(performance.now() - s)
            ingestOverheadPct = round2(((seedMsV41 - seedMsV40) / seedMsV40) * 100)
          } finally {
            v41Db.close()
          }
        }

        const sqliteVersion = (db.prepare('SELECT sqlite_version() AS v').get() as { v: string }).v

        const result = {
          messages: TOTAL,
          timestamp: new Date().toISOString(),
          env: {
            node: process.version,
            sqlite: sqliteVersion,
            cpuCount: cpus().length,
            cacheSizeKib: CACHE_SIZE_KIB,
            warmupRuns: WARMUP_RUNS,
            timedRuns: TIMED_RUNS,
            coldRuns: COLD_RUNS
          },
          migrationAndIngest: {
            seedMsV40,
            seedMsV41,
            ingestOverheadPct,
            migrateV40ToV41TotalMs: migrateTotalMs,
            indexBuildOnlyMs,
            backupOverheadEstMs: Math.max(0, migrateTotalMs - indexBuildOnlyMs),
            optimizeMs
          },
          dbstatMib,
          dataset,
          preAnalyze,
          postAnalyze
        }

        const out =
          process.env.NOCTUA_PERF_OUT ??
          join(process.cwd(), 'test', 'local', 'out', `thread-list-probe-${TOTAL}.json`)
        mkdirSync(dirname(out), { recursive: true })
        writeFileSync(out, JSON.stringify(result, null, 2))

        const postWarm = postAnalyze.warm as Record<string, TimingStats>
        const postCold = postAnalyze.cold as Record<
          string,
          { medianMs: number; maxMs: number; samplesMs: number[] }
        >
        console.log(
          [
            `\nThread-list probe @ ${TOTAL} msgs (seedV40=${seedMsV40}ms, seedV41=${seedMsV41 ?? 'n/a'}ms, migrate=${migrateTotalMs}ms, idxOnly=${indexBuildOnlyMs}ms, optimize=${optimizeMs}ms)`,
            `  [post-ANALYZE warm med/p95 | cold med]`,
            `  threads.list.inbox(300)    warm ${postWarm['threads.list.inbox(300)'].medianMs} / ${postWarm['threads.list.inbox(300)'].p95Ms} ms | cold ${postCold['threads.list.inbox(300)'].medianMs} ms (max ${postCold['threads.list.inbox(300)'].maxMs})`,
            `  threads.list.sent(300)     warm ${postWarm['threads.list.sent(300)'].medianMs} / ${postWarm['threads.list.sent(300)'].p95Ms} ms | cold ${postCold['threads.list.sent(300)'].medianMs} ms`,
            `  threads.list.spam(300)     warm ${postWarm['threads.list.spam(300)'].medianMs} / ${postWarm['threads.list.spam(300)'].p95Ms} ms | cold ${postCold['threads.list.spam(300)'].medianMs} ms`,
            `  renderer.refreshFanout     warm ${postWarm['renderer.refreshFanout(list+counts+folders)'].medianMs} / ${postWarm['renderer.refreshFanout(list+counts+folders)'].p95Ms} ms | cold ${postCold['renderer.refreshFanout(list+counts+folders)'].medianMs} ms`,
            `  historical.agg.inbox(300)  warm ${postWarm['historical.agg.inbox(300)'].medianMs} / ${postWarm['historical.agg.inbox(300)'].p95Ms} ms | cold ${postCold['historical.agg.inbox(300)'].medianMs} ms`,
            `  new.topKeys+agg.inbox(300) warm ${postWarm['new.topKeys+agg.inbox(300)'].medianMs} / ${postWarm['new.topKeys+agg.inbox(300)'].p95Ms} ms`,
            `  sync.flagPass(500 uids)    warm ${postWarm['sync.flagPass(500 uids)'].medianMs} / ${postWarm['sync.flagPass(500 uids)'].p95Ms} ms`,
            `  → ${out}`
          ].join('\n')
        )
      } finally {
        db?.close()
        rmSync(dir, { recursive: true, force: true })
      }
    },
    30 * 60_000
  )
})
