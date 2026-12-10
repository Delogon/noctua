import { afterEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import { relearnStyle } from '@main/ai/style'
import { createProfile, setTaskAssignment } from '@main/ai/providers/registry'
import { upsertEnvelope } from '@main/mail/ingest'
import { getSetting } from '@main/db'
import { setLocalOnly } from '@main/privacy'
import { closeTestDb, createTestDb, makeEnvelope, seedAccount, seedFolder } from '../helpers/db'

// Relearning the voice runs on the provider the drafting task is assigned
// to. With Ollama configured and no OpenRouter key it must learn — and when
// it can't, main names the real reason instead of "missing key".

const { fakeCreate, clientUrls } = vi.hoisted(() => ({
  fakeCreate: vi.fn(),
  clientUrls: [] as string[]
}))

vi.mock('@main/ai/providers/openai-factory', () => ({
  createOpenAiClient: (opts: { baseUrl: string }) => {
    clientUrls.push(opts.baseUrl)
    return { chat: { completions: { create: fakeCreate } } }
  }
}))

const PROFILE_JSON = JSON.stringify({
  languages: ['de'],
  formality: 'du',
  greetings: ['Hallo Heike,'],
  closings: ['Viele Grüße'],
  style_notes: ['kurz']
})

let db: Database.Database

afterEach(() => {
  closeTestDb(db)
  fakeCreate.mockReset()
  clientUrls.length = 0
})

function useOllamaForDrafts(): void {
  const ollama = createProfile({
    name: 'Ollama',
    baseUrl: 'http://localhost:11434/v1',
    apiStyle: 'chat',
    isLocal: true
  })
  setTaskAssignment('draft', ollama.id, 'llama3.1:8b')
}

function seedSent(accountId: number, n = 2): void {
  const sent = seedFolder(db, accountId, '\\Sent')
  for (let i = 0; i < n; i++) {
    const id = upsertEnvelope(
      db,
      accountId,
      sent,
      makeEnvelope({ uid: 100 + i, messageId: `<sent${i}@example.org>` })
    )!.messageId
    db.prepare(
      'INSERT INTO message_bodies (message_id, text_plain, html_raw) VALUES (?, ?, NULL)'
    ).run(id, `Hallo Heike,\n\nkurze Rückfrage Nummer ${i} zu den Bauzäunen.\n\nViele Grüße`)
  }
}

describe('relearnStyle — uses the configured drafting provider', () => {
  it('learns via Ollama without any OpenRouter key', async () => {
    db = createTestDb()
    useOllamaForDrafts()
    const accountId = seedAccount(db)
    seedSent(accountId)
    fakeCreate.mockResolvedValueOnce({
      choices: [{ message: { content: PROFILE_JSON } }],
      usage: { prompt_tokens: 10, completion_tokens: 10 }
    })

    await expect(relearnStyle(db, accountId)).resolves.toEqual({ ok: true, reason: null })

    expect(clientUrls).toEqual(['http://localhost:11434/v1'])
    expect(fakeCreate.mock.calls[0][0].model).toBe('llama3.1:8b')
    expect(JSON.parse(getSetting(`ai.styleProfile.${accountId}`)!).greetings).toEqual([
      'Hallo Heike,'
    ])
  })

  it('with Ollama and no sent mails: reason no-sent, not a missing key', async () => {
    db = createTestDb()
    useOllamaForDrafts()
    const accountId = seedAccount(db)

    await expect(relearnStyle(db, accountId)).resolves.toEqual({ ok: false, reason: 'no-sent' })
    expect(fakeCreate).not.toHaveBeenCalled()
  })

  it('names the drafting block reason: no-key only for OpenRouter without a key', async () => {
    db = createTestDb()
    const accountId = seedAccount(db)
    seedSent(accountId)

    await expect(relearnStyle(db, accountId)).resolves.toEqual({ ok: false, reason: 'no-key' })
    expect(fakeCreate).not.toHaveBeenCalled()
  })

  it('Ollama without a chosen model: reason no-model', async () => {
    db = createTestDb()
    const ollama = createProfile({
      name: 'Ollama',
      baseUrl: 'http://localhost:11434/v1',
      apiStyle: 'chat',
      isLocal: true
    })
    setTaskAssignment('draft', ollama.id, '')
    const accountId = seedAccount(db)
    seedSent(accountId)

    await expect(relearnStyle(db, accountId)).resolves.toEqual({ ok: false, reason: 'no-model' })
  })

  it('Local only with an external drafting provider: reason local-only', async () => {
    db = createTestDb()
    setLocalOnly(true)
    const accountId = seedAccount(db)
    seedSent(accountId)

    await expect(relearnStyle(db, accountId)).resolves.toEqual({
      ok: false,
      reason: 'local-only'
    })
  })

  it('skips PGP-encrypted sent mails when drafting uses an external provider', async () => {
    db = createTestDb()
    const cloud = createProfile({
      name: 'Cloud',
      baseUrl: 'https://openrouter.ai/api/v1',
      apiStyle: 'chat',
      isLocal: false
    })
    setTaskAssignment('draft', cloud.id, 'anthropic/claude-sonnet-4')
    const accountId = seedAccount(db)
    const sent = seedFolder(db, accountId, '\\Sent')
    const encryptedId = upsertEnvelope(
      db,
      accountId,
      sent,
      makeEnvelope({ uid: 200, messageId: '<secret@example.org>' })
    )!.messageId
    db.prepare(
      'INSERT INTO message_bodies (message_id, text_plain, html_raw) VALUES (?, ?, NULL)'
    ).run(encryptedId, 'Hallo geheim,\n\ndas darf nicht an eine externe KI gehen.\n\nViele Grüße')
    db.prepare(
      'INSERT INTO message_security (message_id, format, encrypted, decryption, signature, checked_at) VALUES (?, ?, 1, ?, ?, ?)'
    ).run(encryptedId, 'pgp-mime', 'ok', 'none', Date.now())

    await expect(relearnStyle(db, accountId)).resolves.toEqual({ ok: false, reason: 'no-sent' })
    expect(fakeCreate).not.toHaveBeenCalled()
  })
})
