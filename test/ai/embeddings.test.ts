import { afterEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import {
  EMBEDDING_MODEL,
  EmbeddingIndexer,
  PENDING_ROWS_SQL,
  STARTUP_GRACE_MS,
  embedQuery,
  embeddingIndexer,
  setEmbedBackend,
  type EmbedBackend,
  type EmbeddingIndexStatus
} from '@main/ai/embeddings'
import { metrics } from '@main/diagnostics/metrics'
import { storeBody, upsertEnvelope } from '@main/mail/ingest'
import { closeTestDb, createTestDb, makeEnvelope, seedAccount, seedFolder } from '../helpers/db'

function storeTestBody(db: Database.Database, messageId: number, text: string): void {
  storeBody(db, messageId, {
    messageId: `<${messageId}@test>`,
    inReplyTo: null,
    references: [],
    subject: 'Suchtest',
    from: { name: 'Test', address: 'test@example.org' },
    to: [],
    cc: [],
    replyTo: [],
    date: Date.now(),
    text,
    html: null,
    snippet: text,
    attachments: []
  })
}

describe('EmbeddingIndexer status', () => {
  let db: Database.Database
  afterEach(() => closeTestDb(db))

  it('zaehlt eligible, indexed und pending nur fuer Eingang, Gesendet und Archiv', () => {
    db = createTestDb()
    const accountId = seedAccount(db)
    const folders = [
      seedFolder(db, accountId, '\\Inbox'),
      seedFolder(db, accountId, '\\Sent'),
      seedFolder(db, accountId, '\\Archive'),
      seedFolder(db, accountId, '\\Junk')
    ]
    const messageIds = folders.map((folderId, index) => {
      const message = upsertEnvelope(
        db,
        accountId,
        folderId,
        makeEnvelope({ uid: index + 1, messageId: `<status-${index}@test>` })
      )!
      storeTestBody(db, message.messageId, `Inhalt ${index}`)
      return message.messageId
    })
    const indexer = new EmbeddingIndexer()
    indexer.init(db)

    expect(indexer.getStatus()).toEqual<EmbeddingIndexStatus>({
      eligible: 3,
      indexed: 0,
      pending: 3,
      running: false,
      model: { id: EMBEDDING_MODEL, state: 'not_loaded', cached: expect.any(Boolean), error: null }
    })

    const current = db
      .prepare('SELECT content_hash FROM message_embedding_state WHERE message_id = ?')
      .get(messageIds[0]) as { content_hash: string }
    db.prepare('INSERT INTO message_vecs (rowid, embedding) VALUES (?, ?)').run(
      BigInt(messageIds[0]),
      Buffer.from(new Float32Array(768).buffer)
    )
    db.prepare(
      `UPDATE message_embedding_state
       SET embedded_hash = ?, embedding_model = ?, indexed_at = ?
       WHERE message_id = ?`
    ).run(current.content_hash, EMBEDDING_MODEL, Date.now(), messageIds[0])

    expect(indexer.getStatus()).toMatchObject({ eligible: 3, indexed: 1, pending: 2 })
  })

  it('wertet einen Vektor mit falschem Modell oder altem Hash nicht als indexiert', () => {
    db = createTestDb()
    const accountId = seedAccount(db)
    const inbox = seedFolder(db, accountId, '\\Inbox')
    const message = upsertEnvelope(db, accountId, inbox, makeEnvelope({ uid: 1 }))!
    storeTestBody(db, message.messageId, 'Eine Plakatiererlaubnis der Stadt')
    db.prepare('INSERT INTO message_vecs (rowid, embedding) VALUES (?, ?)').run(
      BigInt(message.messageId),
      Buffer.from(new Float32Array(768).buffer)
    )
    db.prepare(
      `UPDATE message_embedding_state
       SET embedded_hash = content_hash, embedding_model = 'altes-modell', indexed_at = 1
       WHERE message_id = ?`
    ).run(message.messageId)

    const indexer = new EmbeddingIndexer()
    indexer.init(db)
    expect(indexer.getStatus()).toMatchObject({ eligible: 1, indexed: 0, pending: 1 })
  })
})

describe('EmbeddingIndexer drain', () => {
  let db: Database.Database
  afterEach(() => {
    setEmbedBackend(null)
    closeTestDb(db)
  })

  function seed(count: number): number[] {
    db = createTestDb()
    const accountId = seedAccount(db)
    const inbox = seedFolder(db, accountId, '\\Inbox')
    const junk = seedFolder(db, accountId, '\\Junk')
    const ids: number[] = []
    for (let i = 0; i < count; i++) {
      const message = upsertEnvelope(
        db,
        accountId,
        i === 0 ? junk : inbox,
        makeEnvelope({ uid: i + 1, messageId: `<drain-${i}@test>`, date: 1_700_000_000_000 + i })
      )!
      storeTestBody(db, message.messageId, `Inhalt ${i}`)
      ids.push(message.messageId)
    }
    return ids
  }

  async function drain(indexer: EmbeddingIndexer): Promise<void> {
    indexer.kick()
    await vi.waitFor(() => expect(indexer.getStatus().running).toBe(false))
  }

  it('embeds pending messages through the backend and marks them indexed', async () => {
    const ids = seed(20)
    const calls: number[] = []
    setEmbedBackend({
      embed: async (texts) => {
        calls.push(texts.length)
        return texts.map(() => new Float32Array(768).fill(0.5))
      }
    })
    const indexer = new EmbeddingIndexer()
    indexer.init(db)
    await drain(indexer)

    // 19 searchable messages (the Junk one is skipped) in batches of 8
    expect(calls).toEqual([8, 8, 3])
    expect(indexer.getStatus()).toMatchObject({ eligible: 19, indexed: 19, pending: 0 })
    expect(db.prepare('SELECT count(*) FROM message_vecs').pluck().get()).toBe(19)
    expect(
      db.prepare('SELECT count(*) FROM message_vecs WHERE rowid = ?').pluck().get(BigInt(ids[0]))
    ).toBe(0)

    // Nothing pending: the next kick does not call the backend
    await drain(indexer)
    expect(calls).toEqual([8, 8, 3])
  })

  it('selects pending states from the partial index', () => {
    seed(3)
    const plan = (
      db.prepare(`EXPLAIN QUERY PLAN ${PENDING_ROWS_SQL}`).all(48) as Array<{ detail: string }>
    )
      .map((row) => row.detail)
      .join('\n')
    expect(plan).toMatch(/SCAN s USING (?:COVERING )?INDEX idx_embed_pending/)
    expect(plan).not.toMatch(/SCAN m\b/)
  })
})

describe('EmbeddingIndexer startup maintenance', () => {
  let db: Database.Database
  afterEach(() => {
    vi.useRealTimers()
    closeTestDb(db)
  })

  it('cleans orphans at the end of the startup grace, not in init and not before', () => {
    db = createTestDb()
    // Orphan: FTS row without a message
    db.prepare(
      `INSERT INTO messages_fts (rowid, subject, sender, recipients, body) VALUES (999, 'x', '', '', '')`
    ).run()
    const ftsRows = (): number =>
      db.prepare('SELECT count(*) FROM messages_fts_docsize WHERE id = 999').pluck().get() as number

    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
    })
    const indexer = new EmbeddingIndexer()
    indexer.init(db)
    expect(ftsRows()).toBe(1)
    indexer.start()
    // The scans are synchronous main-process work: not while the user opens
    // the first threads after the inbox became usable
    vi.advanceTimersByTime(STARTUP_GRACE_MS - 1)
    expect(ftsRows()).toBe(1)
    vi.advanceTimersByTime(1)
    expect(ftsRows()).toBe(0)
    indexer.stop()
  })
})

describe('EmbeddingIndexer startup grace', () => {
  let db: Database.Database
  let batches: number[]
  beforeEach(() => {
    batches = []
    db = createTestDb()
    const accountId = seedAccount(db)
    const inbox = seedFolder(db, accountId, '\\Inbox')
    for (let i = 0; i < 3; i++) {
      const message = upsertEnvelope(
        db,
        accountId,
        inbox,
        makeEnvelope({ uid: i + 1, messageId: `<grace-${i}@test>` })
      )!
      storeTestBody(db, message.messageId, `Inhalt ${i}`)
    }
    setEmbedBackend({
      embed: async (texts) => {
        batches.push(texts.length)
        return texts.map(() => new Float32Array(768).fill(0.5))
      }
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    setEmbedBackend(null)
    embeddingIndexer.stop()
    closeTestDb(db)
  })

  it('holds indexing back for the grace after start(), whoever calls kick()', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance']
    })
    metrics.reset()
    const indexer = new EmbeddingIndexer()
    indexer.init(db)
    indexer.start()
    // Arriving mail right after the AI stage started
    indexer.kick()
    indexer.kick()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(batches).toEqual([])
    await vi.advanceTimersByTimeAsync(STARTUP_GRACE_MS - 1_000 - 1)
    expect(batches).toEqual([])
    expect(metrics.snapshot().counters['ai.embed.kickDeferred']).toBe(1)
    // End of the grace: one indexing pass for all the kicks received
    await vi.advanceTimersByTimeAsync(1)
    expect(batches).toEqual([3])
    expect(indexer.getStatus()).toMatchObject({ indexed: 3, pending: 0 })
  })

  it('indexes at once after the grace, and defers again after a restart', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance']
    })
    const indexer = new EmbeddingIndexer()
    indexer.init(db)
    indexer.start()
    await vi.advanceTimersByTimeAsync(STARTUP_GRACE_MS)
    expect(batches).toEqual([3])
    // A later kick (arriving mail, poll) runs immediately
    indexer.kick()
    await vi.advanceTimersByTimeAsync(0)
    expect(batches).toEqual([3]) // nothing pending: no backend call

    indexer.stop()
    indexer.start()
    indexer.kick()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(batches).toEqual([3])
  })

  it('never defers an indexer that was not started, and releases a stopped one', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance']
    })
    const indexer = new EmbeddingIndexer()
    indexer.init(db)
    // Tests and tools kick without start(): immediate, as before
    indexer.kick()
    await vi.advanceTimersByTimeAsync(0)
    expect(batches).toEqual([3])

    const other = new EmbeddingIndexer()
    other.init(db)
    other.start()
    other.kick()
    other.stop()
    // Fresh mail for the stopped indexer: without the grace timer a deferred
    // kick would be lost forever, so it must run at once
    const account = seedAccount(db)
    const inbox = seedFolder(db, account, '\\Inbox')
    const late = upsertEnvelope(
      db,
      account,
      inbox,
      makeEnvelope({ uid: 9, messageId: '<grace-late@test>' })
    )!
    storeTestBody(db, late.messageId, 'Inhalt spaet')
    other.kick()
    await vi.advanceTimersByTimeAsync(0)
    expect(batches).toEqual([3, 1])
  })
})

describe('embedding worker lifetime and pacing', () => {
  let db: Database.Database
  const stub = (): EmbedBackend & { stopped: number } => {
    const backend = {
      stopped: 0,
      embed: async (texts: string[]): Promise<Float32Array[]> =>
        texts.map(() => new Float32Array(768).fill(0.5)),
      stop: (): void => {
        backend.stopped += 1
      }
    }
    return backend
  }
  beforeEach(() => {
    db = createTestDb()
    // Defaults unless a test sets them; undone after each test (unstubEnvs)
    vi.stubEnv('NOCTUA_EMBED_IDLE_UNLOAD_MS', undefined)
    vi.stubEnv('NOCTUA_EMBED_AC_PAUSE_MS', undefined)
  })
  afterEach(() => {
    vi.useRealTimers()
    setEmbedBackend(null)
    embeddingIndexer.stop()
    closeTestDb(db)
  })

  it('keeps the model loaded while idle unless an idle unload time is configured', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date', 'performance'] })
    const backend = stub()
    setEmbedBackend(backend)
    await embedQuery('suche')
    vi.advanceTimersByTime(24 * 3600_000)
    // Default: no unload — a cold model load on the next search is the dearer price
    expect(backend.stopped).toBe(0)
  })

  it('unloads the backend after the configured idle time and uses the next one afterwards', async () => {
    vi.stubEnv('NOCTUA_EMBED_IDLE_UNLOAD_MS', '60000')
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date', 'performance'] })
    const first = stub()
    setEmbedBackend(first)
    await embedQuery('suche')
    await vi.advanceTimersByTimeAsync(45_000)
    expect(first.stopped).toBe(0) // still within the idle time
    await vi.advanceTimersByTimeAsync(30_000)
    expect(first.stopped).toBe(1)
    expect(metrics.snapshot().counters['ai.embed.unloadedIdle']).toBe(1)

    // The next request takes whatever backend is selected then
    const second = stub()
    setEmbedBackend(second)
    await embedQuery('noch eine suche')
    expect(second.stopped).toBe(0)
    expect(first.stopped).toBe(1)
  })

  it('never unloads a backend while a request is running', async () => {
    vi.stubEnv('NOCTUA_EMBED_IDLE_UNLOAD_MS', '1000')
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date', 'performance'] })
    let finish!: () => void
    const backend = stub()
    backend.embed = async (texts: string[]) => {
      await new Promise<void>((resolve) => (finish = resolve))
      return texts.map(() => new Float32Array(768).fill(0.5))
    }
    setEmbedBackend(backend)
    const running = embedQuery('suche')
    await vi.advanceTimersByTimeAsync(120_000)
    expect(backend.stopped).toBe(0)
    finish()
    await running
  })

  it('paces background batches on AC only when configured, and not the foreground query', async () => {
    vi.stubEnv('NOCTUA_EMBED_AC_PAUSE_MS', '50')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
    const accountId = seedAccount(db)
    const inbox = seedFolder(db, accountId, '\\Inbox')
    for (let i = 0; i < 20; i++) {
      const message = upsertEnvelope(
        db,
        accountId,
        inbox,
        makeEnvelope({ uid: i + 1, messageId: `<pace-${i}@test>` })
      )!
      storeTestBody(db, message.messageId, `Inhalt ${i}`)
    }
    const batches: number[] = []
    setEmbedBackend({
      embed: async (texts) => {
        batches.push(texts.length)
        return texts.map(() => new Float32Array(768).fill(0.5))
      }
    })
    const indexer = new EmbeddingIndexer()
    indexer.init(db)
    indexer.kick()
    await vi.advanceTimersByTimeAsync(0)
    expect(batches).toEqual([8])
    // The configured pause: no next batch before it has passed
    await vi.advanceTimersByTimeAsync(49)
    expect(batches).toEqual([8])
    await vi.advanceTimersByTimeAsync(1)
    expect(batches).toEqual([8, 8])

    // A foreground query does not wait for the batch pause
    const query = embedQuery('suche')
    await vi.advanceTimersByTimeAsync(0)
    await query
    expect(batches).toEqual([8, 8, 1])
    await vi.advanceTimersByTimeAsync(100)
    expect(batches).toEqual([8, 8, 1, 4])
  })
})
