import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3-multiple-ciphers'
import { importP12, signingCertFor } from '@main/smime/certstore'
import { buildSmimeEncryptedMail, buildSmimeSignedMail } from '@main/smime/sign'
import { setSmimeTrustForTests } from '@main/smime/verify'
import { canEncryptTo, peerCertFor, rememberPeerCert } from '@main/smime/peers'
import { parseSecureMail } from '@main/mail-security'
import { closeTestDb, createTestDb, seedAccount } from '../helpers/db'

const fixture = (name: string): Buffer => readFileSync(join(__dirname, 'fixtures', name))

let db: Database.Database
let accountId: number

beforeEach(() => {
  db = createTestDb()
  accountId = seedAccount(db, { email: 'tim@me.example' })
  setSmimeTrustForTests([fixture('test-ca.pem').toString('utf8')])
})
afterEach(() => {
  setSmimeTrustForTests(null)
  closeTestDb(db)
})

const message = {
  from: { name: 'Tim', address: 'tim@me.example' },
  to: ['tim@me.example'],
  subject: 'Vertraulich',
  text: 'Geheime Grüße\n',
  messageId: '<enc-1@me.example>',
  date: new Date('2026-12-09T09:00:00Z')
}

describe('S/MIME encryption when sending', () => {
  for (const p12 of ['tim-rsa.p12', 'tim-ec.p12']) {
    it(`encrypts signed mail that the recipient opens (${p12})`, async () => {
      await importP12(db, { data: fixture(p12), password: 'test123' })
      const signer = signingCertFor(db, accountId)!
      const raw = await buildSmimeEncryptedMail(message, signer, [signer.certificate], null)
      if (process.env.SMIME_DUMP) writeFileSync(`${process.env.SMIME_DUMP}/${p12}.eml`, raw)
      const text = raw.toString('latin1')
      expect(text).toMatch(/application\/pkcs7-mime; smime-type=enveloped-data/)
      expect(text).not.toContain('Geheime')
      const read = await parseSecureMail(db, raw)
      expect(read.security).toMatchObject({
        format: 'smime',
        encrypted: true,
        signature: 'valid',
        signerAddress: 'tim@me.example'
      })
      expect(read.parsed.text).toContain('Geheime Grüße')
      expect(read.parsed.subject).toBe('Vertraulich')
    })
  }

  it('learns a certificate from a good signature, for its own address only', async () => {
    await importP12(db, { data: fixture('tim-rsa.p12'), password: 'test123' })
    const signer = signingCertFor(db, accountId)!
    expect(canEncryptTo(signer.certificate)).toBe(true)
    expect(rememberPeerCert(db, 'someone@else.example', signer.certificate)).toBe(false)
    db.prepare('DELETE FROM smime_peer_certs').run()
    const signed = await buildSmimeSignedMail(message, signer, null)
    await parseSecureMail(db, signed)
    expect(peerCertFor(db, 'tim@me.example')?.equals(signer.certificate)).toBe(true)
    // Expired by then: not used
    expect(peerCertFor(db, 'tim@me.example', Date.parse('2127-01-01'))).toBeNull()
  })

  it('does not learn from an untrusted signature', async () => {
    await importP12(db, { data: fixture('tim-rsa.p12'), password: 'test123' })
    const signer = signingCertFor(db, accountId)!
    const signed = await buildSmimeSignedMail(message, signer, null)
    setSmimeTrustForTests([])
    await parseSecureMail(db, signed)
    expect(peerCertFor(db, 'tim@me.example')).toBeNull()
  })
})

describe('certificate purpose (RFC 8550, 4.4)', () => {
  const pem = (name: string): Buffer => {
    const text = fixture(name).toString('utf8')
    const b64 = text.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
    return Buffer.from(b64, 'base64')
  }
  it('accepts email certificates and refuses one made for a web server', async () => {
    const { certificateAllows } = await import('@main/smime/verify')
    expect(certificateAllows(pem('server-eku.pem'), 'sign')).toBe(false)
    expect(certificateAllows(pem('server-eku.pem'), 'encrypt')).toBe(false)
    expect(certificateAllows(pem('sign-only.pem'), 'sign')).toBe(true)
    expect(certificateAllows(pem('sign-only.pem'), 'encrypt')).toBe(false)
    expect(certificateAllows(pem('enc-only.pem'), 'encrypt')).toBe(true)
    expect(certificateAllows(pem('enc-only.pem'), 'sign')).toBe(false)
    expect(canEncryptTo(pem('sign-only.pem'))).toBe(false)
  })
})
