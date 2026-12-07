import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import { startDraftReply } from '@main/ai/drafts'
import { THINKING_DRAFT_MAX_TOKENS } from '@main/ai/local-thinking'
import { createProfile, setTaskAssignment } from '@main/ai/providers/registry'
import { setSetting } from '@main/db'
import { storeBody, upsertEnvelope } from '@main/mail/ingest'
import { closeTestDb, createAiTestDb, makeEnvelope, seedAccount, seedFolder } from '../helpers/db'

// ai.localThinking = 'writing': local models may reason while drafting. The
// request then has to leave `reasoning_effort` out and carry a budget that fits
// the reasoning, and the composer has to learn that the model is thinking.

const { fakeCreate } = vi.hoisted(() => ({ fakeCreate: vi.fn() }))
vi.mock('@main/ai/providers/openai-factory', () => ({
  createOpenAiClient: () => ({ chat: { completions: { create: fakeCreate } } })
}))

interface ChatCall {
  stream?: boolean
  reasoning_effort?: string
  max_tokens?: number
}

interface Pushed {
  chunk?: string
  done?: boolean
  thinking?: boolean
}

let db: Database.Database
let threadKey: string
const pushed: Pushed[] = []

async function draft(): Promise<void> {
  const done = new Promise<void>((resolve) => {
    startDraftReply(
      db,
      ((channel: string, payload: Pushed) => {
        if (channel !== 'ai:draftChunk') return
        pushed.push(payload)
        if (payload.done) resolve()
      }) as never,
      { threadKey }
    )
  })
  await done
}

function streamCall(): ChatCall {
  return fakeCreate.mock.calls.map((c) => c[0] as ChatCall).find((c) => c.stream === true)!
}

beforeEach(() => {
  db = createAiTestDb()
  pushed.length = 0
  fakeCreate.mockReset()
  // A thinking model: reasoning deltas first, then the answer
  fakeCreate.mockImplementation(async (body: ChatCall) => {
    if (!body.stream) {
      return {
        choices: [{ message: { content: '{}' } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 }
      }
    }
    return (async function* () {
      yield { choices: [{ delta: { reasoning: 'erst überlegen' } }] }
      yield { choices: [{ delta: { reasoning: 'und noch etwas' } }] }
      yield { choices: [{ delta: { content: 'Antwort' } }] }
      yield { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0 } }
    })()
  })
  const profile = createProfile({
    name: 'Ollama (lokal)',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiStyle: 'chat',
    isLocal: true
  })
  setTaskAssignment('draft', profile.id, 'bonsai-2:9b')

  const acc = seedAccount(db, { email: 'me@test.de' })
  const folder = seedFolder(db, acc, '\\Inbox')
  const res = upsertEnvelope(
    db,
    acc,
    folder,
    makeEnvelope({ uid: 1, messageId: '<d1@t>', subject: 'Treffen', fromAddr: 'eve@x.test' })
  )!
  threadKey = (
    db.prepare('SELECT thread_key FROM messages WHERE id = ?').get(res.messageId) as {
      thread_key: string
    }
  ).thread_key
  storeBody(db, res.messageId, {
    messageId: '<d1@t>',
    inReplyTo: null,
    references: [],
    subject: 'Treffen',
    from: { name: 'Eve', address: 'eve@x.test' },
    to: [{ name: null, address: 'me@test.de' }],
    cc: [],
    replyTo: [],
    date: Date.now() - 60_000,
    text: 'Hallo, können wir uns am Dienstag treffen?',
    html: null,
    snippet: 'Hallo, können wir uns am Dienstag treffen?',
    attachments: []
  })
})

afterEach(() => closeTestDb(db))

describe('Entwürfe mit Denken (ai.localThinking)', () => {
  it('aus: kein reasoning_effort, Basis-Budget, kein Denk-Hinweis', async () => {
    await draft()
    const call = streamCall()
    expect(call.reasoning_effort).toBe('none')
    expect(call.max_tokens).toBe(1500)
    expect(pushed.some((p) => p.thinking)).toBe(false)
  })

  it('an: Denken erlaubt, Budget wächst, Denken wird gemeldet', async () => {
    setSetting('ai.localThinking', 'writing')
    await draft()
    const call = streamCall()
    expect(call.reasoning_effort).toBeUndefined()
    expect(call.max_tokens).toBe(THINKING_DRAFT_MAX_TOKENS)
    // The composer hears about the reasoning before the first chunk
    const thinking = pushed.findIndex((p) => p.thinking)
    const answer = pushed.findIndex((p) => p.chunk)
    expect(thinking).toBeGreaterThanOrEqual(0)
    expect(thinking).toBeLessThan(answer)
  })
})
