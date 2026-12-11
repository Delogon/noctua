import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import { setSetting } from '@main/db'
import { createProfile } from '@main/ai/providers/registry'
import {
  encryptedMailAiAllowed,
  isEncryptedMessage,
  threadHasEncryptedMessage
} from '@main/pgp/ai-policy'
import { storeMessageSecurity } from '@main/mail-security'
import { getThreadMessages } from '@main/db/repos/threads'
import { upsertEnvelope } from '@main/mail/ingest'
import { closeTestDb, createTestDb, makeEnvelope, seedAccount, seedFolder } from '../helpers/db'

let db: Database.Database
beforeEach(() => {
  db = createTestDb()
})
afterEach(() => closeTestDb(db))

function seedMessage(): { id: number; threadKey: string } {
  const accountId = seedAccount(db)
  const folderId = seedFolder(db, accountId, '\\Inbox')
  const { messageId } = upsertEnvelope(db, accountId, folderId, makeEnvelope({ uid: 7 }))!
  const { thread_key } = db
    .prepare('SELECT thread_key FROM messages WHERE id = ?')
    .get(messageId) as {
    thread_key: string
  }
  return { id: messageId, threadKey: thread_key }
}

describe('encryptedMailAiAllowed', () => {
  it('default "local": the OpenRouter default profile is not allowed', () => {
    expect(encryptedMailAiAllowed(['draft'])).toBe(false)
  })

  it('"local" allows a local profile and Apple triage', () => {
    const local = createProfile({
      name: 'Ollama',
      baseUrl: 'http://localhost:11434/v1',
      apiStyle: 'chat',
      isLocal: true
    })
    setSetting('ai.draftProfile', local.id)
    expect(encryptedMailAiAllowed(['draft'])).toBe(true)
    setSetting('ai.triageProvider', 'apple')
    // no decision model configured = nothing leaves the Mac
    expect(encryptedMailAiAllowed(['triage', 'decision'])).toBe(true)
  })

  it('"off" and "all" override the profile check', () => {
    setSetting('pgp.aiPolicy', 'all')
    expect(encryptedMailAiAllowed(['draft'])).toBe(true)
    setSetting('pgp.aiPolicy', 'off')
    setSetting('ai.triageProvider', 'apple')
    expect(encryptedMailAiAllowed(['triage'])).toBe(false)
  })
})

describe('message security in the thread view', () => {
  it('exposes the verdict and never auto-loads remote images of encrypted mail', () => {
    const { id, threadKey } = seedMessage()
    setSetting('mail.remoteImagesDefault', '1')
    expect(getThreadMessages(db, threadKey)[0].security).toBeNull()
    expect(getThreadMessages(db, threadKey)[0].remoteImagesAllowed).toBe(true)
    storeMessageSecurity(db, id, {
      format: 'pgp-mime',
      encrypted: true,
      decryption: 'ok',
      signature: 'valid',
      signerFingerprint: 'ABCD',
      signerAddress: 'anna@example.org',
      protectedSubject: 'Echter Betreff'
    })
    const [message] = getThreadMessages(db, threadKey)
    expect(message.security).toEqual({
      format: 'pgp-mime',
      encrypted: true,
      decryption: 'ok',
      signature: 'valid',
      signerFingerprint: 'ABCD',
      signerAddress: 'anna@example.org'
    })
    expect(message.subject).toBe('Echter Betreff')
    expect(message.remoteImagesAllowed).toBe(false)
    expect(isEncryptedMessage(db, id)).toBe(true)
    expect(threadHasEncryptedMessage(db, threadKey)).toBe(true)
    storeMessageSecurity(db, id, null)
    expect(isEncryptedMessage(db, id)).toBe(false)
  })
})
