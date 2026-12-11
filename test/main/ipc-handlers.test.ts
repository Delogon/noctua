import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import { INVOKE_CHANNELS } from '@shared/ipc-contract'
import { closeTestDb, createTestDb, seedAccount } from '../helpers/db'

vi.mock('@main/spell', () => ({ getSpellEngine: vi.fn() }))
vi.mock('@main/ai/drafts', () => ({
  startDraftReply: vi.fn(() => ({ draftId: 'reply-1' })),
  startDraftNew: vi.fn(() => ({ draftId: 'new-1' })),
  startDraftNudge: vi.fn(() => ({ draftId: 'nudge-1' })),
  stylePreview: vi.fn(async () => '')
}))
vi.mock('@main/ai/chat', () => ({
  startChat: vi.fn(() => ({ chatId: 'chat-1' }))
}))

import { startChat } from '@main/ai/chat'
import { startDraftNew, startDraftNudge, startDraftReply } from '@main/ai/drafts'
import { handlers, setHandlerPush } from '@main/ipc/handlers'

describe('main IPC handlers composition', () => {
  let db: Database.Database | undefined

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    setHandlerPush(() => {})
    closeTestDb(db)
    db = undefined
  })

  it('deckt alle INVOKE_CHANNELS vollständig und eindeutig ab', () => {
    const handlerKeys = Object.keys(handlers)
    expect(handlerKeys).toHaveLength(INVOKE_CHANNELS.length)
    expect([...handlerKeys].sort()).toEqual([...INVOKE_CHANNELS].sort())
  })

  it('leitet setHandlerPush dynamisch an Mail- und AI-Domain-Handler weiter', async () => {
    db = createTestDb()
    const accountId = seedAccount(db)
    const taskResult = db
      .prepare(
        `INSERT INTO tasks (source_kind, source_id, account_id, title, status, created_at)
         VALUES ('manual', NULL, ?, 'Follow up', 'open', ?)`
      )
      .run(accountId, Date.now())
    const taskId = Number(taskResult.lastInsertRowid)

    const pushA = vi.fn()
    setHandlerPush(pushA)

    await handlers['tasks:update']({ id: taskId, status: 'done' })
    expect(pushA).toHaveBeenCalledWith('tasks:changed', {})

    await handlers['followups:draftNudge']({ messageId: 12, idea: 'Kurz nachfragen' })
    expect(vi.mocked(startDraftNudge)).toHaveBeenCalledWith(expect.anything(), pushA, {
      messageId: 12,
      idea: 'Kurz nachfragen'
    })

    await handlers['ai:draftReply']({ threadKey: 't1', idea: 'Ja' })
    expect(vi.mocked(startDraftReply)).toHaveBeenCalledWith(expect.anything(), pushA, {
      threadKey: 't1',
      instruction: undefined,
      idea: 'Ja',
      reviseText: undefined
    })

    await handlers['ai:draftNew']({
      accountId,
      to: ['bob@test.de'],
      subject: 'Hi',
      idea: 'Termin'
    })
    expect(vi.mocked(startDraftNew)).toHaveBeenCalledWith(expect.anything(), pushA, {
      accountId,
      to: ['bob@test.de'],
      subject: 'Hi',
      idea: 'Termin',
      instruction: undefined
    })

    await handlers['ai:chat']({ question: 'Was steht an?', history: [] })
    expect(vi.mocked(startChat)).toHaveBeenCalledWith(expect.anything(), pushA, {
      question: 'Was steht an?',
      history: []
    })

    // A later setHandlerPush call updates the active push target for subsequent calls.
    const pushB = vi.fn()
    setHandlerPush(pushB)

    await handlers['tasks:update']({ id: taskId, status: 'open' })
    expect(pushB).toHaveBeenCalledWith('tasks:changed', {})
    expect(pushA).toHaveBeenCalledTimes(1)

    await handlers['ai:chat']({ question: 'Und jetzt?', history: [] })
    expect(vi.mocked(startChat)).toHaveBeenLastCalledWith(expect.anything(), pushB, {
      question: 'Und jetzt?',
      history: []
    })
  })
})
