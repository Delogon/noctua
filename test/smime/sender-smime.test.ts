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

describe('sendMail encrypts with S/MIME when everyone has a certificate', () => {
  it('chooses S/MIME, says so in the plan, and keeps the Sent copy readable', async () => {
    await importP12(db, { data: fixture('tim-rsa.p12'), password: 'test123' })
    const { signingCertFor } = await import('@main/smime/certstore')
    const { rememberPeerCert } = await import('@main/smime/peers')
    const { planEncryption } = await import('@main/mail-security')
    const own = signingCertFor(db, accountId)!
    // The test certificate only names tim@me.example: mail to oneself
    rememberPeerCert(db, 'tim@me.example', own.certificate)
    const plan = await planEncryption(db, {
      accountId,
      recipients: ['tim@me.example'],
      lookup: false
    })
    expect(plan).toMatchObject({ possible: true, encrypt: true, method: 'smime' })

    await sendMail(db, {
      accountId,
      to: ['tim@me.example'],
      cc: [],
      subject: 'Vertraulich',
      textBody: 'Geheim',
      messageId: '<s2@me.example>'
    })
    const { raw } = transportSendMail.mock.calls[0][0] as unknown as { raw: Buffer }
    const text = raw.toString('latin1')
    expect(text).toMatch(/smime-type=enveloped-data/)
    expect(text).not.toMatch(/^Autocrypt:/im)
    expect(text).not.toContain('Geheim')
    const { parseSecureMail } = await import('@main/mail-security')
    const { setSmimeTrustForTests } = await import('@main/smime/verify')
    setSmimeTrustForTests([fixture('test-ca.pem').toString('utf8')])
    try {
      const read = await parseSecureMail(db, raw)
      expect(read.security).toMatchObject({ encrypted: true, signature: 'valid' })
      expect(read.parsed.text).toContain('Geheim')
    } finally {
      setSmimeTrustForTests(null)
    }
  })

  it('omits Autocrypt on S/MIME encrypted mail even when pgp.autocrypt is enabled', async () => {
    setSetting('pgp.autocrypt', '1')
    await importP12(db, { data: fixture('tim-rsa.p12'), password: 'test123' })
    const { X509Certificate } = await import('node:crypto')
    const { rememberPeerCert } = await import('@main/smime/peers')
    const { listOwnKeys } = await import('@main/pgp/keystore')
    const peerCert = new X509Certificate(fixture('enc-only.pem'))
    expect(rememberPeerCert(db, 'anna@example.org', peerCert.raw)).toBe(true)
    await sendMail(db, {
      accountId,
      to: ['anna@example.org'],
      cc: [],
      subject: 'S/MIME ohne Autocrypt',
      textBody: 'Vertraulich',
      messageId: '<s2b@me.example>'
    })
    expect(listOwnKeys(db).length).toBeGreaterThan(0)
    const { raw } = transportSendMail.mock.calls[0][0] as unknown as { raw: Buffer }
    const text = raw.toString('latin1')
    expect(text).toMatch(/smime-type=enveloped-data/)
    const headerBlock = text.split(/\r?\n\r?\n/, 1)[0]
    expect(headerBlock).not.toMatch(/^Autocrypt:/im)
  })

  it('an explicit "send unencrypted" stays unencrypted (signed only)', async () => {
    await importP12(db, { data: fixture('tim-rsa.p12'), password: 'test123' })
    const { signingCertFor } = await import('@main/smime/certstore')
    const { rememberPeerCert } = await import('@main/smime/peers')
    rememberPeerCert(db, 'tim@me.example', signingCertFor(db, accountId)!.certificate)
    await sendMail(db, {
      accountId,
      to: ['tim@me.example'],
      cc: [],
      subject: 'Offen',
      textBody: 'Hallo',
      messageId: '<s3@me.example>',
      encrypt: false
    })
    const { raw } = transportSendMail.mock.calls[0][0] as unknown as { raw: Buffer }
    expect(raw.toString('latin1')).toMatch(/multipart\/signed/)
  })
})
