import { afterEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import { sendMail } from '@main/smtp/sender'
import { setSetting } from '@main/db'
import { setSecret } from '@main/auth/secrets'
import { accountSecretKey } from '@main/auth/providers'
import { resolveOutgoingAttachments } from '@main/mail/attachments'
import { closeTestDb, createTestDb, seedAccount } from '../helpers/db'

// Outgoing attachments (audit A2): user files ride along in plain and HTML
// mails, next to the signature image, never replacing it.

const { transportSendMail } = vi.hoisted(() => ({ transportSendMail: vi.fn(async () => {}) }))

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({ sendMail: transportSendMail, close: vi.fn() }))
  }
}))

const FILE = { filename: 'notes.txt', mimeType: 'text/plain', contentBase64: 'aGVsbG8=' }

describe('sendMail — user attachments', () => {
  let db: Database.Database

  afterEach(() => {
    closeTestDb(db)
    transportSendMail.mockClear()
  })

  function setup(): number {
    db = createTestDb()
    const accountId = seedAccount(db, { email: 'me@test.de' })
    setSecret(accountSecretKey(accountId), 'passwort')
    return accountId
  }

  it('attaches files to a plain-text mail', async () => {
    const accountId = setup()
    await sendMail(db, {
      accountId,
      to: ['a@example.org'],
      cc: [],
      subject: 's',
      textBody: 'see attached',
      attachments: [FILE]
    })
    const sent = transportSendMail.mock.calls[0][0] as {
      attachments?: Array<{ filename: string; contentType: string; content: Buffer }>
    }
    expect(sent.attachments).toHaveLength(1)
    expect(sent.attachments![0]).toMatchObject({ filename: 'notes.txt', contentType: 'text/plain' })
    expect(sent.attachments![0].content.toString()).toBe('hello')
  })

  it('keeps them next to an HTML body', async () => {
    const accountId = setup()
    setSetting(
      `sig.${accountId}`,
      JSON.stringify({ blocks: ['name'], values: { name: 'Lena' }, img: false })
    )
    await sendMail(db, {
      accountId,
      to: ['a@example.org'],
      cc: [],
      subject: 's',
      textBody: 'see attached',
      attachments: [FILE]
    })
    const sent = transportSendMail.mock.calls[0][0] as {
      html?: string
      attachments?: Array<{ filename: string }>
    }
    expect(sent.html).toContain('Lena')
    expect(sent.attachments?.map((a) => a.filename)).toEqual(['notes.txt'])
  })

  it('sends no attachments key without attachments', async () => {
    const accountId = setup()
    await sendMail(db, { accountId, to: ['a@example.org'], cc: [], subject: 's', textBody: 't' })
    const sent = transportSendMail.mock.calls[0][0] as Record<string, unknown>
    expect(sent.attachments).toBeUndefined()
  })
})

describe('resolveOutgoingAttachments', () => {
  let db: Database.Database
  afterEach(() => closeTestDb(db))

  it('passes files through with a safe filename', async () => {
    db = createTestDb()
    const resolved = await resolveOutgoingAttachments(db, [
      { kind: 'file', filename: '../../evil.txt', mimeType: '', contentBase64: 'aGk=' }
    ])
    expect(resolved).toHaveLength(1)
    expect(resolved[0].filename).not.toContain('/')
    expect(resolved[0].mimeType).toBe('application/octet-stream')
  })

  it('refuses an unknown forwarded attachment', async () => {
    db = createTestDb()
    await expect(
      resolveOutgoingAttachments(db, [{ kind: 'forward', attachmentId: 999 }])
    ).rejects.toThrow(/not found/)
  })
})
