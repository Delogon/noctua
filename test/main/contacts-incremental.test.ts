import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import type { FetchMessageObject } from 'imapflow'
import { closeTestDb, createTestDb, makeEnvelope, seedAccount, seedFolder } from '../helpers/db'
import { upsertEnvelope } from '@main/mail/ingest'
import { loadVecExtension, openEncrypted } from '@main/db/encryption'
import { runMigrations } from '@main/db/migrate'
import {
  CONTACT_INBOX_REBUILD_SQL,
  CONTACT_SENT_REBUILD_SQL,
  ensureContactStatsSynced,
  markContactStatsCleanIfEmpty,
  markContactStatsDirty,
  preferredAccountForContact,
  rebuildContactStats,
  rebuildContactStatsSliced,
  reconcileContactStatsDelta,
  recordSentContacts,
  suggestContacts
} from '@main/db/repos/contacts'
import { optimizeDb } from '@main/db/optimize'
import { AccountSyncer } from '@main/sync/account-syncer'
import { syncEngine } from '@main/sync/engine'
import { resetFolderForUidValidity } from '@main/sync/uidvalidity'
import type { AccountRow } from '@main/auth/providers'

interface StatRow {
  account_id: number
  addr: string
  sent_count: number
  received_count: number
  last_interaction: number | null
  display_name: string | null
}

function readAllContactStats(db: Database.Database, accountId?: number): StatRow[] {
  const sql =
    accountId !== undefined
      ? `SELECT account_id, addr, sent_count, received_count, last_interaction, display_name
         FROM contact_stats WHERE account_id = ? ORDER BY account_id, addr`
      : `SELECT account_id, addr, sent_count, received_count, last_interaction, display_name
         FROM contact_stats ORDER BY account_id, addr`
  return (
    accountId !== undefined ? db.prepare(sql).all(accountId) : db.prepare(sql).all()
  ) as StatRow[]
}

/**
 * Compares the current contact_stats rows for every given account against a
 * fresh authoritative `rebuildContactStats` executed inside a rolled-back SAVEPOINT.
 */
function assertMatchesFreshRebuild(db: Database.Database, accountIds: number[]): void {
  const actual = readAllContactStats(db)
  let expected: StatRow[] = []
  db.exec('SAVEPOINT ref_check')
  try {
    for (const accountId of accountIds) rebuildContactStats(db, accountId)
    expected = readAllContactStats(db)
  } finally {
    db.exec('ROLLBACK TO ref_check; RELEASE ref_check')
  }
  expect(actual).toEqual(expected)
}

function makeImapMsg(opts: {
  uid: number
  fromAddr?: string | null
  fromName?: string | null
  to?: Array<{ name?: string; address?: string }>
  date?: number | null
  internalDate?: number | null
  subject?: string
  messageId?: string
}): FetchMessageObject {
  return {
    uid: opts.uid,
    flags: new Set<string>(),
    size: 256,
    internalDate: opts.internalDate ? new Date(opts.internalDate) : undefined,
    envelope: {
      messageId: opts.messageId ?? `<imap-${opts.uid}@test>`,
      subject: opts.subject ?? `Subject ${opts.uid}`,
      date: opts.date !== null && opts.date !== undefined ? new Date(opts.date) : undefined,
      from:
        opts.fromAddr !== null && opts.fromAddr !== undefined
          ? [{ address: opts.fromAddr, name: opts.fromName ?? undefined }]
          : [],
      to: opts.to ?? [],
      cc: [],
      replyTo: []
    }
  } as unknown as FetchMessageObject
}

function createSyncer(db: Database.Database, accountId: number): AccountSyncer {
  const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as AccountRow
  return new AccountSyncer(db, account, async () => ({ user: account.email, pass: 'secret' }), {
    onState: () => {},
    onMessagesChanged: () => {}
  })
}

describe('incremental and sliced contact_stats reconciliation', () => {
  let db: Database.Database
  let accountId: number
  let inbox: number
  let sent: number
  let archive: number
  let junk: number

  beforeEach(() => {
    db = createTestDb()
    accountId = seedAccount(db, { email: 'owner@test.de' })
    inbox = seedFolder(db, accountId, '\\Inbox', 'INBOX')
    sent = seedFolder(db, accountId, '\\Sent', 'Sent')
    archive = seedFolder(db, accountId, '\\Archive', 'Archive')
    junk = seedFolder(db, accountId, '\\Junk', 'Junk')
    syncEngine.init(db, () => {})
  })

  afterEach(() => {
    closeTestDb(db)
  })

  it('matches fresh rebuild across merged Sent/Inbox, normalization, duplicate recipients, and display-name ties', async () => {
    // Mixed casing, duplicate recipients in one Sent message, display-name count/recency/alphabetical ties
    upsertEnvelope(
      db,
      accountId,
      sent,
      makeEnvelope({
        uid: 1,
        messageId: '<s1@test>',
        fromAddr: 'owner@test.de',
        fromName: 'Owner',
        to: [
          { name: 'Alice', address: 'Alice@Firma.DE' },
          { name: 'Alice Again', address: 'ALICE@firma.de' },
          { name: 'Carla', address: 'carla@firma.de' }
        ],
        date: 1_700_000_000_000
      })
    )
    upsertEnvelope(
      db,
      accountId,
      inbox,
      makeEnvelope({
        uid: 2,
        messageId: '<i1@test>',
        fromAddr: 'ALICE@FIRMA.DE',
        fromName: 'Alice A.',
        date: 1_700_000_100_000
      })
    )
    upsertEnvelope(
      db,
      accountId,
      inbox,
      makeEnvelope({
        uid: 3,
        messageId: '<i2@test>',
        fromAddr: 'alice@firma.de',
        fromName: 'Alice Ammann',
        date: 1_700_000_200_000
      })
    )
    // Exact count + timestamp tie → binary alphabetical ('Alpha' < 'Beta')
    upsertEnvelope(
      db,
      accountId,
      inbox,
      makeEnvelope({
        uid: 4,
        messageId: '<i3@test>',
        fromAddr: 'tie@example.org',
        fromName: 'Beta',
        date: 1_700_000_500_000
      })
    )
    upsertEnvelope(
      db,
      accountId,
      inbox,
      makeEnvelope({
        uid: 5,
        messageId: '<i4@test>',
        fromAddr: 'tie@example.org',
        fromName: 'Alpha',
        date: 1_700_000_500_000
      })
    )
    // date=null falls back to internalDate for display-name recency tie
    upsertEnvelope(
      db,
      accountId,
      inbox,
      makeEnvelope({
        uid: 6,
        messageId: '<i5@test>',
        fromAddr: 'fallback@example.org',
        fromName: 'Older',
        date: null,
        internalDate: 1_700_000_100_000
      })
    )
    upsertEnvelope(
      db,
      accountId,
      inbox,
      makeEnvelope({
        uid: 7,
        messageId: '<i6@test>',
        fromAddr: 'fallback@example.org',
        fromName: 'Newer',
        date: null,
        internalDate: 1_700_000_900_000
      })
    )
    // Empty string display name is non-null, Archive message participates in display_name
    upsertEnvelope(
      db,
      accountId,
      archive,
      makeEnvelope({
        uid: 8,
        messageId: '<a1@test>',
        fromAddr: 'carla@firma.de',
        fromName: 'Carla Archive',
        date: 1_700_000_300_000
      })
    )

    const res = await ensureContactStatsSynced(db, accountId)
    expect(res.mode).toBe('sliced')
    expect(res.rebuilt).toBe(true)
    assertMatchesFreshRebuild(db, [accountId])

    // Second call with no changes must be a zero-write no-op
    const noop = await ensureContactStatsSynced(db, accountId)
    expect(noop).toEqual({ mode: 'noop', rebuilt: false, slices: 0, rowsWritten: 0 })
  })

  it('preserves multi-account display_name ranking and preferredAccountForContact', async () => {
    const account2 = seedAccount(db, { email: 'work@test.de' })
    const inbox2 = seedFolder(db, account2, '\\Inbox', 'INBOX')
    const sent2 = seedFolder(db, account2, '\\Sent', 'Sent')

    markContactStatsCleanIfEmpty(db, accountId)
    markContactStatsCleanIfEmpty(db, account2)

    const syncer1 = createSyncer(db, accountId)
    const syncer2 = createSyncer(db, account2)

    // Account 1 receives 1× 'Short' and sends at t=1000
    ;(
      syncer1 as unknown as { ingestBatch: (f: unknown, m: FetchMessageObject[]) => string[] }
    ).ingestBatch({ id: inbox, special_use: '\\Inbox' }, [
      makeImapMsg({ uid: 1, fromAddr: 'shared@example.org', fromName: 'Short', date: 1000 })
    ])
    ;(
      syncer1 as unknown as { ingestBatch: (f: unknown, m: FetchMessageObject[]) => string[] }
    ).ingestBatch({ id: sent, special_use: '\\Sent' }, [
      makeImapMsg({
        uid: 2,
        fromAddr: 'owner@test.de',
        to: [{ address: 'shared@example.org' }],
        date: 2000
      })
    ])
    expect(preferredAccountForContact(db, 'SHARED@example.org')).toBe(accountId)

    // Account 2 receives 2× 'Full Name' and sends more recently at t=5000
    ;(
      syncer2 as unknown as { ingestBatch: (f: unknown, m: FetchMessageObject[]) => string[] }
    ).ingestBatch({ id: inbox2, special_use: '\\Inbox' }, [
      makeImapMsg({ uid: 1, fromAddr: 'shared@example.org', fromName: 'Full Name', date: 3000 }),
      makeImapMsg({ uid: 2, fromAddr: 'shared@example.org', fromName: 'Full Name', date: 4000 })
    ])
    ;(
      syncer2 as unknown as { ingestBatch: (f: unknown, m: FetchMessageObject[]) => string[] }
    ).ingestBatch({ id: sent2, special_use: '\\Sent' }, [
      makeImapMsg({
        uid: 3,
        fromAddr: 'work@test.de',
        to: [{ address: 'shared@example.org' }],
        date: 5000
      })
    ])

    // Cross-account display_name updated immediately on BOTH accounts
    assertMatchesFreshRebuild(db, [accountId, account2])
    expect(preferredAccountForContact(db, 'Shared <shared@example.org>')).toBe(account2)

    // Both accounts remain clean no-ops on reconnect
    expect((await ensureContactStatsSynced(db, accountId)).mode).toBe('noop')
    expect((await ensureContactStatsSynced(db, account2)).mode).toBe('noop')

    // Multi-account sliced rebuild also matches reference exactly
    await rebuildContactStatsSliced(db, accountId)
    await rebuildContactStatsSliced(db, account2)
    assertMatchesFreshRebuild(db, [accountId, account2])
  })

  it('handles duplicated/retried envelopes idempotently and updates on modified retries', async () => {
    markContactStatsCleanIfEmpty(db, accountId)
    const syncer = createSyncer(db, accountId)
    const ingestBatch = (
      syncer as unknown as { ingestBatch: (f: unknown, m: FetchMessageObject[]) => string[] }
    ).ingestBatch.bind(syncer)

    const msg1 = makeImapMsg({
      uid: 10,
      fromAddr: 'retry@example.org',
      fromName: 'Initial Name',
      date: 10_000
    })
    ingestBatch({ id: inbox, special_use: '\\Inbox' }, [msg1])
    // Exact duplicate retry → no double-count
    ingestBatch({ id: inbox, special_use: '\\Inbox' }, [msg1])
    assertMatchesFreshRebuild(db, [accountId])

    // Modified retry changes sender address, name, and date
    const modified = makeImapMsg({
      uid: 10,
      fromAddr: 'changed@example.org',
      fromName: 'Changed Name',
      date: 5_000
    })
    ingestBatch({ id: inbox, special_use: '\\Inbox' }, [modified])
    assertMatchesFreshRebuild(db, [accountId])
    expect(
      db.prepare('SELECT 1 FROM contact_stats WHERE addr = ?').get('retry@example.org')
    ).toBeUndefined()
    expect((await ensureContactStatsSynced(db, accountId)).mode).toBe('noop')
  })

  it('reconciles deletions, moves (applyAction), and expunges accurately while skipping flag-only ops', async () => {
    markContactStatsCleanIfEmpty(db, accountId)
    const syncer = createSyncer(db, accountId)
    const ingestBatch = (
      syncer as unknown as { ingestBatch: (f: unknown, m: FetchMessageObject[]) => string[] }
    ).ingestBatch.bind(syncer)
    const deleteVanished = (
      syncer as unknown as { deleteVanishedMessages: (f: unknown, uids: number[]) => void }
    ).deleteVanishedMessages.bind(syncer)

    // Alice has 1 Sent (t=1000) and 2 Inbox (t=2000, t=3000) → last_interaction = 3000
    ingestBatch({ id: sent, special_use: '\\Sent' }, [
      makeImapMsg({
        uid: 1,
        fromAddr: 'owner@test.de',
        to: [{ address: 'alice@firma.de' }, { address: 'onlysent@firma.de' }],
        date: 1000
      })
    ])
    ingestBatch({ id: inbox, special_use: '\\Inbox' }, [
      makeImapMsg({ uid: 10, fromAddr: 'alice@firma.de', fromName: 'Alice Old', date: 2000 }),
      makeImapMsg({ uid: 11, fromAddr: 'alice@firma.de', fromName: 'Alice New', date: 3000 }),
      makeImapMsg({ uid: 12, fromAddr: 'spammer@bad.example', fromName: 'Spammer', date: 4000 })
    ])
    assertMatchesFreshRebuild(db, [accountId])

    const msgId = (folderId: number, uid: number): number =>
      (
        db
          .prepare('SELECT id FROM messages WHERE folder_id = ? AND uid = ?')
          .get(folderId, uid) as { id: number }
      ).id

    // Flag-only actions must not break state or trigger contact changes
    const statsBeforeFlags = readAllContactStats(db, accountId)
    syncEngine.applyAction([msgId(inbox, 11)], 'markRead')
    syncEngine.applyAction([msgId(inbox, 11)], 'flag')
    expect(readAllContactStats(db, accountId)).toEqual(statsBeforeFlags)

    // Archive/delete the newest Inbox message (t=3000) → last_interaction MUST drop from 3000 to 2000!
    syncEngine.applyAction([msgId(inbox, 11)], 'archive')
    assertMatchesFreshRebuild(db, [accountId])
    const aliceAfterFirstDelete = db
      .prepare(
        'SELECT sent_count, received_count, last_interaction, display_name FROM contact_stats WHERE addr = ?'
      )
      .get('alice@firma.de')
    expect(aliceAfterFirstDelete).toEqual({
      sent_count: 1,
      received_count: 1,
      last_interaction: 2000,
      display_name: 'Alice Old'
    })

    // Delete the remaining Inbox message (t=2000) via spam → last_interaction MUST drop to Sent t=1000!
    syncEngine.applyAction([msgId(inbox, 10)], 'spam')
    assertMatchesFreshRebuild(db, [accountId])
    expect(
      db
        .prepare(
          'SELECT sent_count, received_count, last_interaction, display_name FROM contact_stats WHERE addr = ?'
        )
        .get('alice@firma.de')
    ).toEqual({
      sent_count: 1,
      received_count: 0,
      last_interaction: 1000,
      display_name: null
    })

    // Expunge the Sent message → both alice and onlysent must vanish completely from contact_stats
    deleteVanished({ id: sent, special_use: '\\Sent' }, [1])
    assertMatchesFreshRebuild(db, [accountId])
    expect(
      db.prepare('SELECT 1 FROM contact_stats WHERE addr = ?').get('alice@firma.de')
    ).toBeUndefined()
    expect(
      db.prepare('SELECT 1 FROM contact_stats WHERE addr = ?').get('onlysent@firma.de')
    ).toBeUndefined()

    // Delete the last Inbox message via delete action
    syncEngine.applyAction([msgId(inbox, 12)], 'delete')
    assertMatchesFreshRebuild(db, [accountId])
    expect(readAllContactStats(db, accountId)).toEqual([])
    expect((await ensureContactStatsSynced(db, accountId)).mode).toBe('noop')
  })

  it('preserves SMTP immediate history before Sent sync and reconciles without double-counting once Sent syncs', async () => {
    markContactStatsCleanIfEmpty(db, accountId)
    const syncer = createSyncer(db, accountId)
    const ingestBatch = (
      syncer as unknown as { ingestBatch: (f: unknown, m: FetchMessageObject[]) => string[] }
    ).ingestBatch.bind(syncer)

    // 1) SMTP send records To + Cc immediately
    recordSentContacts(
      db,
      accountId,
      ['Carla <carla@firma.de>', 'ccperson@firma.de'],
      1_800_000_000_000
    )
    expect(preferredAccountForContact(db, 'carla@firma.de')).toBe(accountId)
    expect(suggestContacts(db, 'ccperson', 5).map((c) => c.addr)).toContain('ccperson@firma.de')

    // 2) Targeted Sent sync returns 0 new messages (server hasn't appended yet):
    //    ensureContactStatsSynced is a no-op and immediate SMTP history is preserved!
    expect((await ensureContactStatsSynced(db, accountId)).mode).toBe('noop')
    expect(
      db
        .prepare('SELECT sent_count, last_interaction FROM contact_stats WHERE addr = ?')
        .get('carla@firma.de')
    ).toEqual({ sent_count: 1, last_interaction: 1_800_000_000_000 })

    // 3) Server appends Sent copy → ingestBatch ingests 1 Sent message (to: carla)
    //    Must reconcile to sent_count=1 (NOT 2!) and match fresh rebuild exactly (including draining optimistic cc).
    ingestBatch({ id: sent, special_use: '\\Sent' }, [
      makeImapMsg({
        uid: 50,
        fromAddr: 'owner@test.de',
        to: [{ address: 'carla@firma.de' }],
        date: 1_800_000_005_000
      })
    ])
    assertMatchesFreshRebuild(db, [accountId])
    expect(
      db
        .prepare('SELECT sent_count, last_interaction FROM contact_stats WHERE addr = ?')
        .get('carla@firma.de')
    ).toEqual({ sent_count: 1, last_interaction: 1_800_000_005_000 })
  })

  it('recovers cleanly after UIDVALIDITY reset, simulated partial sync/crash, and out-of-band DB drift', async () => {
    markContactStatsCleanIfEmpty(db, accountId)
    const syncer = createSyncer(db, accountId)
    const ingestBatch = (
      syncer as unknown as { ingestBatch: (f: unknown, m: FetchMessageObject[]) => string[] }
    ).ingestBatch.bind(syncer)

    ingestBatch({ id: inbox, special_use: '\\Inbox' }, [
      makeImapMsg({ uid: 1, fromAddr: 'a@example.org', fromName: 'Alice', date: 1000 }),
      makeImapMsg({ uid: 2, fromAddr: 'b@example.org', fromName: 'Bob', date: 2000 })
    ])
    assertMatchesFreshRebuild(db, [accountId])

    // 1) UIDVALIDITY reset marks account dirty atomically inside the reset transaction
    resetFolderForUidValidity(db, inbox, 999)
    // Re-ingest only one message after reset (partial sync / different mailbox state)
    ingestBatch({ id: inbox, special_use: '\\Inbox' }, [
      makeImapMsg({ uid: 1, fromAddr: 'a@example.org', fromName: 'Alice', date: 1000 })
    ])
    const afterReset = await ensureContactStatsSynced(db, accountId)
    expect(afterReset.mode).toBe('sliced')
    assertMatchesFreshRebuild(db, [accountId])

    // 2) Simulated crash mid-rebuild (persisted complete=false) recovers on restart
    markContactStatsDirty(db, accountId)
    db.prepare(`DELETE FROM contact_stats WHERE account_id = ?`).run(accountId)
    const recovered = await ensureContactStatsSynced(db, accountId)
    expect(recovered.mode).toBe('sliced')
    assertMatchesFreshRebuild(db, [accountId])

    // 3) Out-of-band direct insert into messages is detected by signature mismatch
    upsertEnvelope(
      db,
      accountId,
      inbox,
      makeEnvelope({
        uid: 99,
        messageId: '<oob@test>',
        fromAddr: 'oob@example.org',
        fromName: 'OOB'
      })
    )
    const afterOob = await ensureContactStatsSynced(db, accountId)
    expect(afterOob.mode).toBe('sliced')
    assertMatchesFreshRebuild(db, [accountId])
  })

  it('preserves transactional atomicity and parity on an encrypted SQLCipher WAL database on disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'noctua-contacts-enc-'))
    const encDb = openEncrypted(join(dir, 'test.sqlite'), randomBytes(32).toString('hex'))
    try {
      loadVecExtension(encDb)
      encDb.pragma('journal_mode = WAL')
      encDb.pragma('foreign_keys = ON')
      runMigrations(encDb)

      const acc = seedAccount(encDb, { email: 'enc@test.de' })
      const encInbox = seedFolder(encDb, acc, '\\Inbox', 'INBOX')
      const encSent = seedFolder(encDb, acc, '\\Sent', 'Sent')
      markContactStatsCleanIfEmpty(encDb, acc)

      // Failed outer transaction must roll back BOTH messages and contact_stats atomically
      expect(() =>
        encDb.transaction(() => {
          upsertEnvelope(
            encDb,
            acc,
            encInbox,
            makeEnvelope({
              uid: 1,
              messageId: '<rb@test>',
              fromAddr: 'rolled@back.de',
              fromName: 'RB'
            })
          )
          reconcileContactStatsDelta(encDb, acc, {
            inboxAddrs: ['rolled@back.de'],
            displayNameAddrs: ['rolled@back.de']
          })
          throw new Error('simulated crash before commit')
        })()
      ).toThrow('simulated crash before commit')
      expect(readAllContactStats(encDb, acc)).toEqual([])

      // Committed incremental writes + sliced recovery match reference rebuild
      upsertEnvelope(
        encDb,
        acc,
        encSent,
        makeEnvelope({
          uid: 1,
          messageId: '<es1@test>',
          fromAddr: 'enc@test.de',
          to: [{ name: 'Dana', address: 'dana@secure.de' }],
          date: 5000
        })
      )
      upsertEnvelope(
        encDb,
        acc,
        encInbox,
        makeEnvelope({
          uid: 2,
          messageId: '<ei1@test>',
          fromAddr: 'dana@secure.de',
          fromName: 'Dana Secure',
          date: 6000
        })
      )
      const res = await ensureContactStatsSynced(encDb, acc)
      expect(res.mode).toBe('sliced')
      assertMatchesFreshRebuild(encDb, [acc])
      expect((await ensureContactStatsSynced(encDb, acc)).mode).toBe('noop')
    } finally {
      encDb.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('AccountSyncer reconnect and resyncSpecialUse avoid redundant rebuilds when nothing relevant changed', async () => {
    markContactStatsCleanIfEmpty(db, accountId)
    const syncer = createSyncer(db, accountId)
    const ingestBatch = (
      syncer as unknown as { ingestBatch: (f: unknown, m: FetchMessageObject[]) => string[] }
    ).ingestBatch.bind(syncer)

    ingestBatch({ id: inbox, special_use: '\\Inbox' }, [
      makeImapMsg({ uid: 1, fromAddr: 'alice@firma.de', fromName: 'Alice', date: 1000 })
    ])
    ingestBatch({ id: sent, special_use: '\\Sent' }, [
      makeImapMsg({
        uid: 1,
        fromAddr: 'owner@test.de',
        to: [{ address: 'carla@firma.de' }],
        date: 2000
      })
    ])

    // Attach a mock IMAP client with empty incremental sync on \Sent
    let contactStatsWrites = 0
    const origPrepare = db.prepare.bind(db)
    db.prepare = ((sql: string) => {
      const stmt = origPrepare(sql)
      if (/^\s*(?:INSERT|UPDATE|DELETE)\s+.*contact_stats/i.test(sql)) {
        const origRun = stmt.run.bind(stmt)
        stmt.run = ((...args: unknown[]) => {
          contactStatsWrites += 1
          return origRun(...args)
        }) as typeof stmt.run
      }
      return stmt
    }) as typeof db.prepare

    const sentFolderRow = db.prepare('SELECT * FROM folders WHERE id = ?').get(sent) as {
      id: number
      path: string
      special_use: string
      uidvalidity: number | null
      uidnext: number | null
      sync_mode: string
      envelope_backfill_since: number | null
      body_backfill_since: number | null
    }
    db.prepare(
      'UPDATE folders SET uidvalidity = 1, uidnext = 2, envelope_backfill_since = 0 WHERE id = ?'
    ).run(sent)
    sentFolderRow.uidvalidity = 1
    sentFolderRow.uidnext = 2
    sentFolderRow.envelope_backfill_since = 0

    const mockCmd = {
      usable: true,
      mailbox: { uidValidity: 1n, uidNext: 2 },
      getMailboxLock: async () => ({ release: () => {} }),
      fetch: async function* (_range: string, opts: { envelope?: boolean }) {
        if (opts.envelope) return // 0 new messages
        // Flag resync returns existing uid 1 with same flags
        yield { uid: 1, flags: new Set<string>() }
      }
    }
    ;(syncer as unknown as { cmd: unknown; folders: unknown[] }).cmd = mockCmd
    ;(syncer as unknown as { cmd: unknown; folders: unknown[] }).folders = [sentFolderRow]

    // Targeted Sent sync with 0 new messages → 0 contact_stats writes!
    await syncer.resyncSpecialUse('\\Sent')
    expect(contactStatsWrites).toBe(0)

    // Reconnect ensureContactStatsSynced with 0 changes → 0 contact_stats writes!
    const reconnect = await ensureContactStatsSynced(db, accountId)
    expect(reconnect.mode).toBe('noop')
    expect(contactStatsWrites).toBe(0)

    // Verify junk/archive ingest only touches display_name if sender exists in contact_stats
    ingestBatch({ id: junk, special_use: '\\Junk' }, [
      makeImapMsg({ uid: 1, fromAddr: 'unknown-junk@example.org', fromName: 'Junk', date: 3000 })
    ])
    expect(contactStatsWrites).toBe(0)
    assertMatchesFreshRebuild(db, [accountId])
  })

  it('reconciles concurrent mutations interleaved during multi-slice rebuildContactStatsSliced', async () => {
    // Seed 4,200 messages so rebuildContactStatsSliced yields across multiple 4,000-row read slices
    db.transaction(() => {
      for (let i = 1; i <= 4_200; i++) {
        upsertEnvelope(
          db,
          accountId,
          inbox,
          makeEnvelope({
            uid: i,
            messageId: `<bulk-${i}@test>`,
            fromAddr: `bulk${i % 300}@example.org`,
            fromName: `Bulk ${i % 300}`,
            date: 1_700_000_000_000 + i * 1_000
          })
        )
      }
    })()

    const rebuildPromise = rebuildContactStatsSliced(db, accountId)
    // Interleave a live Inbox delete and an optimistic SMTP send while the rebuild is yielding
    const targetId = (
      db.prepare('SELECT id FROM messages WHERE folder_id = ? AND uid = 1').get(inbox) as {
        id: number
      }
    ).id
    syncEngine.applyAction([targetId], 'delete')
    recordSentContacts(db, accountId, ['live-send@example.org'], 1_900_000_000_000)

    const result = await rebuildPromise
    expect(result.mode).toBe('sliced')
    expect(result.slices).toBeGreaterThan(2)

    // Optimistic live send survived the concurrent sliced rebuild
    expect(
      db
        .prepare('SELECT sent_count, last_interaction FROM contact_stats WHERE addr = ?')
        .get('live-send@example.org')
    ).toEqual({ sent_count: 1, last_interaction: 1_900_000_000_000 })

    // Reconciling Sent after removing the optimistic entry matches fresh rebuild 100%
    reconcileContactStatsDelta(db, accountId, { drainOptimisticSent: true })
    assertMatchesFreshRebuild(db, [accountId])
  })

  it('preserves CardDAV suggestion merging after incremental contact_stats updates', () => {
    markContactStatsCleanIfEmpty(db, accountId)
    const syncer = createSyncer(db, accountId)
    const ingestBatch = (
      syncer as unknown as { ingestBatch: (f: unknown, m: FetchMessageObject[]) => string[] }
    ).ingestBatch.bind(syncer)

    ingestBatch({ id: sent, special_use: '\\Sent' }, [
      makeImapMsg({
        uid: 1,
        fromAddr: 'owner@test.de',
        to: [{ address: 'alice@firma.de' }],
        date: 1_800_000_000_000
      })
    ])

    // Seed an enabled CardDAV address book with a display name for alice and an extra contact
    const calAccountId = Number(
      db
        .prepare(
          `INSERT INTO cal_accounts (name, server_url, home_url, username, mail_account_id, created_at)
           VALUES ('Test DAV', 'https://dav.test/', 'https://dav.test/home/', 'owner@test.de', ?, 1)`
        )
        .run(accountId).lastInsertRowid
    )
    db.prepare(
      `INSERT INTO contacts_accounts (account_id, enabled, home_url) VALUES (?, 1, 'https://dav.test/')`
    ).run(calAccountId)
    const bookId = Number(
      db
        .prepare(
          `INSERT INTO addressbooks (account_id, url, display_name, enabled)
           VALUES (?, 'https://dav.test/book/', 'Contacts', 1)`
        )
        .run(calAccountId).lastInsertRowid
    )
    const c1 = Number(
      db
        .prepare(
          `INSERT INTO dav_contacts (addressbook_id, href, uid, full_name, emails, phones, search_text, updated_at)
           VALUES (?, '/a.vcf', 'u1', 'Alice CardDAV', '[{"value":"alice@firma.de","pref":true}]', '[]', 'alice carddav', 1)`
        )
        .run(bookId).lastInsertRowid
    )
    db.prepare(
      `INSERT INTO dav_contact_emails (contact_id, email, pref) VALUES (?, 'alice@firma.de', 1)`
    ).run(c1)
    const c2 = Number(
      db
        .prepare(
          `INSERT INTO dav_contacts (addressbook_id, href, uid, full_name, emails, phones, search_text, updated_at)
           VALUES (?, '/b.vcf', 'u2', 'Alina CardDAV', '[{"value":"alina@firma.de","pref":true}]', '[]', 'alina carddav', 1)`
        )
        .run(bookId).lastInsertRowid
    )
    db.prepare(
      `INSERT INTO dav_contact_emails (contact_id, email, pref) VALUES (?, 'alina@firma.de', 1)`
    ).run(c2)

    const suggestions = suggestContacts(db, 'ali', 5)
    expect(suggestions).toEqual([
      { addr: 'alice@firma.de', name: 'Alice CardDAV' },
      { addr: 'alina@firma.de', name: 'Alina CardDAV' }
    ])
  })

  it('pins rebuild Sent/Inbox queries to folder-first sequential uid index even with 100k sqlite_stat1', () => {
    optimizeDb(db, true)
    // Simulate 100k-scale statistics that previously caused SQLite to flip the Inbox
    // query to `SCAN m USING INDEX idx_msg_from_addr_lower`.
    db.exec(`DELETE FROM sqlite_stat1 WHERE tbl = 'messages'`)
    const insertStat = db.prepare(
      `INSERT INTO sqlite_stat1 (tbl, idx, stat) VALUES ('messages', ?, ?)`
    )
    insertStat.run('idx_msg_from_addr_lower', '100000 1 1')
    insertStat.run('idx_msg_inbox', '100000 100000 25000 1')
    insertStat.run('idx_msg_folder_date', '100000 25000 1')
    insertStat.run('sqlite_autoindex_messages_1', '100000 25000 1')
    db.exec('ANALYZE sqlite_schema')

    const explain = (sql: string): string =>
      (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(accountId) as Array<{ detail: string }>)
        .map((row) => row.detail)
        .join('\n')

    const inboxPlan = explain(CONTACT_INBOX_REBUILD_SQL)
    expect(inboxPlan).toMatch(
      /SEARCH m USING INDEX sqlite_autoindex_messages_1 \(folder_id=\? AND uid>\?\)/
    )
    expect(inboxPlan).not.toMatch(/SCAN m USING INDEX idx_msg_from_addr_lower/)

    const sentPlan = explain(CONTACT_SENT_REBUILD_SQL)
    expect(sentPlan).toMatch(
      /SEARCH m USING INDEX sqlite_autoindex_messages_1 \(folder_id=\? AND uid>\?\)/
    )
  })
})
