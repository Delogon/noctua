import { afterEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import {
  buildFtsMatch,
  embeddedCountSql,
  queryTerms,
  searchMetaSql,
  searchRowsSql,
  searchSemantic,
  semanticIndexStatus
} from '@main/search/semantic'
import {
  SENDER_SCAN_SQL,
  fuzzySenderMatches,
  fuzzySenderMessageIds,
  fuzzySenderMessageIdsAsync,
  normalizeToken
} from '@main/search/fuzzy-sender'
import { foldSharpS } from '@main/search/fold'
import { optimizeDb } from '@main/db/optimize'
import { closeTestDb, createTestDb, seedAccount, seedFolder } from '../helpers/db'

interface MailSpec {
  id?: number
  accountId: number
  folderId: number
  uid: number
  threadKey: string
  subject: string
  body: string
  html?: string | null
  fromName?: string | null
  fromAddr?: string
  draft?: boolean
  date?: number | null
  internalDate?: number | null
  skipFts?: boolean
}

function insertMail(db: Database.Database, spec: MailSpec): number {
  const fromAddr = spec.fromAddr ?? 'sender@example.org'
  const fromName = spec.fromName === undefined ? 'Absender' : spec.fromName
  const date = spec.date === undefined ? 1_720_000_000_000 + spec.uid * 1000 : spec.date
  const internalDate = spec.internalDate === undefined ? date : spec.internalDate
  const columns =
    spec.id !== undefined
      ? 'id, account_id, folder_id, uid, message_id, thread_key, subject, from_addr, from_name, to_json, cc_json, date, internal_date, draft, snippet, body_state'
      : 'account_id, folder_id, uid, message_id, thread_key, subject, from_addr, from_name, to_json, cc_json, date, internal_date, draft, snippet, body_state'
  const placeholders =
    spec.id !== undefined
      ? "?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?, ?, ?, ?, 'full'"
      : "?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?, ?, ?, ?, 'full'"
  const params = [
    ...(spec.id !== undefined ? [spec.id] : []),
    spec.accountId,
    spec.folderId,
    spec.uid,
    `<m-${spec.uid}-${spec.threadKey}@test>`,
    spec.threadKey,
    spec.subject,
    fromAddr,
    fromName,
    date,
    internalDate,
    spec.draft ? 1 : 0,
    spec.body.slice(0, 160)
  ]
  const res = db
    .prepare(`INSERT INTO messages (${columns}) VALUES (${placeholders})`)
    .run(...params)
  const messageId = Number(res.lastInsertRowid)
  db.prepare('INSERT INTO message_bodies (message_id, text_plain, html_raw) VALUES (?, ?, ?)').run(
    messageId,
    spec.html ? null : spec.body,
    spec.html ?? null
  )
  if (!spec.skipFts) {
    db.prepare(
      `INSERT INTO messages_fts (rowid, subject, sender, recipients, body)
       VALUES (?, ?, ?, '', ?)`
    ).run(
      messageId,
      foldSharpS(spec.subject),
      foldSharpS(`${fromName ?? ''} ${fromAddr}`.trim()),
      foldSharpS(spec.body)
    )
  }
  return messageId
}

/** Reference single-SQL FTS query (the pre-optimization behavior). */
function legacyFtsIds(
  db: Database.Database,
  query: string,
  limit: number,
  accountId?: number
): number[] {
  const match = buildFtsMatch(query)
  if (!match) return []
  return (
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
           AND (? IS NULL OR m.account_id = ?)
         ORDER BY bm25(messages_fts, 8.0, 4.0, 1.5, 1.0),
                  coalesce(m.date, m.internal_date, 0) DESC
         LIMIT ?`
      )
      .all(match, accountId ?? null, accountId ?? null, limit) as Array<{ messageId: number }>
  ).map((r) => r.messageId)
}

function explain(db: Database.Database, sql: string, ...args: unknown[]): string {
  return (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as Array<{ detail: string }>)
    .map((r) => r.detail)
    .join('\n')
}

describe('search optimization parity, plans, and concurrency', () => {
  let db: Database.Database
  afterEach(() => {
    vi.restoreAllMocks()
    if (db) closeTestDb(db)
  })

  it('matches legacy BM25 + date tie-break ordering across multi-term, ties, drafts, spam/trash, and account scope', async () => {
    db = createTestDb()
    const acc1 = seedAccount(db, { email: 'a1@example.org' })
    const acc2 = seedAccount(db, { email: 'a2@example.org' })
    const inbox1 = seedFolder(db, acc1, '\\Inbox', 'INBOX')
    const junk1 = seedFolder(db, acc1, '\\Junk', 'Junk')
    const trash1 = seedFolder(db, acc1, '\\Trash', 'Trash')
    const papierkorb1 = seedFolder(db, acc1, null, 'Papierkorb')
    const entwuerfe1 = seedFolder(db, acc1, null, 'Entwürfe')
    const inbox2 = seedFolder(db, acc2, '\\Inbox', 'INBOX')

    // Distinct BM25 scores + exact BM25 ties (identical subject/body, different dates)
    for (let i = 0; i < 40; i++) {
      insertMail(db, {
        accountId: acc1,
        folderId: inbox1,
        uid: i + 1,
        threadKey: `t-${i}`,
        subject: i % 3 === 0 ? 'Rechnung Meeting' : i % 2 === 0 ? 'Rechnung' : 'Meeting',
        body:
          i % 4 === 0
            ? 'Rechnung und Meeting für das Projekt nächste Woche.'
            : 'Bitte prüfen Sie die Rechnung oder das Meeting.',
        date: 1_720_000_000_000 + (i % 7) * 86_400_000 + i
      })
    }
    // Identical subject & body with date=null falling back to internal_date
    insertMail(db, {
      accountId: acc1,
      folderId: inbox1,
      uid: 201,
      threadKey: 'tie-old',
      subject: 'Exakt Gleich Rechnung Meeting',
      body: 'Identischer Text für BM25 Gleichstand.',
      date: null,
      internalDate: 1_720_000_010_000
    })
    insertMail(db, {
      accountId: acc1,
      folderId: inbox1,
      uid: 202,
      threadKey: 'tie-new',
      subject: 'Exakt Gleich Rechnung Meeting',
      body: 'Identischer Text für BM25 Gleichstand.',
      date: null,
      internalDate: 1_720_000_090_000
    })
    // High-BM25 excluded rows (draft, junk, trash, localized folder paths)
    for (const [uid, folderId, draft] of [
      [301, inbox1, true],
      [302, junk1, false],
      [303, trash1, false],
      [304, papierkorb1, false],
      [305, entwuerfe1, false]
    ] as const) {
      insertMail(db, {
        accountId: acc1,
        folderId,
        uid,
        threadKey: `excluded-${uid}`,
        subject: 'Rechnung Meeting Rechnung Meeting Rechnung Meeting',
        body: 'Rechnung Meeting Rechnung Meeting Rechnung Meeting',
        draft
      })
    }
    // Account 2 mails (few compared to account 1 — exercises account scoping)
    for (let i = 0; i < 6; i++) {
      insertMail(db, {
        accountId: acc2,
        folderId: inbox2,
        uid: 400 + i,
        threadKey: `a2-${i}`,
        subject: `Rechnung Konto zwei ${i}`,
        body: 'Meeting Bericht Rechnung.',
        date: 1_720_000_500_000 + i * 1000
      })
    }

    for (const q of ['rechnung meeting', 'rechnung', 'exakt gleich rechnung meeting']) {
      const expected = legacyFtsIds(db, q, 20)
      const res = await searchSemantic(db, { q, limit: 20 }, { embedQuery: async () => [] })
      expect(
        res.hits.map((h) => h.messageId),
        `all accounts: ${q}`
      ).toEqual(expected)
    }

    // Account 2 scoped query
    const expectedAcc2 = legacyFtsIds(db, 'rechnung meeting', 10, acc2)
    const resAcc2 = await searchSemantic(
      db,
      { q: 'rechnung meeting', limit: 10, accountId: acc2 },
      { embedQuery: async () => [] }
    )
    expect(resAcc2.hits.map((h) => h.messageId)).toEqual(expectedAcc2)
    expect(resAcc2.hits.every((h) => h.accountId === acc2)).toBe(true)
    expect(resAcc2.index).toMatchObject({ totalMessages: 6, searchableMessages: 6 })
  })

  it('handles fallback when excluded folders dominate top BM25 candidates', async () => {
    db = createTestDb()
    const acc = seedAccount(db, { email: 'owner@example.org' })
    const inbox = seedFolder(db, acc, '\\Inbox', 'INBOX')
    const junk = seedFolder(db, acc, '\\Junk', 'Junk')

    // 320 high-scoring junk mails (> 256 initial verification pool)
    for (let i = 0; i < 320; i++) {
      insertMail(db, {
        accountId: acc,
        folderId: junk,
        uid: i + 1,
        threadKey: `junk-${i}`,
        subject: 'Sonderangebot Rechnung Rechnung Rechnung',
        body: 'Rechnung Rechnung Rechnung Sonderangebot'
      })
    }
    const realIds: number[] = []
    for (let i = 0; i < 5; i++) {
      realIds.push(
        insertMail(db, {
          accountId: acc,
          folderId: inbox,
          uid: 1000 + i,
          threadKey: `real-${i}`,
          subject: 'Normaler Betreff',
          body: 'Einmalige Erwähnung von Rechnung in einem längeren normalen Text der Nachricht.',
          date: 1_720_100_000_000 + i * 1000
        })
      )
    }

    const res = await searchSemantic(
      db,
      { q: 'rechnung', limit: 5 },
      { embedQuery: async () => [] }
    )
    expect(res.hits.map((h) => h.messageId)).toEqual(legacyFtsIds(db, 'rechnung', 5))
    expect(new Set(res.hits.map((h) => h.messageId))).toEqual(new Set(realIds))
  })

  it('deduplicates large multi-thread pools before full body hydration and preserves newest representative', async () => {
    db = createTestDb()
    const acc = seedAccount(db, { email: 'owner@example.org' })
    const inbox = seedFolder(db, acc, '\\Inbox', 'INBOX')

    // 12 threads, 5 messages each = 60 matching messages; request limit 4
    for (let t = 0; t < 12; t++) {
      for (let m = 0; m < 5; m++) {
        insertMail(db, {
          accountId: acc,
          folderId: inbox,
          uid: t * 10 + m + 1,
          threadKey: `thread-${t}`,
          subject: m === 0 ? `Quartalsbericht ${t} Rechnung Rechnung` : `Re: Quartalsbericht ${t}`,
          body: m === 0 ? 'Quartalsbericht Rechnung Rechnung Rechnung' : 'Quartalsbericht Update',
          html: `<html><body><p>HTML Nachricht ${t}-${m} Quartalsbericht</p></body></html>`,
          date: 1_720_000_000_000 + m * 10_000 + t
        })
      }
    }

    let fullHydrateCount = 0
    const origPrepare = db.prepare.bind(db)
    db.prepare = ((sql: string) => {
      const stmt = origPrepare(sql)
      if (/LEFT JOIN message_bodies/i.test(sql)) {
        const origAll = stmt.all.bind(stmt)
        stmt.all = ((...args: unknown[]) => {
          fullHydrateCount = args.length
          return origAll(...args)
        }) as typeof stmt.all
      }
      return stmt
    }) as typeof db.prepare

    const res = await searchSemantic(
      db,
      { q: 'quartalsbericht rechnung', limit: 4 },
      { embedQuery: async () => [] }
    )
    expect(res.hits).toHaveLength(4)
    // Stage 2 hydrated ONLY the 4 winning rows, not all 60 matching messages
    expect(fullHydrateCount).toBe(4)
    // Each thread displays its newest matching message (m === 4)
    for (const hit of res.hits) {
      expect(hit.excerpt).toContain('-4 Quartalsbericht')
    }
  })

  it('preserves empty, short, address, and typo-tolerant sender search semantics', async () => {
    db = createTestDb()
    const acc = seedAccount(db, { email: 'owner@example.org' })
    const inbox = seedFolder(db, acc, '\\Inbox', 'INBOX')
    const id = insertMail(db, {
      accountId: acc,
      folderId: inbox,
      uid: 1,
      threadKey: 'buetefisch',
      subject: 'Standortliste',
      body: 'Anbei die Unterlagen.',
      fromName: 'Bütefisch, Jens',
      fromAddr: 'jens.buetefisch@stadt.example'
    })

    const empty = await searchSemantic(db, { q: '   ', limit: 8 }, { embedQuery: async () => [] })
    expect(empty.hits).toEqual([])
    expect(empty.mode).toBe('fulltext')

    const short = await searchSemantic(db, { q: 're', limit: 8 }, { embedQuery: async () => [] })
    expect(short.hits).toEqual([])

    const addr = await searchSemantic(
      db,
      { q: 'jens.buetefisch@stadt.example', limit: 8 },
      { embedQuery: async () => [] }
    )
    expect(addr.hits.map((h) => h.messageId)).toEqual([id])

    const typo = await searchSemantic(
      db,
      { q: 'mail von jens buetfisch', limit: 8 },
      { embedQuery: async () => [] }
    )
    expect(typo.hits.map((h) => h.messageId)).toEqual([id])
    expect(typo.hits[0].signals).toContain('sender')
    expect(await fuzzySenderMessageIdsAsync(db, queryTerms('mail von jens buetfisch'), 8)).toEqual(
      fuzzySenderMessageIds(db, queryTerms('mail von jens buetfisch'), 8)
    )
  })

  it('keeps chunked async status identical to sync semanticIndexStatus and warms status cache', async () => {
    db = createTestDb()
    const acc = seedAccount(db, { email: 'owner@example.org' })
    const inbox = seedFolder(db, acc, '\\Inbox', 'INBOX')
    const junk = seedFolder(db, acc, '\\Junk', 'Junk')

    // Span message IDs across > 15,000 so cachedIndexStatusAsync exercises chunking
    insertMail(db, {
      id: 1,
      accountId: acc,
      folderId: inbox,
      uid: 1,
      threadKey: 'a',
      subject: 'A',
      body: 'Alpha'
    })
    insertMail(db, {
      id: 16_005,
      accountId: acc,
      folderId: inbox,
      uid: 2,
      threadKey: 'b',
      subject: 'B',
      body: 'Beta',
      skipFts: true
    })
    insertMail(db, {
      id: 32_010,
      accountId: acc,
      folderId: inbox,
      uid: 3,
      threadKey: 'c',
      subject: 'C',
      body: 'Gamma'
    })
    insertMail(db, {
      id: 32_011,
      accountId: acc,
      folderId: junk,
      uid: 4,
      threadKey: 'j',
      subject: 'J',
      body: 'Junk'
    })

    const res = await searchSemantic(db, { q: 'alpha', limit: 5 }, { embedQuery: async () => [] })
    const syncStatus = semanticIndexStatus(db)
    expect(res.index).toEqual(syncStatus)
    expect(syncStatus).toMatchObject({
      totalMessages: 3,
      searchableMessages: 2,
      embeddedMessages: 0,
      coverage: 0,
      ready: true
    })
  })

  it('allows concurrent writes, transactions, savepoints, and overlapping searches while yielding', async () => {
    db = createTestDb()
    const acc = seedAccount(db, { email: 'owner@example.org' })
    const inbox = seedFolder(db, acc, '\\Inbox', 'INBOX')
    for (let i = 0; i < 60; i++) {
      insertMail(db, {
        accountId: acc,
        folderId: inbox,
        uid: i + 1,
        threadKey: `t-${i}`,
        subject: 'Rechnung Meeting',
        body: 'Rechnung Meeting Update Projekt'
      })
    }

    // Queue concurrent DB mutations and a second overlapping search on the next tick
    let writeSucceeded = false
    const concurrentWrite = new Promise<void>((resolve, reject) => {
      setImmediate(() => {
        try {
          db.transaction(() => {
            db.prepare('UPDATE messages SET seen = 1 WHERE uid = 1').run()
          })()
          db.exec('SAVEPOINT sp_test')
          db.prepare('UPDATE messages SET flagged = 1 WHERE uid = 2').run()
          db.exec('ROLLBACK TO sp_test; RELEASE sp_test')
          writeSucceeded = true
          resolve()
        } catch (err) {
          reject(err)
        }
      })
    })

    const [r1, r2] = await Promise.all([
      searchSemantic(db, { q: 'rechnung meeting', limit: 8 }, { embedQuery: async () => [] }),
      searchSemantic(db, { q: 'projekt update', limit: 8 }, { embedQuery: async () => [] }),
      concurrentWrite
    ])
    expect(writeSucceeded).toBe(true)
    expect(r1.hits.length).toBe(8)
    expect(r2.hits.length).toBe(8)
  })

  it('pins optimal query plans before and after ANALYZE (covering sender scan, PK seeks, vec0-first CROSS JOIN)', () => {
    db = createTestDb()
    const acc = seedAccount(db, { email: 'owner@example.org' })
    const inbox = seedFolder(db, acc, '\\Inbox', 'INBOX')
    for (let i = 0; i < 100; i++) {
      insertMail(db, {
        accountId: acc,
        folderId: inbox,
        uid: i + 1,
        threadKey: `p-${i}`,
        subject: `Betreff ${i}`,
        body: `Text ${i}`,
        fromAddr: `s${i % 20}@firma.example`,
        fromName: `Sender ${i % 20}`
      })
    }

    const assertPlans = (): void => {
      expect(explain(db, SENDER_SCAN_SQL)).toMatch(
        /SEARCH messages USING COVERING INDEX idx_msg_from_addr_lower/
      )
      const metaPlan = explain(db, searchMetaSql(3), 1, 2, 3)
      expect(metaPlan).toMatch(/SEARCH m USING INTEGER PRIMARY KEY \(rowid=\?\)/)
      expect(metaPlan).not.toMatch(/message_bodies/)
      const rowsPlan = explain(db, searchRowsSql(3), 1, 2, 3)
      expect(rowsPlan).toMatch(/SEARCH m USING INTEGER PRIMARY KEY \(rowid=\?\)/)
      const vecPlan = explain(db, embeddedCountSql(1), inbox, null, null)
      expect(vecPlan.split('\n')[0]).toMatch(/SCAN vec VIRTUAL TABLE/)
      expect(vecPlan).toMatch(/SEARCH m USING INTEGER PRIMARY KEY \(rowid=\?\)/)
    }

    assertPlans()
    optimizeDb(db, true)
    assertPlans()
  })

  it('handles ASCII fast-path and incremental sender index updates including display name changes', () => {
    expect(normalizeToken('Jens')).toBe('jens')
    expect(normalizeToken('Bütefisch')).toBe('butefisch')
    expect(normalizeToken('Großstraße')).toBe('grossstrasse')

    db = createTestDb()
    const acc = seedAccount(db, { email: 'owner@example.org' })
    const inbox = seedFolder(db, acc, '\\Inbox', 'INBOX')
    insertMail(db, {
      accountId: acc,
      folderId: inbox,
      uid: 1,
      threadKey: 's1',
      subject: 'Hi',
      body: 'Hi',
      fromName: 'Anna',
      fromAddr: 'anna@firma.example'
    })
    expect(fuzzySenderMatches(db, ['anna']).map((m) => m.addr)).toEqual(['anna@firma.example'])

    // Same sender gets a lexicographically greater display name — triggers clean rebuild
    insertMail(db, {
      accountId: acc,
      folderId: inbox,
      uid: 2,
      threadKey: 's2',
      subject: 'Hi',
      body: 'Hi',
      fromName: 'Zora Mueller',
      fromAddr: 'anna@firma.example'
    })
    expect(fuzzySenderMatches(db, ['zora']).map((m) => m.addr)).toEqual(['anna@firma.example'])
    expect(fuzzySenderMatches(db, ['mueller']).map((m) => m.addr)).toEqual(['anna@firma.example'])
  })

  it('caches semantic index status separately per account and all-accounts without thrashing', async () => {
    db = createTestDb()
    const acc1 = seedAccount(db, { email: 'one@example.org' })
    const acc2 = seedAccount(db, { email: 'two@example.org' })
    const inbox1 = seedFolder(db, acc1, '\\Inbox', 'INBOX')
    const inbox2 = seedFolder(db, acc2, '\\Inbox', 'INBOX')
    insertMail(db, {
      accountId: acc1,
      folderId: inbox1,
      uid: 1,
      threadKey: 'c1',
      subject: 'Cache Alpha',
      body: 'Cache Alpha Body'
    })
    insertMail(db, {
      accountId: acc2,
      folderId: inbox2,
      uid: 1,
      threadKey: 'c2',
      subject: 'Cache Beta',
      body: 'Cache Beta Body'
    })

    const allWarm = await searchSemantic(
      db,
      { q: 'cache', limit: 5 },
      { embedQuery: async () => [] }
    )
    expect(allWarm.index.totalMessages).toBe(2)

    const acc1Warm = await searchSemantic(
      db,
      { q: 'cache', limit: 5, accountId: acc1 },
      { embedQuery: async () => [] }
    )
    expect(acc1Warm.index.totalMessages).toBe(1)

    insertMail(db, {
      accountId: acc2,
      folderId: inbox2,
      uid: 2,
      threadKey: 'c3',
      subject: 'Cache Gamma',
      body: 'Cache Gamma Body'
    })
    const allStillCached = await searchSemantic(
      db,
      { q: 'cache', limit: 5 },
      { embedQuery: async () => [] }
    )
    expect(allStillCached.index.totalMessages).toBe(2)

    expect(semanticIndexStatus(db).totalMessages).toBe(3)
    expect(semanticIndexStatus(db, acc1).totalMessages).toBe(1)
  })
})
