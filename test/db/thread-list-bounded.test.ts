import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import * as sqliteVec from 'sqlite-vec'
import {
  THREAD_TOP_KEYS_BY_FOLDER_SQL,
  compareSqliteBinary,
  listThreads,
  selectTopThreadKeys,
  threadAggregateInFoldersSql
} from '@main/db/repos/threads'
import { migrations } from '@main/db/migrations'
import { runMigrations } from '@main/db/migrate'
import { applyKey, isPlaintextSqlite, loadVecExtension, openEncrypted } from '@main/db/encryption'
import { configureCache, optimizeDb } from '@main/db/optimize'
import { applyFlagUpdates, deleteByUids, storeBody, upsertEnvelope } from '@main/mail/ingest'
import { resetFolderForUidValidity } from '@main/sync/uidvalidity'
import { syncEngine } from '@main/sync/engine'
import { instrumentDb, withSqlCapture } from '@main/diagnostics/db-profiler'
import { analysePlan, runBenchmark } from '@main/diagnostics/benchmark'
import { metrics } from '@main/diagnostics/metrics'
import { closeTestDb, createTestDb, makeEnvelope, seedAccount, seedFolder } from '../helpers/db'

const MBOX_SPECIAL: Record<'inbox' | 'sent' | 'spam', string> = {
  inbox: '\\Inbox',
  sent: '\\Sent',
  spam: '\\Junk'
}

interface HistoricalAggRow {
  thread_key: string
  account_id: number
  max_date: number
  cnt: number
  unread_cnt: number
  flagged: number
  has_att: number
}

/**
 * Historical full-folder aggregate query (pre-041), with explicit deterministic
 * secondary tie-breaker `m.thread_key DESC` matching SQLite BINARY collation.
 */
function historicalThreadAggs(
  db: Database.Database,
  limit: number,
  accountId?: number,
  mbox: 'inbox' | 'sent' | 'spam' = 'inbox',
  folderId?: number
): HistoricalAggRow[] {
  const where =
    folderId != null
      ? `JOIN folders f ON m.folder_id = f.id WHERE f.id = ?`
      : `JOIN folders f ON m.folder_id = f.id WHERE f.special_use = ?`
  const accountFilter = accountId != null ? ' AND m.account_id = ?' : ''
  const params: unknown[] = [folderId != null ? folderId : MBOX_SPECIAL[mbox]]
  if (accountId != null) params.push(accountId)
  params.push(limit)
  return db
    .prepare(
      `SELECT m.thread_key, m.account_id,
              max(coalesce(m.date, m.internal_date, 0)) AS max_date,
              count(*) AS cnt,
              sum(CASE WHEN m.seen = 0 THEN 1 ELSE 0 END) AS unread_cnt,
              max(m.flagged) AS flagged,
              max(m.has_attachments) AS has_att
       FROM messages m ${where}${accountFilter}
       GROUP BY +m.thread_key
       ORDER BY max_date DESC, m.thread_key DESC
       LIMIT ?`
    )
    .all(...params) as HistoricalAggRow[]
}

const explainLines = (db: Database.Database, sql: string, ...params: unknown[]): string[] =>
  (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{ detail: string }>).map(
    (r) => r.detail
  )

function toAggProjection(items: ReturnType<typeof listThreads>): HistoricalAggRow[] {
  return items.map((t) => ({
    thread_key: t.threadKey,
    account_id: t.accountId,
    max_date: t.date,
    cnt: t.messageCount,
    unread_cnt: t.unread ? 1 : 0,
    flagged: t.flagged ? 1 : 0,
    has_att: t.hasAttachments ? 1 : 0
  }))
}

function normalizeHistUnread(rows: HistoricalAggRow[]): HistoricalAggRow[] {
  return rows.map((r) => ({ ...r, unread_cnt: r.unread_cnt > 0 ? 1 : 0 }))
}

describe('bounded thread-list top-K & covering index (migration 041)', () => {
  let db: Database.Database

  beforeEach(() => {
    db = createTestDb()
  })
  afterEach(() => {
    closeTestDb(db)
  })

  it('pins covering index on Step 1 and idx_msg_thread on Step 2 pre-ANALYZE, post-ANALYZE, and with skewed stats', () => {
    const acc = seedAccount(db, { email: 'owner@example.org' })
    const inbox = seedFolder(db, acc, '\\Inbox', 'INBOX')
    const sent = seedFolder(db, acc, '\\Sent', 'Sent')
    const base = 1_700_000_000_000
    for (let i = 0; i < 600; i++) {
      const folder = i % 5 === 0 ? sent : inbox
      const root = `<root-${Math.floor(i / 3)}@example.org>`
      upsertEnvelope(
        db,
        acc,
        folder,
        makeEnvelope({
          uid: i + 1,
          messageId: i % 3 === 0 ? root : `<m-${i}@example.org>`,
          inReplyTo: i % 3 === 0 ? null : root,
          references: i % 3 === 0 ? [] : [root],
          date: base + i * 1_000
        })
      )
    }

    const assertPlans = (): void => {
      const step1 = explainLines(db, THREAD_TOP_KEYS_BY_FOLDER_SQL, inbox)
      expect(step1).toEqual([
        'SEARCH messages USING COVERING INDEX idx_msg_folder_effdate_thread (folder_id=?)'
      ])
      expect(analysePlan(step1)).toEqual({ fullScans: [], indexScans: [], tempBtrees: 0 })

      const keysJson = JSON.stringify(['1:<root-0@example.org>', '1:<root-1@example.org>'])
      for (const [folderCount, hasAccount, params] of [
        [1, false, [keysJson, inbox]],
        [2, false, [keysJson, inbox, sent]],
        [1, true, [keysJson, inbox, acc]],
        [2, true, [keysJson, inbox, sent, acc]]
      ] as Array<[number, boolean, unknown[]]>) {
        const step2 = explainLines(
          db,
          threadAggregateInFoldersSql(folderCount, hasAccount),
          ...params
        )
        expect(step2.join('\n')).toMatch(/SEARCH m USING INDEX idx_msg_thread \(thread_key=\?\)/)
        expect(step2.join('\n')).not.toMatch(/SCAN m\b/)
        expect(step2.join('\n')).not.toMatch(/idx_msg_folder/)
      }
    }

    // 1. Fresh DB without sqlite_stat1
    assertPlans()

    // 2. Post-ANALYZE (optimizeDb)
    optimizeDb(db, true)
    assertPlans()

    // 3. Skewed sqlite_stat1 simulating 100k single-account inbox
    db.exec(`DELETE FROM sqlite_stat1 WHERE tbl = 'messages'`)
    const ins = db.prepare(`INSERT INTO sqlite_stat1 (tbl, idx, stat) VALUES ('messages', ?, ?)`)
    ins.run('idx_msg_folder_effdate_thread', '100000 70000 1 1')
    ins.run('idx_msg_folder_thread', '100000 70000 3 2')
    ins.run('idx_msg_folder_date', '100000 70000 1')
    ins.run('idx_msg_inbox', '100000 100000 70000 1')
    ins.run('idx_msg_thread', '100000 3 1')
    ins.run('sqlite_autoindex_messages_1', '100000 70000 1')
    db.exec('ANALYZE sqlite_schema')
    assertPlans()
  })

  it('captures Step 1 iterate() SQL in db-profiler withSqlCapture and runBenchmark plans', async () => {
    const acc = seedAccount(db, { email: 'prof@example.org' })
    const inbox = seedFolder(db, acc, '\\Inbox', 'INBOX')
    upsertEnvelope(db, acc, inbox, makeEnvelope({ uid: 1, messageId: '<p1@t>', date: 1000 }))
    metrics.reset()
    metrics.enabled = true
    instrumentDb(db)

    const captured: string[] = []
    withSqlCapture(
      (sql) => captured.push(sql),
      () => listThreads(db, 10, undefined, 'inbox')
    )
    expect(captured.some((s) => s.includes('coalesce(date, internal_date, 0) AS eff_date'))).toBe(
      true
    )

    const bench = await runBenchmark(db, { runs: 2 })
    const step1Plan = bench.plans.find((p) => p.sql.includes('AS eff_date, thread_key'))
    expect(step1Plan).toBeDefined()
    expect(step1Plan!.plan).toEqual([
      'SEARCH messages USING COVERING INDEX idx_msg_folder_effdate_thread (folder_id=?)'
    ])
    expect(step1Plan!.fullScans).toEqual([])
    expect(step1Plan!.indexScans).toEqual([])
    expect(step1Plan!.tempBtrees).toBe(0)
  })

  it('handles a 1,000-message mega-thread ahead of 10 older distinct threads without lossy pre-limit and obeys the exact index-row bound', () => {
    const acc = seedAccount(db, { email: 'mega@example.org' })
    const inbox = seedFolder(db, acc, '\\Inbox', 'INBOX')
    const base = 1_700_000_000_000

    const insert = db.prepare(
      `INSERT INTO messages (account_id, folder_id, uid, message_id, thread_key, subject, from_addr,
         from_name, date, internal_date, seen, flagged, has_attachments, snippet, body_state)
       VALUES (?, ?, ?, ?, ?, ?, 'alice@example.org', 'Alice', ?, ?, ?, ?, ?, 'snip', 'full')`
    )

    db.transaction(() => {
      // 10 older distinct threads (timestamps base + 1..10)
      for (let i = 1; i <= 10; i++) {
        insert.run(
          acc,
          inbox,
          i,
          `<old-${i}@t>`,
          `1:old-${i}`,
          `Old ${i}`,
          base + i * 1_000,
          base + i * 1_000,
          1,
          0,
          0
        )
      }
      // 1,000-message mega-thread at the top of the folder (timestamps base + 100_000..1_099_000).
      // Only the oldest message (#1, uid=1001) is unread, flagged, and has attachments!
      for (let j = 0; j < 1000; j++) {
        const oldest = j === 0
        insert.run(
          acc,
          inbox,
          1001 + j,
          `<mega-${j}@t>`,
          '1:mega',
          'Mega Thread',
          base + 100_000 + j * 1_000,
          base + 100_000 + j * 1_000,
          oldest ? 0 : 1,
          oldest ? 1 : 0,
          oldest ? 1 : 0
        )
      }
    })()

    const top = selectTopThreadKeys(db, [inbox], 10)
    expect(top.keys).toHaveLength(10)
    expect(top.keys[0]).toBe('1:mega')
    // Exact bound: 1,000 rows of 1:mega + 9 rows of the next 9 distinct threads = 1,009
    expect(top.scanned).toBe(1009)
    expect(top.scanned).toBeLessThanOrEqual(1000 + 9 + (1 - 1))

    const rows = listThreads(db, 10, undefined, 'inbox')
    expect(rows).toHaveLength(10)
    expect(rows[0]).toMatchObject({
      threadKey: '1:mega',
      messageCount: 1000,
      unread: true,
      flagged: true,
      hasAttachments: true,
      date: base + 100_000 + 999 * 1_000
    })
    expect(rows.slice(1).map((r) => r.threadKey)).toEqual([
      '1:old-10',
      '1:old-9',
      '1:old-8',
      '1:old-7',
      '1:old-6',
      '1:old-5',
      '1:old-4',
      '1:old-3',
      '1:old-2'
    ])
    expect(toAggProjection(rows)).toEqual(
      normalizeHistUnread(historicalThreadAggs(db, 10, undefined, 'inbox'))
    )
  })

  it('bounds index rows visited well below folder size for normal multi-thread folders', () => {
    const acc = seedAccount(db, { email: 'bounded@example.org' })
    const inbox = seedFolder(db, acc, '\\Inbox', 'INBOX')
    const insert = db.prepare(
      `INSERT INTO messages (account_id, folder_id, uid, thread_key, date, seen)
       VALUES (?, ?, ?, ?, ?, 1)`
    )
    db.transaction(() => {
      let uid = 1
      for (let t = 0; t < 500; t++) {
        // 2 messages per thread, non-overlapping timestamps
        insert.run(acc, inbox, uid++, `1:t-${t}`, 1_700_000_000_000 + t * 10_000)
        insert.run(acc, inbox, uid++, `1:t-${t}`, 1_700_000_000_000 + t * 10_000 + 1_000)
      }
    })()

    const top = selectTopThreadKeys(db, [inbox], 10)
    expect(top.keys).toHaveLength(10)
    // 9 full winning threads (18 rows) + 1st row of 10th thread = 19 rows out of 1,000!
    expect(top.scanned).toBe(19)
  })

  it('matches SQLite BINARY collation across multi-folder ties including UTF-8 vs UTF-16 order (supplementary Unicode)', () => {
    const a1 = seedAccount(db, { email: 'u1@example.org' })
    const a2 = seedAccount(db, { email: 'u2@example.org' })
    const a3 = seedAccount(db, { email: 'u3@example.org' })
    const f1 = seedFolder(db, a1, '\\Inbox', 'INBOX')
    const f2 = seedFolder(db, a2, '\\Inbox', 'INBOX')
    const f3 = seedFolder(db, a3, '\\Inbox', 'INBOX')

    // '\uFF00' (UTF-8 EF BC 80, UTF-16 0xFF00) vs '😀' (U+1F600, UTF-8 F0 9F 98 80, UTF-16 0xD83D 0xDE00):
    // JS UTF-16 `<` puts '\uFF00' > '😀', while SQLite BINARY UTF-8 puts '😀' > '\uFF00'!
    expect(compareSqliteBinary('😀', '\uFF00')).toBeGreaterThan(0)
    expect(compareSqliteBinary('a', 'B')).toBeGreaterThan(0)
    expect(compareSqliteBinary('thread-9', 'thread-10')).toBeGreaterThan(0)

    const tiedEntries: Array<[number, number, string]> = [
      [a1, f1, 'B'],
      [a2, f2, 'a'],
      [a3, f3, 'thread-9'],
      [a1, f1, 'thread-10'],
      [a2, f2, '\uFF00'],
      [a3, f3, '😀'],
      [a1, f1, 'a\u0000b']
    ]
    const insert = db.prepare(
      `INSERT INTO messages (account_id, folder_id, uid, thread_key, date, seen)
       VALUES (?, ?, ?, ?, 1700000000000, 1)`
    )
    tiedEntries.forEach(([acc, fid, key], i) => insert.run(acc, fid, i + 1, key))

    for (let limit = 1; limit <= tiedEntries.length; limit++) {
      const actual = listThreads(db, limit, undefined, 'inbox')
      const expected = historicalThreadAggs(db, limit, undefined, 'inbox')
      expect(actual.map((r) => r.threadKey)).toEqual(expected.map((r) => r.thread_key))
    }

    // 20 tied threads with limit=5 across accounts
    const a4 = seedAccount(db, { email: 'u4@example.org' })
    const f4 = seedFolder(db, a4, '\\Sent', 'Sent')
    const f5 = seedFolder(db, a1, '\\Sent', 'Sent')
    for (let i = 0; i < 20; i++) {
      const [acc, fid] = i % 2 === 0 ? [a4, f4] : [a1, f5]
      insert.run(acc, fid, 100 + i, `tied-${String(i).padStart(2, '0')}`)
    }
    expect(toAggProjection(listThreads(db, 5, undefined, 'sent'))).toEqual(
      normalizeHistUnread(historicalThreadAggs(db, 5, undefined, 'sent'))
    )
  })

  it('preserves multi-account K-way merge, global enrichment, folder isolation, non-full folders, null/negative dates, and limit edge cases', () => {
    const a1 = seedAccount(db, { email: 'a1@example.org' })
    const a2 = seedAccount(db, { email: 'a2@example.org' })
    const a3 = seedAccount(db, { email: 'a3@example.org' })
    const in1 = seedFolder(db, a1, '\\Inbox', 'INBOX')
    const sent1 = seedFolder(db, a1, '\\Sent', 'Sent')
    const junk1 = seedFolder(db, a1, '\\Junk', 'Junk')
    const in2 = seedFolder(db, a2, '\\Inbox', 'INBOX')
    const in3 = seedFolder(db, a3, '\\Inbox', 'INBOX')
    const offFolder = Number(
      db
        .prepare(
          `INSERT INTO folders (account_id, path, special_use, sync_mode) VALUES (?, 'OffArchive', NULL, 'off')`
        )
        .run(a1).lastInsertRowid
    )
    const offInbox = Number(
      db
        .prepare(
          `INSERT INTO folders (account_id, path, special_use, sync_mode) VALUES (?, 'AltInbox', '\\Inbox', 'off')`
        )
        .run(a2).lastInsertRowid
    )

    const ins = db.prepare(
      `INSERT INTO messages (account_id, folder_id, uid, thread_key, subject, from_name, date, internal_date, seen, flagged, has_attachments, snippet)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    // Cross-folder global enrichment: thread 1:shared has older msg in Inbox (unread) and newer reply in Sent (different subject/snippet)
    ins.run(a1, in1, 1, '1:shared', 'Inbox Subj', 'Bob', 1000, 1000, 0, 0, 0, 'inbox snip')
    ins.run(a1, sent1, 1, '1:shared', 'Re: Inbox Subj', 'Me', 5000, 5000, 1, 1, 1, 'sent snip')
    // Same thread_key spanning two \Inbox folders of account 2 (dedupe in K-way merge + combined agg)
    ins.run(a2, in2, 1, '2:dual', 'Dual A', 'Carol', 3000, 3000, 1, 0, 0, 'a')
    ins.run(a2, offInbox, 1, '2:dual', 'Dual B', 'Dan', 4000, 4000, 0, 1, 0, 'b')
    // Null date -> internal_date fallback, both null -> 0, negative date
    ins.run(a3, in3, 1, '3:null-date', 'Null Date', 'Eve', null, 2500, 1, 0, 0, 'nd')
    ins.run(a3, in3, 2, '3:both-null', 'Both Null', 'Eve', null, null, 1, 0, 0, 'bn')
    ins.run(a3, in3, 3, '3:neg-date', 'Neg Date', 'Eve', -86_400_000, null, 1, 0, 0, 'neg')
    // Junk & non-full custom folder
    ins.run(a1, junk1, 1, '1:spam', 'Buy Now', 'Spammer', 9999, 9999, 0, 0, 0, 'spam')
    ins.run(a1, offFolder, 1, '1:off', 'Off Folder', 'Off', 8888, 8888, 1, 0, 0, 'off')

    // Unified inbox: includes in1, in2, offInbox, in3; excludes junk1 and offFolder
    const unified = listThreads(db, 20, undefined, 'inbox')
    expect(toAggProjection(unified)).toEqual(
      normalizeHistUnread(historicalThreadAggs(db, 20, undefined, 'inbox'))
    )
    // Global enrichment check: 1:shared uses Sent's newest subject/snippet globally,
    // while aggregate count/unread/flagged/date reflect ONLY Inbox!
    const shared = unified.find((t) => t.threadKey === '1:shared')!
    expect(shared).toMatchObject({
      subject: 'Re: Inbox Subj',
      snippet: 'sent snip',
      date: 1000,
      messageCount: 1,
      unread: true,
      flagged: false,
      hasAttachments: false
    })
    // 2:dual spans in2 + offInbox -> count 2, max_date 4000, unread true, flagged true
    expect(unified.find((t) => t.threadKey === '2:dual')).toMatchObject({
      date: 4000,
      messageCount: 2,
      unread: true,
      flagged: true
    })
    // Null/zero/negative date ordering
    expect(unified.map((t) => [t.threadKey, t.date])).toEqual([
      ['2:dual', 4000],
      ['3:null-date', 2500],
      ['1:shared', 1000],
      ['3:both-null', 0],
      ['3:neg-date', -86_400_000]
    ])

    // Non-full folder explicit lookup
    expect(listThreads(db, 10, undefined, 'inbox', offFolder).map((t) => t.threadKey)).toEqual([
      '1:off'
    ])
    // Mismatched (folderId, accountId) -> []
    expect(listThreads(db, 10, a2, 'inbox', in1)).toEqual([])
    // Limit edge cases
    expect(listThreads(db, 0, undefined, 'inbox')).toEqual([])
    expect(listThreads(db, -5, undefined, 'inbox')).toEqual([])
    expect(listThreads(db, Number.NaN, undefined, 'inbox')).toEqual([])

    // Dynamic special_use change takes effect immediately
    db.prepare(`UPDATE folders SET special_use = '\\Inbox' WHERE id = ?`).run(offFolder)
    expect(listThreads(db, 10, undefined, 'inbox')[0].threadKey).toBe('1:off')
  })

  it('safely interleaves multiple cursors and finalizes all cursors across early exit and errors', () => {
    const accounts = [1, 2, 3, 4].map((i) => seedAccount(db, { email: `c${i}@example.org` }))
    const folders = accounts.map((acc) => seedFolder(db, acc, '\\Inbox', 'INBOX'))
    const ins = db.prepare(
      `INSERT INTO messages (account_id, folder_id, uid, thread_key, date, seen)
       VALUES (?, ?, ?, ?, ?, 1)`
    )
    db.transaction(() => {
      for (let i = 0; i < 40; i++) {
        const idx = i % folders.length
        ins.run(
          accounts[idx],
          folders[idx],
          i + 1,
          `${accounts[idx]}:t-${i}`,
          1_700_000_000_000 + i
        )
      }
    })()

    // Early exit (limit=3 out of 40) must finalize every open cursor so writes/SAVEPOINT succeed immediately
    const res = selectTopThreadKeys(db, folders, 3)
    expect(res.keys).toHaveLength(3)
    // Upper bound: 3 winning rows + at most (4 - 1) lookahead heads = 6
    expect(res.scanned).toBeLessThanOrEqual(6)
    expect(() =>
      db.exec('SAVEPOINT sp_early; ROLLBACK TO sp_early; RELEASE sp_early')
    ).not.toThrow()

    // Simulated failure while opening cursor #3 after cursors #1 and #2 are already open:
    // original error must propagate AND already-open cursors must be finalized so DB is not busy.
    const origPrepare = db.prepare.bind(db)
    let calls = 0
    db.prepare = ((sql: string) => {
      calls += 1
      if (calls === 3) throw new Error('injected cursor failure')
      return origPrepare(sql)
    }) as typeof db.prepare
    try {
      expect(() => selectTopThreadKeys(db, folders, 3)).toThrow('injected cursor failure')
    } finally {
      db.prepare = origPrepare
    }
    expect(() => db.exec('SAVEPOINT sp_err; ROLLBACK TO sp_err; RELEASE sp_err')).not.toThrow()
  })

  it('reflects all write mutations and lifecycle events accurately (flags, storeBody, delete, SyncEngine, UIDVALIDITY, account cascade)', () => {
    const a1 = seedAccount(db, { email: 'm1@example.org' })
    const a2 = seedAccount(db, { email: 'm2@example.org' })
    const in1 = seedFolder(db, a1, '\\Inbox', 'INBOX')
    const in2 = seedFolder(db, a2, '\\Inbox', 'INBOX')

    const m1 = upsertEnvelope(
      db,
      a1,
      in1,
      makeEnvelope({
        uid: 1,
        messageId: '<t1-1@x>',
        date: 1_000,
        flags: new Set<string>(),
        hasAttachments: true
      })
    )!
    upsertEnvelope(
      db,
      a1,
      in1,
      makeEnvelope({
        uid: 2,
        messageId: '<t1-2@x>',
        inReplyTo: '<t1-1@x>',
        references: ['<t1-1@x>'],
        date: 3_000,
        flags: new Set(['\\Seen'])
      })
    )
    const m2 = upsertEnvelope(
      db,
      a2,
      in2,
      makeEnvelope({
        uid: 1,
        messageId: '<t2-1@x>',
        subject: 'Account 2 Thread',
        date: 2_000,
        flags: new Set(['\\Seen'])
      })
    )!

    // Initial order: a1 thread (3000) before a2 thread (2000)
    expect(
      listThreads(db, 10).map((t) => [t.threadKey, t.date, t.unread, t.flagged, t.hasAttachments])
    ).toEqual([
      [m1.threadKey, 3000, true, false, true],
      [m2.threadKey, 2000, false, false, false]
    ])

    // 1. applyFlagUpdates: mark seen + flagged
    applyFlagUpdates(db, in1, [{ uid: 1, flags: new Set(['\\Seen', '\\Flagged']) }])
    expect(listThreads(db, 10)[0]).toMatchObject({ unread: false, flagged: true })

    // 2. storeBody flips has_attachments 1 -> 0 when inline-only image is excluded
    storeBody(db, m1.messageId, {
      messageId: '<t1-1@x>',
      inReplyTo: null,
      references: [],
      subject: null,
      from: null,
      to: [],
      cc: [],
      replyTo: [],
      date: 1_000,
      text: 'hello',
      html: '<img src="cid:logo@x">',
      snippet: 'hello',
      attachments: [
        {
          partId: '2',
          filename: 'logo.png',
          mimeType: 'image/png',
          size: 123,
          contentId: 'logo@x'
        }
      ]
    })
    expect(listThreads(db, 10)[0].hasAttachments).toBe(false)

    // 3. deleteByUids: deleting newest msg (uid 2) demotes thread from 3000 -> 1000 (now behind a2's 2000)
    deleteByUids(db, in1, [2])
    expect(listThreads(db, 10).map((t) => [t.threadKey, t.date, t.messageCount])).toEqual([
      [m2.threadKey, 2000, 1],
      [m1.threadKey, 1000, 1]
    ])

    // 4. SyncEngine.applyAction: optimistic markUnread + archive
    syncEngine.init(db, () => {})
    syncEngine.applyAction([m1.messageId], 'markUnread')
    expect(listThreads(db, 10, a1)[0].unread).toBe(true)
    syncEngine.applyAction([m1.messageId], 'archive')
    expect(listThreads(db, 10, a1)).toEqual([])

    // 5. UIDVALIDITY reset: failed rollback keeps rows; successful commit removes them; re-backfill restores
    upsertEnvelope(db, a1, in1, makeEnvelope({ uid: 10, messageId: '<u10@x>', date: 5_000 }))
    db.exec(`
      CREATE TEMP TRIGGER fail_uidv BEFORE UPDATE ON folders
      BEGIN SELECT RAISE(ABORT, 'uidv-boom'); END;
    `)
    expect(() => resetFolderForUidValidity(db, in1, 99)).toThrow('uidv-boom')
    db.exec('DROP TRIGGER fail_uidv')
    expect(listThreads(db, 10, a1)).toHaveLength(1)

    resetFolderForUidValidity(db, in1, 99)
    expect(listThreads(db, 10, a1)).toEqual([])
    const mNew = upsertEnvelope(
      db,
      a1,
      in1,
      makeEnvelope({ uid: 1, messageId: '<u-new@x>', subject: 'Fresh After Reset', date: 6_000 })
    )!
    expect(listThreads(db, 10, a1).map((t) => t.threadKey)).toEqual([mNew.threadKey])

    // 6. Account deletion cascades cleanly
    db.prepare('DELETE FROM accounts WHERE id = ?').run(a2)
    expect(listThreads(db, 10).map((t) => t.threadKey)).toEqual([mNew.threadKey])
  })

  it('upgrades a real on-disk encrypted v40 SQLCipher DB to v41 with encrypted backup, intact indexes, and pre/post-ANALYZE parity', () => {
    const dir = mkdtempSync(join(tmpdir(), 'noctua-v40-v41-'))
    const dbPath = join(dir, 'mail.sqlite')
    const key = '5a'.repeat(32)
    let conn: Database.Database | null = null
    try {
      // Build an authentic encrypted v40 DB by applying migrations 1..40 only
      conn = new Database(dbPath)
      applyKey(conn, key)
      sqliteVec.load(conn)
      conn.pragma('journal_mode = WAL')
      conn.pragma('foreign_keys = ON')
      for (const m of migrations.filter((x) => x.version <= 40)) {
        conn.transaction(() => {
          conn!.exec(m.sql)
          conn!.pragma(`user_version = ${m.version}`)
        })()
      }
      expect(conn.pragma('user_version', { simple: true })).toBe(40)

      const acc = seedAccount(conn, { email: 'enc@example.org' })
      const inbox = seedFolder(conn, acc, '\\Inbox', 'INBOX')
      for (let i = 1; i <= 30; i++) {
        upsertEnvelope(
          conn,
          acc,
          inbox,
          makeEnvelope({
            uid: i,
            messageId: `<enc-${i}@x>`,
            inReplyTo: i % 3 === 0 ? `<enc-${i - 1}@x>` : null,
            references: i % 3 === 0 ? [`<enc-${i - 1}@x>`] : [],
            date: 1_700_000_000_000 + i * 1_000,
            flags: new Set(i % 2 === 0 ? ['\\Seen'] : [])
          })
        )
      }
      conn.close()
      conn = null

      // Reopen via app's encrypted opener and migrate v40 -> v41
      conn = openEncrypted(dbPath, key)
      loadVecExtension(conn)
      conn.pragma('journal_mode = WAL')
      conn.pragma('foreign_keys = ON')
      configureCache(conn)

      const migrated = runMigrations(conn)
      expect(migrated).toEqual({ from: 40, to: migrations.length })
      expect(conn.pragma('temp_store', { simple: true })).toBe(2)
      expect(conn.pragma('integrity_check', { simple: true })).toBe('ok')
      expect(conn.pragma('foreign_key_check')).toEqual([])

      // Pre-migration backup exists, is encrypted, and stayed at v40
      const bakPath = `${dbPath}.bak-v40`
      expect(existsSync(bakPath)).toBe(true)
      expect(isPlaintextSqlite(bakPath)).toBe(false)
      const bak = openEncrypted(bakPath, key)
      expect(bak.pragma('user_version', { simple: true })).toBe(40)
      bak.close()

      // New covering index exists while 037/038 indexes remain intact
      const indexes = new Set(
        conn
          .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'messages'`)
          .pluck()
          .all() as string[]
      )
      expect(indexes.has('idx_msg_folder_effdate_thread')).toBe(true)
      expect(indexes.has('idx_msg_folder_date')).toBe(true)
      expect(indexes.has('idx_msg_folder_thread')).toBe(true)

      // Exact parity pre-ANALYZE and post-ANALYZE + clean WAL checkpoint after cursor exit
      const pre = listThreads(conn, 10, undefined, 'inbox')
      expect(toAggProjection(pre)).toEqual(
        normalizeHistUnread(historicalThreadAggs(conn, 10, undefined, 'inbox'))
      )
      expect(explainLines(conn, THREAD_TOP_KEYS_BY_FOLDER_SQL, inbox)).toEqual([
        'SEARCH messages USING COVERING INDEX idx_msg_folder_effdate_thread (folder_id=?)'
      ])

      optimizeDb(conn, true)
      const post = listThreads(conn, 10, undefined, 'inbox')
      expect(post).toEqual(pre)
      expect(explainLines(conn, THREAD_TOP_KEYS_BY_FOLDER_SQL, inbox)).toEqual([
        'SEARCH messages USING COVERING INDEX idx_msg_folder_effdate_thread (folder_id=?)'
      ])
      expect(conn.pragma('wal_checkpoint(TRUNCATE)')).toBeDefined()
    } finally {
      conn?.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
