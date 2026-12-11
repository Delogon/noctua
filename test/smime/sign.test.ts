import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3-multiple-ciphers'
import { importP12, signingCertFor } from '@main/smime/certstore'
import { buildSmimeSignedMail } from '@main/smime/sign'
import { setSmimeTrustForTests } from '@main/smime/verify'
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
  from: { name: 'Tim Tëst', address: 'tim@me.example' },
  to: ['anna@example.org'],
  subject: 'Grüße, signiert',
  text: 'Hallo Anna,\n\nschöne Grüße.\n',
  html: '<p>Hallo Anna,</p><p>schöne <b>Grüße</b>.</p>',
  messageId: '<signed-1@me.example>',
  date: new Date('2026-12-08T22:00:00Z')
}

describe('Sending S/MIME signed email', () => {
  it('has no signing certificate until one is imported', () => {
    expect(signingCertFor(db, accountId)).toBeNull()
  })

  for (const p12 of ['tim-rsa.p12', 'tim-ec.p12']) {
    it(`signs so that a reader sees "signed by" (${p12})`, async () => {
      await importP12(db, { data: fixture(p12), password: 'test123' })
      const signer = signingCertFor(db, accountId)!
      expect(signer).not.toBeNull()
      const raw = await buildSmimeSignedMail(message, signer, null)
      const text = raw.toString('latin1')
      expect(text).toMatch(/multipart\/signed; protocol="application\/pkcs7-signature"/)
      expect(text).not.toMatch(/^Bcc:/m)

      const read = await parseSecureMail(db, raw)
      expect(read.security).toMatchObject({
        format: 'smime',
        encrypted: false,
        signature: 'valid',
        signerAddress: 'tim@me.example'
      })
      expect(read.parsed.subject).toBe('Grüße, signiert')
      expect(read.parsed.text).toContain('schöne Grüße')
    })
  }
})
