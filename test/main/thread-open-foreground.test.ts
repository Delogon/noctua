import { afterEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import { closeTestDb, createTestDb, makeEnvelope, seedAccount, seedFolder } from '../helpers/db'

vi.mock('@main/spell', () => ({ getSpellEngine: vi.fn() }))
vi.mock('@main/ai/local-resource-gate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@main/ai/local-resource-gate')>()
  return { ...actual, noteForegroundActivity: vi.fn(actual.noteForegroundActivity) }
})

import { noteForegroundActivity, resetLocalResourceGates } from '@main/ai/local-resource-gate'
import { handlers } from '@main/ipc/handlers'
import { upsertEnvelope } from '@main/mail/ingest'

describe('thread open foreground activity', () => {
  let db: Database.Database
  afterEach(() => {
    closeTestDb(db)
    resetLocalResourceGates()
    vi.clearAllMocks()
  })

  it('signals the resource gate when threads:get reads cached data', async () => {
    db = createTestDb()
    const accountId = seedAccount(db)
    const folderId = seedFolder(db, accountId, '\\Inbox')
    const { messageId } = upsertEnvelope(db, accountId, folderId, makeEnvelope())!
    db.prepare("UPDATE messages SET body_state = 'full' WHERE id = ?").run(messageId)
    const { thread_key: threadKey } = db
      .prepare('SELECT thread_key FROM messages WHERE id = ?')
      .get(messageId) as { thread_key: string }
    const result = await handlers['threads:get']({ threadKey })
    expect(result.messages).toHaveLength(1)
    expect(noteForegroundActivity).toHaveBeenCalledOnce()
  })
})
