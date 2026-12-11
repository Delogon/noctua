import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3-multiple-ciphers'
import { deleteOwnCert, importP12, listOwnCerts } from '@main/smime/certstore'
import { parseSecureMail } from '@main/mail-security'
import { setSmimeTrustForTests } from '@main/smime/verify'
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

describe('Own S/MIME certificates', () => {
  it('imports a .p12 and assigns it to the account it names', async () => {
    const info = await importP12(db, { data: fixture('tim-rsa.p12'), password: 'test123' })
    expect(info).toMatchObject({ accountId, addresses: ['tim@me.example'] })
    expect(info.subject).toContain('Tim Test RSA')
    expect(listOwnCerts(db)).toHaveLength(1)
    // The private key is sealed, never stored as plain PKCS#8
    const row = db.prepare('SELECT sealed_key FROM smime_own_certs').get() as {
      sealed_key: Buffer
    }
    expect(row.sealed_key.includes(Buffer.from('PRIVATE KEY'))).toBe(false)
    deleteOwnCert(db, info.fingerprint)
    expect(listOwnCerts(db)).toHaveLength(0)
  })

  it('says why an import fails: wrong password, old encryption', async () => {
    await expect(
      importP12(db, { data: fixture('tim-ec.p12'), password: 'wrong' })
    ).rejects.toMatchObject({ reason: 'password' })
    await expect(
      importP12(db, { data: fixture('tim-legacy.p12'), password: 'wrong' })
    ).rejects.toMatchObject({ reason: 'password' })
    await expect(importP12(db, { data: Buffer.from('nope'), password: 'x' })).rejects.toMatchObject(
      { reason: 'format' }
    )
  })

  it('opens encrypted S/MIME once the certificate is there (RSA and EC)', async () => {
    const before = await parseSecureMail(db, fixture('enc-rsa.eml'))
    expect(before.security).toMatchObject({
      format: 'smime',
      encrypted: true,
      decryption: 'failed'
    })

    await importP12(db, { data: fixture('tim-rsa.p12'), password: 'test123' })
    await importP12(db, { data: fixture('tim-ec.p12'), password: 'test123' })
    for (const name of ['enc-rsa.eml', 'enc-ec.eml']) {
      const result = await parseSecureMail(db, fixture(name))
      expect(result.security).toMatchObject({ format: 'smime', encrypted: true, decryption: 'ok' })
      expect(result.parsed.text).toContain('Geheimer Text fuer Tim.')
    }
  })

  it('imports older .p12 files (3DES key, RC2-40 certificates)', async () => {
    const info = await importP12(db, { data: fixture('tim-legacy.p12'), password: 'test123' })
    expect(info.addresses).toContain('tim@me.example')
    expect(listOwnCerts(db)).toHaveLength(1)
    // The key really fits (it is the EC test certificate): its encrypted mail opens
    const result = await parseSecureMail(db, fixture('enc-ec.eml'))
    expect(result.security).toMatchObject({ encrypted: true, decryption: 'ok' })
    expect(result.parsed.text).toContain('Geheimer Text fuer Tim.')
    const { rc2CbcDecrypt, pkcs12Kdf } = await import('@main/smime/legacy-p12')
    expect(pkcs12Kdf('test123', Buffer.alloc(8), 1, 1, 24)).toHaveLength(24)
    expect(() => rc2CbcDecrypt(Buffer.alloc(5), 40, Buffer.alloc(8), Buffer.alloc(7))).toThrow()
  })
})
