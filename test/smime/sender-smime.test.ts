import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3-multiple-ciphers'
import { sendMail } from '@main/smtp/sender'
import { setSetting } from '@main/db'
import { setSecret } from '@main/auth/secrets'
import { accountSecretKey } from '@main/auth/providers'
import { importP12 } from '@main/smime/certstore'
import { closeTestDb, createTestDb, seedAccount } from '../helpers/db'

const { transportSendMail } = vi.hoisted(() => ({ transportSendMail: vi.fn(async () => {}) }))

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({ sendMail: transportSendMail, close: vi.fn() }))
  }
}))

const fixture = (name: string): Buffer => readFileSync(join(__dirname, 'fixtures', name))

let db: Database.Database
let accountId: number

beforeEach(() => {
  db = createTestDb()
  accountId = seedAccount(db, { email: 'tim@me.example' })
  setSecret(accountSecretKey(accountId), 'synthetic')
  setSetting('pgp.autocrypt', '0')
})
afterEach(() => {
  closeTestDb(db)
  transportSendMail.mockClear()
})

const send = (): Promise<void> =>
  sendMail(db, {
    accountId,
    to: ['anna@example.org'],
    cc: [],
    bcc: ['hidden@example.org'],
    subject: 'Hallo',
    textBody: 'Hallo Anna',
    messageId: '<s1@me.example>',
    encrypt: false
  })

describe('sendMail with an S/MIME certificate', () => {
  it('sends plain mail while no certificate is imported', async () => {
    await send()
    expect(transportSendMail.mock.calls[0][0]).toMatchObject({ messageId: '<s1@me.example>' })
  })

  it('signs once a certificate is imported, Bcc only in the envelope', async () => {
    await importP12(db, { data: fixture('tim-rsa.p12'), password: 'test123' })
    await send()
    const options = transportSendMail.mock.calls[0][0] as unknown as {
      envelope: { to: string[] }
      raw: Buffer
    }
    expect(options.envelope.to).toEqual(['anna@example.org', 'hidden@example.org'])
    const raw = options.raw.toString('latin1')
    expect(raw).toMatch(/multipart\/signed; protocol="application\/pkcs7-signature"/)
    expect(raw).not.toMatch(/hidden@example\.org/)
  })

  it('does not sign when signing is switched off', async () => {
    await importP12(db, { data: fixture('tim-rsa.p12'), password: 'test123' })
    setSetting('smime.sign', '0')
    await send()
    expect(transportSendMail.mock.calls[0][0]).toMatchObject({ messageId: '<s1@me.example>' })
  })
})
