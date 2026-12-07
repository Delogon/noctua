import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import type { FetchMessageObject } from 'imapflow'
import {
  CONTACT_DISPLAY_NAME_SQL,
  ensureContactStatsSynced,
  rebuildContactStats,
  recordSentContacts,
  suggestContacts
} from '@main/db/repos/contacts'
import { mboxCounts } from '@main/db/repos/threads'
import { applyFlagUpdates } from '@main/mail/ingest'
import { AccountSyncer } from '@main/sync/account-syncer'
import { syncEngine } from '@main/sync/engine'
import type { AccountRow } from '@main/auth/providers'
import { createLargeMailbox } from './large-mailbox-fixture'

// Matched 50k contact-stats stall profile (BEFORE vs AFTER):
//
//   NOCTUA_PERF_CONTACTS=1 NOCTUA_PERF_MESSAGES=50000 \
//     ./node_modules/.bin/vitest run test/local/contact-stats-stall.profile.local.test.ts --reporter=verbose

const enabled = process.env.NOCTUA_PERF_CONTACTS === '1'
const localDescribe = enabled ? describe : describe.skip
const TOTAL = Number(process.env.NOCTUA_PERF_MESSAGES ?? 50_000)

const round = (n: number): number => Math.round(n * 100) / 100

interface HeartbeatMetrics {
  wallMs: number
  maxSliceMs: number
  slicesOver50Ms: number
  blocksOver5Ms: number[]
  probeWaitMs: number | null
  aiProbeWaitMs: number | null
}

async function measureWithHeartbeat(
  run: () => Promise<unknown> | unknown,
  onUiProbe?: () => void,
  onAiProbe?: () => void
): Promise<HeartbeatMetrics> {
  const gaps: number[] = []
  let running = true
  let queuedAt: number | null = null
  let probeWaitMs: number | null = null
  let aiProbeWaitMs: number | null = null
  let last = performance.now()

  const beat = (): void => {
    if (!running) return
    const now = performance.now()
    gaps.push(now - last)
    if (queuedAt !== null && probeWaitMs === null && onUiProbe) {
      probeWaitMs = now - queuedAt
      onUiProbe()
    }
    if (queuedAt !== null && aiProbeWaitMs === null && onAiProbe) {
      aiProbeWaitMs = performance.now() - queuedAt
      onAiProbe()
    }
    last = performance.now()
    setImmediate(beat)
  }

  setImmediate(beat)
  await new Promise((resolve) => setImmediate(resolve))
  gaps.length = 0
  last = performance.now()
  queuedAt = performance.now()
  const start = performance.now()
  try {
    await run()
    // Let one pending heartbeat tick run so synchronous workloads also record
    // how long queued UI/AI callbacks had to wait for the main thread.
    await new Promise((resolve) => setImmediate(resolve))
  } finally {
    running = false
  }
  const wallMs = performance.now() - start
  return {
    wallMs: round(wallMs),
    maxSliceMs: round(Math.max(0, ...gaps)),
    slicesOver50Ms: gaps.filter((g) => g >= 50).length,
    blocksOver5Ms: gaps.filter((g) => g >= 5).map(round),
    probeWaitMs: probeWaitMs === null ? null : round(probeWaitMs),
    aiProbeWaitMs: aiProbeWaitMs === null ? null : round(aiProbeWaitMs)
  }
}

function makeImapMsg(opts: {
  uid: number
  fromAddr: string
  fromName: string | null
  to: Array<{ name?: string; address: string }>
  date: number
}): FetchMessageObject {
  return {
    uid: opts.uid,
    flags: new Set<string>(),
    size: 512,
    internalDate: new Date(opts.date),
    envelope: {
      messageId: `<profile-${opts.uid}@example.org>`,
      subject: `Profile ${opts.uid}`,
      date: new Date(opts.date),
      from: [{ address: opts.fromAddr, name: opts.fromName ?? undefined }],
      to: opts.to,
      cc: [],
      replyTo: []
    }
  } as unknown as FetchMessageObject
}

const LEGACY_SENT_SQL = `INSERT INTO contact_stats (account_id, addr, sent_count, received_count, last_interaction)
  SELECT m.account_id, lower(json_extract(je.value, '$.address')), count(*), 0, max(coalesce(m.date, 0))
  FROM messages m
  JOIN folders f ON f.id = m.folder_id, json_each(m.to_json) AS je
  WHERE m.account_id = ? AND f.special_use = '\\Sent'
    AND json_extract(je.value, '$.address') IS NOT NULL
  GROUP BY lower(json_extract(je.value, '$.address'))`

const LEGACY_INBOX_SQL = `INSERT INTO contact_stats (account_id, addr, sent_count, received_count, last_interaction)
  SELECT m.account_id, lower(m.from_addr), 0, count(*), max(coalesce(m.date, 0))
  FROM messages m
  JOIN folders f ON f.id = m.folder_id
  WHERE m.account_id = ? AND f.special_use = '\\Inbox' AND m.from_addr IS NOT NULL
  GROUP BY lower(m.from_addr)
  ON CONFLICT(account_id, addr) DO UPDATE SET
    received_count = excluded.received_count,
    last_interaction = max(contact_stats.last_interaction, excluded.last_interaction)`

const FOLDER_FIRST_SENT_SQL = `INSERT INTO contact_stats (account_id, addr, sent_count, received_count, last_interaction)
  SELECT m.account_id, lower(json_extract(je.value, '$.address')), count(*), 0, max(coalesce(m.date, 0))
  FROM folders f
  CROSS JOIN messages m ON m.folder_id = f.id, json_each(m.to_json) AS je
  WHERE f.account_id = ? AND f.special_use = '\\Sent'
    AND json_extract(je.value, '$.address') IS NOT NULL
  GROUP BY lower(json_extract(je.value, '$.address'))`

const FOLDER_FIRST_INBOX_SQL = `INSERT INTO contact_stats (account_id, addr, sent_count, received_count, last_interaction)
  SELECT m.account_id, lower(m.from_addr), 0, count(*), max(coalesce(m.date, 0))
  FROM folders f
  CROSS JOIN messages m ON m.folder_id = f.id
  WHERE f.account_id = ? AND f.special_use = '\\Inbox' AND m.from_addr IS NOT NULL
  GROUP BY lower(m.from_addr)
  ON CONFLICT(account_id, addr) DO UPDATE SET
    received_count = excluded.received_count,
    last_interaction = max(contact_stats.last_interaction, excluded.last_interaction)`

const FOLDER_FIRST_INBOX_WITH_ACCT_SQL = `INSERT INTO contact_stats (account_id, addr, sent_count, received_count, last_interaction)
  SELECT m.account_id, lower(m.from_addr), 0, count(*), max(coalesce(m.date, 0))
  FROM folders f
  CROSS JOIN messages m ON m.folder_id = f.id AND m.account_id = f.account_id
  WHERE f.account_id = ? AND f.special_use = '\\Inbox' AND m.from_addr IS NOT NULL
  GROUP BY lower(m.from_addr)
  ON CONFLICT(account_id, addr) DO UPDATE SET
    received_count = excluded.received_count,
    last_interaction = max(contact_stats.last_interaction, excluded.last_interaction)`

const FOLDER_FIRST_SENT_UID_SQL = `INSERT INTO contact_stats (account_id, addr, sent_count, received_count, last_interaction)
  SELECT m.account_id, lower(json_extract(je.value, '$.address')), count(*), 0, max(coalesce(m.date, 0))
  FROM folders f
  CROSS JOIN messages m ON m.folder_id = f.id, json_each(m.to_json) AS je
  WHERE f.account_id = ? AND f.special_use = '\\Sent' AND m.uid >= 0
    AND json_extract(je.value, '$.address') IS NOT NULL
  GROUP BY lower(json_extract(je.value, '$.address'))`

const FOLDER_FIRST_INBOX_UID_SQL = `INSERT INTO contact_stats (account_id, addr, sent_count, received_count, last_interaction)
  SELECT m.account_id, lower(m.from_addr), 0, count(*), max(coalesce(m.date, 0))
  FROM folders f
  CROSS JOIN messages m ON m.folder_id = f.id
  WHERE f.account_id = ? AND f.special_use = '\\Inbox' AND m.uid >= 0 AND m.from_addr IS NOT NULL
  GROUP BY lower(m.from_addr)
  ON CONFLICT(account_id, addr) DO UPDATE SET
    received_count = excluded.received_count,
    last_interaction = max(contact_stats.last_interaction, excluded.last_interaction)`

interface SplitRebuildReport {
  totalMs: number
  deleteMs: number
  sentMs: number
  inboxMs: number
  displayNameMs: number
  commitMs: number
  plans: {
    sent: string[]
    inbox: string[]
    displayName: string[]
  }
}

function measureSplitRebuild(
  db: Database.Database,
  accountId: number,
  sentSql: string,
  inboxSql: string
): SplitRebuildReport {
  const explain = (sql: string): string[] =>
    (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(accountId) as Array<{ detail: string }>).map(
      (r) => r.detail
    )
  const plans = {
    sent: explain(sentSql),
    inbox: explain(inboxSql),
    displayName: explain(CONTACT_DISPLAY_NAME_SQL)
  }
  const t0 = performance.now()
  db.exec('BEGIN')
  const tDel0 = performance.now()
  db.prepare('DELETE FROM contact_stats WHERE account_id = ?').run(accountId)
  const deleteMs = round(performance.now() - tDel0)

  const tSent0 = performance.now()
  db.prepare(sentSql).run(accountId)
  const sentMs = round(performance.now() - tSent0)

  const tInbox0 = performance.now()
  db.prepare(inboxSql).run(accountId)
  const inboxMs = round(performance.now() - tInbox0)

  const tName0 = performance.now()
  db.prepare(CONTACT_DISPLAY_NAME_SQL).run(accountId)
  const displayNameMs = round(performance.now() - tName0)

  const tCom0 = performance.now()
  db.exec('COMMIT')
  const commitMs = round(performance.now() - tCom0)
  return {
    totalMs: round(performance.now() - t0),
    deleteMs,
    sentMs,
    inboxMs,
    displayNameMs,
    commitMs,
    plans
  }
}

function assertMatchesReference(db: Database.Database, accountId: number): number {
  const actual = db
    .prepare(
      `SELECT addr, sent_count, received_count, last_interaction, display_name
       FROM contact_stats WHERE account_id = ? ORDER BY addr`
    )
    .all(accountId)
  let expected: unknown[] = []
  db.exec('SAVEPOINT prof_ref')
  try {
    rebuildContactStats(db, accountId)
    expected = db
      .prepare(
        `SELECT addr, sent_count, received_count, last_interaction, display_name
         FROM contact_stats WHERE account_id = ? ORDER BY addr`
      )
      .all(accountId)
  } finally {
    db.exec('ROLLBACK TO prof_ref; RELEASE prof_ref')
  }
  expect(actual).toEqual(expected)
  return actual.length
}

localDescribe(`Contact-Stats Stall Profile (${TOTAL} messages)`, () => {
  it(
    'compares before/after main-thread slices, invocation counts, SQL plans, and responsiveness at 50k',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'noctua-contacts-profile-'))
      const mailbox = createLargeMailbox(dir, TOTAL)
      const db = mailbox.db
      try {
        const account = db.prepare('SELECT * FROM accounts LIMIT 1').get() as AccountRow
        const accountId = account.id
        const inboxFolder = db
          .prepare(`SELECT * FROM folders WHERE account_id = ? AND special_use = '\\Inbox'`)
          .get(accountId) as {
          id: number
          path: string
          special_use: string
          uidvalidity: number | null
          uidnext: number | null
          sync_mode: string
          envelope_backfill_since: number | null
          body_backfill_since: number | null
        }
        const sentFolder = db
          .prepare(`SELECT * FROM folders WHERE account_id = ? AND special_use = '\\Sent'`)
          .get(accountId) as typeof inboxFolder

        syncEngine.init(db, () => {})
        const syncer = new AccountSyncer(
          db,
          account,
          async () => ({ user: account.email, pass: 'x' }),
          { onState: () => {}, onMessagesChanged: () => {} }
        )
        const ingestBatch = (
          syncer as unknown as { ingestBatch: (f: unknown, m: FetchMessageObject[]) => string[] }
        ).ingestBatch.bind(syncer)

        // Count SQL statements touching contact_stats or messages
        let sqlCount = 0
        let contactWriteCount = 0
        const origPrepare = db.prepare.bind(db)
        db.prepare = ((sql: string) => {
          const stmt = origPrepare(sql)
          for (const method of ['run', 'get', 'all'] as const) {
            const orig = stmt[method] as (...args: unknown[]) => unknown
            Object.defineProperty(stmt, method, {
              configurable: true,
              writable: true,
              value: (...args: unknown[]): unknown => {
                sqlCount += 1
                if (
                  method === 'run' &&
                  /^\s*(?:INSERT|UPDATE|DELETE)\s+.*contact_stats/i.test(sql)
                ) {
                  contactWriteCount += 1
                }
                return orig.apply(stmt, args)
              }
            })
          }
          return stmt
        }) as typeof db.prepare

        const uiProbe = (): void => {
          mboxCounts(db)
          suggestContacts(db, 'sender1', 8)
        }
        const aiProbe = (): void => {
          // Exact contact_stats query run by src/main/ai/triage.ts & threat-check.ts
          db.prepare('SELECT sent_count FROM contact_stats WHERE account_id = ? AND addr = ?').get(
            accountId,
            'sender1@firma1.example'
          )
        }

        // --- 1. BEFORE: synchronous 4-statement rebuild (empty cold & populated steady-state) ---
        sqlCount = 0
        contactWriteCount = 0
        const beforeCold = await measureWithHeartbeat(
          () => rebuildContactStats(db, accountId),
          uiProbe,
          aiProbe
        )
        const beforeColdSql = sqlCount
        const beforeColdWrites = contactWriteCount

        const beforePopulatedRuns: HeartbeatMetrics[] = []
        for (let i = 0; i < 3; i++) {
          beforePopulatedRuns.push(
            await measureWithHeartbeat(() => rebuildContactStats(db, accountId), uiProbe, aiProbe)
          )
        }
        const beforePopulatedMedianWall = [...beforePopulatedRuns]
          .map((r) => r.wallMs)
          .sort((a, b) => a - b)[1]
        const beforePopulatedMaxSlice = Math.max(...beforePopulatedRuns.map((r) => r.maxSliceMs))

        // --- 1b. Split timings & EXPLAIN QUERY PLAN: legacy vs folder-first CROSS JOIN ---
        const splitLegacyEmpty = (() => {
          db.prepare('DELETE FROM contact_stats WHERE account_id = ?').run(accountId)
          return measureSplitRebuild(db, accountId, LEGACY_SENT_SQL, LEGACY_INBOX_SQL)
        })()
        const splitLegacyPopulated = measureSplitRebuild(
          db,
          accountId,
          LEGACY_SENT_SQL,
          LEGACY_INBOX_SQL
        )
        const splitFolderFirstEmpty = (() => {
          db.prepare('DELETE FROM contact_stats WHERE account_id = ?').run(accountId)
          return measureSplitRebuild(db, accountId, FOLDER_FIRST_SENT_SQL, FOLDER_FIRST_INBOX_SQL)
        })()
        const splitFolderFirstPopulated = measureSplitRebuild(
          db,
          accountId,
          FOLDER_FIRST_SENT_SQL,
          FOLDER_FIRST_INBOX_SQL
        )
        const splitFolderFirstWithAcctEmpty = (() => {
          db.prepare('DELETE FROM contact_stats WHERE account_id = ?').run(accountId)
          return measureSplitRebuild(
            db,
            accountId,
            FOLDER_FIRST_SENT_SQL,
            FOLDER_FIRST_INBOX_WITH_ACCT_SQL
          )
        })()
        const splitFolderFirstUidOrderEmpty = (() => {
          db.prepare('DELETE FROM contact_stats WHERE account_id = ?').run(accountId)
          return measureSplitRebuild(
            db,
            accountId,
            FOLDER_FIRST_SENT_UID_SQL,
            FOLDER_FIRST_INBOX_UID_SQL
          )
        })()
        const splitFolderFirstUidOrderPopulated = measureSplitRebuild(
          db,
          accountId,
          FOLDER_FIRST_SENT_UID_SQL,
          FOLDER_FIRST_INBOX_UID_SQL
        )

        // Compare Sent single-address scan (random date order vs sequential uid order)
        const sentScanDateOrderMs = (() => {
          const t = performance.now()
          db.prepare(
            `SELECT lower(json_extract(je.value, '$.address')) AS addr,
                    count(*) AS sent_count, max(coalesce(m.date, 0)) AS sent_last
             FROM messages m
             JOIN folders f ON f.id = m.folder_id, json_each(m.to_json) AS je
             WHERE m.account_id = ? AND f.special_use = '\\Sent'
               AND lower(json_extract(je.value, '$.address')) IN (?)
             GROUP BY lower(json_extract(je.value, '$.address'))`
          ).all(accountId, 'sender1@firma1.example')
          return round(performance.now() - t)
        })()
        const sentScanUidOrderPlan = (
          db
            .prepare(
              `EXPLAIN QUERY PLAN
               SELECT lower(json_extract(je.value, '$.address')) AS addr,
                      count(*) AS sent_count, max(coalesce(m.date, 0)) AS sent_last
               FROM folders f
               CROSS JOIN messages m ON m.folder_id = f.id, json_each(m.to_json) AS je
               WHERE f.account_id = ? AND f.special_use = '\\Sent' AND m.uid >= 0
                 AND lower(json_extract(je.value, '$.address')) IN (?)
               GROUP BY lower(json_extract(je.value, '$.address'))`
            )
            .all(accountId, 'sender1@firma1.example') as Array<{ detail: string }>
        ).map((r) => r.detail)
        const sentScanUidOrderMs = (() => {
          const t = performance.now()
          db.prepare(
            `SELECT lower(json_extract(je.value, '$.address')) AS addr,
                    count(*) AS sent_count, max(coalesce(m.date, 0)) AS sent_last
             FROM folders f
             CROSS JOIN messages m ON m.folder_id = f.id, json_each(m.to_json) AS je
             WHERE f.account_id = ? AND f.special_use = '\\Sent' AND m.uid >= 0
               AND lower(json_extract(je.value, '$.address')) IN (?)
             GROUP BY lower(json_extract(je.value, '$.address'))`
          ).all(accountId, 'sender1@firma1.example')
          return round(performance.now() - t)
        })()
        const fastSigMs = (() => {
          const t = performance.now()
          const fids = db
            .prepare(
              `SELECT id, special_use FROM folders WHERE account_id = ? AND special_use IN ('\\Inbox', '\\Sent') ORDER BY id`
            )
            .all(accountId) as Array<{ id: number; special_use: string }>
          for (const f of fids) {
            db.prepare('SELECT count(*) AS cnt FROM messages WHERE folder_id = ?').get(f.id)
            db.prepare(
              'SELECT coalesce(max(uid), 0) AS max_uid FROM messages WHERE folder_id = ?'
            ).get(f.id)
          }
          db.prepare('SELECT count(*) AS cnt FROM contact_stats WHERE account_id = ?').get(
            accountId
          )
          return round(performance.now() - t)
        })()

        // --- 2. AFTER: cold sliced bootstrap / recovery (empty contact_stats) ---
        db.prepare('DELETE FROM contact_stats WHERE account_id = ?').run(accountId)
        db.prepare(`DELETE FROM settings WHERE key LIKE 'contacts.stats.%'`).run()

        sqlCount = 0
        contactWriteCount = 0
        let slicedResult: Awaited<ReturnType<typeof ensureContactStatsSynced>> | null = null
        const afterColdSliced = await measureWithHeartbeat(
          async () => {
            slicedResult = await ensureContactStatsSynced(db, accountId)
          },
          uiProbe,
          aiProbe
        )
        const afterColdSql = sqlCount
        const afterColdWrites = contactWriteCount
        const verifiedContacts = assertMatchesReference(db, accountId)

        // --- 3. AFTER: idle reconnect (0 changes, populated 41k contacts) ---
        sqlCount = 0
        contactWriteCount = 0
        let idleResult: Awaited<ReturnType<typeof ensureContactStatsSynced>> | null = null
        const afterIdleReconnect = await measureWithHeartbeat(
          async () => {
            idleResult = await ensureContactStatsSynced(db, accountId)
          },
          uiProbe,
          aiProbe
        )
        const afterIdleSql = sqlCount
        const afterIdleWrites = contactWriteCount

        // --- 4. AFTER: reconnect/IDLE with 20 new Inbox messages + 500 flag updates ---
        const nextUidBase = TOTAL + 100
        const newInboxMsgs = Array.from({ length: 20 }, (_, i) =>
          makeImapMsg({
            uid: nextUidBase + i,
            fromAddr: `new.inbox.${i}@example.org`,
            fromName: `New Sender ${i}`,
            to: [{ address: account.email }],
            date: Date.now() - i * 1000
          })
        )
        const flagUids = (
          db
            .prepare('SELECT uid FROM messages WHERE folder_id = ? ORDER BY uid DESC LIMIT 500')
            .all(inboxFolder.id) as Array<{ uid: number }>
        ).map((u) => u.uid)

        sqlCount = 0
        contactWriteCount = 0
        const afterInboxBatch = await measureWithHeartbeat(
          async () => {
            ingestBatch(inboxFolder, newInboxMsgs)
            applyFlagUpdates(
              db,
              inboxFolder.id,
              flagUids.map((uid) => ({ uid, flags: new Set(['\\Seen']) }))
            )
            await ensureContactStatsSynced(db, accountId)
          },
          uiProbe,
          aiProbe
        )
        const afterInboxBatchSql = sqlCount
        const afterInboxBatchWrites = contactWriteCount
        assertMatchesReference(db, accountId)

        // --- 5. AFTER: SMTP immediate history + targeted Sent resync ---
        // 5a: 0 new Sent messages yet (server hasn't appended)
        recordSentContacts(db, accountId, ['Immediate <immediate@example.org>'], Date.now())
        db.prepare(
          'UPDATE folders SET uidvalidity = 1, uidnext = ?, envelope_backfill_since = 0 WHERE id = ?'
        ).run(TOTAL + 500, sentFolder.id)
        sentFolder.uidvalidity = 1
        sentFolder.uidnext = TOTAL + 500
        sentFolder.envelope_backfill_since = 0
        const existingSentWindow = db
          .prepare(
            'SELECT uid, seen, flagged, answered FROM messages WHERE folder_id = ? ORDER BY uid DESC LIMIT 500'
          )
          .all(sentFolder.id) as Array<{
          uid: number
          seen: number
          flagged: number
          answered: number
        }>
        ;(syncer as unknown as { cmd: unknown; folders: unknown[] }).cmd = {
          usable: true,
          mailbox: { uidValidity: 1n, uidNext: TOTAL + 500 },
          getMailboxLock: async () => ({ release: () => {} }),
          fetch: async function* (_range: string, opts: { envelope?: boolean }) {
            if (opts.envelope) return // 0 new Sent messages
            for (const row of existingSentWindow) {
              const flags = new Set<string>()
              if (row.seen) flags.add('\\Seen')
              if (row.flagged) flags.add('\\Flagged')
              if (row.answered) flags.add('\\Answered')
              yield { uid: row.uid, flags }
            }
          }
        }
        ;(syncer as unknown as { folders: unknown[] }).folders = [inboxFolder, sentFolder]

        sqlCount = 0
        contactWriteCount = 0
        const afterSentResyncEmpty = await measureWithHeartbeat(
          async () => {
            await syncer.resyncSpecialUse('\\Sent')
          },
          uiProbe,
          aiProbe
        )
        const afterSentEmptyWrites = contactWriteCount

        // 5b: 1 new Sent message appended on server
        sqlCount = 0
        contactWriteCount = 0
        const afterSentResyncOne = await measureWithHeartbeat(
          async () => {
            ingestBatch(sentFolder, [
              makeImapMsg({
                uid: TOTAL + 600,
                fromAddr: account.email,
                fromName: 'Bench',
                to: [{ address: 'immediate@example.org' }],
                date: Date.now()
              })
            ])
          },
          uiProbe,
          aiProbe
        )
        const afterSentOneWrites = contactWriteCount
        assertMatchesReference(db, accountId)

        // --- 6. AFTER: Mail move/delete (5 Inbox archived, 1 Sent deleted, 5 flag-only markRead) ---
        const archiveIds = (
          db
            .prepare('SELECT id FROM messages WHERE folder_id = ? ORDER BY id DESC LIMIT 5')
            .all(inboxFolder.id) as Array<{ id: number }>
        ).map((r) => r.id)
        const deleteSentId = (
          db
            .prepare('SELECT id FROM messages WHERE folder_id = ? ORDER BY id DESC LIMIT 1')
            .get(sentFolder.id) as { id: number }
        ).id
        const flagIds = (
          db
            .prepare('SELECT id FROM messages WHERE folder_id = ? ORDER BY id ASC LIMIT 5')
            .all(inboxFolder.id) as Array<{ id: number }>
        ).map((r) => r.id)

        contactWriteCount = 0
        const afterFlagAction = await measureWithHeartbeat(() => {
          syncEngine.applyAction(flagIds, 'markRead')
        })
        const afterFlagActionContactWrites = contactWriteCount

        contactWriteCount = 0
        const afterInboxArchive = await measureWithHeartbeat(() => {
          syncEngine.applyAction(archiveIds, 'archive')
        })
        const afterInboxArchiveWrites = contactWriteCount

        contactWriteCount = 0
        const afterSentDelete = await measureWithHeartbeat(() => {
          syncEngine.applyAction([deleteSentId], 'delete')
        })
        const afterSentDeleteWrites = contactWriteCount
        assertMatchesReference(db, accountId)

        // --- 7. Key SQL EXPLAIN QUERY PLAN checks ---
        const plans = {
          displayNamePerAddr: (
            db
              .prepare(
                `EXPLAIN QUERY PLAN
                 SELECT m.from_name AS name FROM messages m
                 WHERE lower(m.from_addr) = ? AND m.from_name IS NOT NULL
                 GROUP BY m.from_name
                 ORDER BY count(*) DESC, max(coalesce(m.date, m.internal_date, 0)) DESC, m.from_name
                 LIMIT 1`
              )
              .all('sender1@firma1.example') as Array<{ detail: string }>
          ).map((r) => r.detail),
          inboxPerAddr: (
            db
              .prepare(
                `EXPLAIN QUERY PLAN
                 SELECT count(*) AS cnt, max(coalesce(m.date, 0)) AS last_date
                 FROM messages m
                 JOIN folders f ON f.id = m.folder_id
                 WHERE lower(m.from_addr) = ? AND m.account_id = ? AND f.special_use = '\\Inbox'`
              )
              .all('sender1@firma1.example', accountId) as Array<{ detail: string }>
          ).map((r) => r.detail),
          signatureCheck: (
            db
              .prepare(
                `EXPLAIN QUERY PLAN
                 SELECT f.id, f.special_use, count(m.id) AS cnt, coalesce(max(m.id), 0) AS max_id
                 FROM folders f
                 LEFT JOIN messages m ON m.folder_id = f.id
                 WHERE f.account_id = ? AND f.special_use IN ('\\Inbox', '\\Sent')
                 GROUP BY f.id
                 ORDER BY f.id`
              )
              .all(accountId) as Array<{ detail: string }>
          ).map((r) => r.detail),
          legacyDisplayNameUpdate: (
            db.prepare(`EXPLAIN QUERY PLAN ${CONTACT_DISPLAY_NAME_SQL}`).all(accountId) as Array<{
              detail: string
            }>
          ).map((r) => r.detail)
        }

        const report = {
          messages: TOTAL,
          contacts: verifiedContacts,
          seedMs: mailbox.seedMs,
          optimizeMs: mailbox.optimizeMs,
          before: {
            coldRebuild: { ...beforeCold, sql: beforeColdSql, contactWrites: beforeColdWrites },
            populatedRebuildMedianWallMs: beforePopulatedMedianWall,
            populatedRebuildMaxSliceMs: beforePopulatedMaxSlice,
            populatedRuns: beforePopulatedRuns,
            splitComparison: {
              legacyEmpty: splitLegacyEmpty,
              legacyPopulated: splitLegacyPopulated,
              folderFirstEmpty: splitFolderFirstEmpty,
              folderFirstPopulated: splitFolderFirstPopulated,
              folderFirstWithAcctEmpty: splitFolderFirstWithAcctEmpty,
              folderFirstUidOrderEmpty: splitFolderFirstUidOrderEmpty,
              folderFirstUidOrderPopulated: splitFolderFirstUidOrderPopulated,
              sentScanDateOrderMs,
              sentScanUidOrderMs,
              sentScanUidOrderPlan,
              fastSigMs
            }
          },
          after: {
            coldSlicedBootstrap: {
              ...afterColdSliced,
              result: slicedResult,
              sql: afterColdSql,
              contactWrites: afterColdWrites
            },
            idleReconnect: {
              ...afterIdleReconnect,
              result: idleResult,
              sql: afterIdleSql,
              contactWrites: afterIdleWrites
            },
            inbox20And500Flags: {
              ...afterInboxBatch,
              sql: afterInboxBatchSql,
              contactWrites: afterInboxBatchWrites
            },
            sentResyncEmpty: {
              ...afterSentResyncEmpty,
              contactWrites: afterSentEmptyWrites
            },
            sentResyncOneMsg: {
              ...afterSentResyncOne,
              contactWrites: afterSentOneWrites
            },
            flagOnlyAction: {
              ...afterFlagAction,
              contactWrites: afterFlagActionContactWrites
            },
            inboxArchive5: {
              ...afterInboxArchive,
              contactWrites: afterInboxArchiveWrites
            },
            sentDelete1: {
              ...afterSentDelete,
              contactWrites: afterSentDeleteWrites
            }
          },
          plans
        }

        const outPath =
          process.env.NOCTUA_PERF_OUT ??
          join(process.cwd(), 'test', 'local', 'out', `contact-stats-${TOTAL}-profile.json`)
        mkdirSync(dirname(outPath), { recursive: true })
        writeFileSync(outPath, JSON.stringify(report, null, 2))
        console.log('\n=== 50k Contact Stats Before/After Profile ===')
        console.log(JSON.stringify(report, null, 2))

        // Hard assertions on the 50k matched gate (100k runs as stress check)
        expect(verifiedContacts).toBeGreaterThan(35_000)
        if (TOTAL <= 50_000) {
          expect(afterColdSliced.maxSliceMs).toBeLessThan(50)
          expect(afterColdSliced.slicesOver50Ms).toBe(0)
          expect(afterIdleReconnect.maxSliceMs).toBeLessThan(50)
          expect(afterInboxBatch.maxSliceMs).toBeLessThan(50)
          expect(afterSentResyncEmpty.maxSliceMs).toBeLessThan(50)
          expect(afterSentResyncOne.maxSliceMs).toBeLessThan(50)
          expect(afterInboxArchive.maxSliceMs).toBeLessThan(50)
          expect(afterSentDelete.maxSliceMs).toBeLessThan(50)
        }
        expect(afterIdleWrites).toBe(0)
        expect(afterSentEmptyWrites).toBe(0)
        expect(afterFlagActionContactWrites).toBe(0)
      } finally {
        mailbox.close()
      }
    },
    10 * 60_000
  )
})
