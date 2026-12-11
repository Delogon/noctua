import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setSmimeTrustForTests, verifySmime } from '@main/smime/verify'
import {
  decodeTransferEncoding,
  headerValue,
  parseContentType,
  parseHeaders,
  splitEntity,
  splitMultipart,
  toCrlf
} from '@main/pgp/mime'

const fixture = (name: string): Buffer => readFileSync(join(__dirname, 'fixtures', name))
const CA = fixture('test-ca.pem').toString('utf8')

function detachedParts(source: Buffer): { content: Buffer; signature: Buffer } {
  const outer = splitEntity(source)
  const type = parseContentType(headerValue(parseHeaders(outer.headers), 'content-type'))
  const parts = splitMultipart(outer.body, type.params.boundary!)
  const sig = splitEntity(parts[1])
  return {
    content: toCrlf(parts[0]),
    signature: decodeTransferEncoding(sig.body, 'base64')
  }
}

afterEach(() => setSmimeTrustForTests(null))

describe('S/MIME signature check', () => {
  it('accepts a detached signature from a trusted CA whose certificate names the sender', async () => {
    setSmimeTrustForTests([CA])
    const { content, signature } = detachedParts(fixture('detached.eml'))
    const { result } = await verifySmime(signature, content, 'anna@example.org')
    expect(result.status).toBe('valid')
    expect(result.addresses).toEqual(['anna@example.org'])
    expect(result.fingerprint).toMatch(/^[0-9A-F]{64}$/)
  })

  it('flags a changed body as invalid', async () => {
    setSmimeTrustForTests([CA])
    const { content, signature } = detachedParts(fixture('detached.eml'))
    const tampered = Buffer.from(content.toString('latin1').replace('Hallo', 'Hallo!'), 'latin1')
    expect((await verifySmime(signature, tampered, 'anna@example.org')).result.status).toBe(
      'invalid'
    )
  })

  it('an unknown CA is untrusted, a foreign sender a mismatch', async () => {
    setSmimeTrustForTests([])
    const { content, signature } = detachedParts(fixture('detached.eml'))
    expect((await verifySmime(signature, content, 'anna@example.org')).result.status).toBe(
      'untrusted'
    )
    setSmimeTrustForTests([CA])
    expect((await verifySmime(signature, content, 'mallory@example.org')).result.status).toBe(
      'mismatch'
    )
  })

  it('opaque signed-data: verifies and returns the signed content', async () => {
    setSmimeTrustForTests([CA])
    const outer = splitEntity(fixture('opaque.eml'))
    const der = decodeTransferEncoding(outer.body, 'base64')
    const { result, content } = await verifySmime(der, null, 'anna@example.org')
    expect(result.status).toBe('valid')
    expect(content?.toString('utf8')).toContain('Hallo Tim, signed with S/MIME.')
  })

  it('garbage is invalid, never a crash', async () => {
    expect(
      (await verifySmime(Buffer.from('not cms'), Buffer.from('x'), 'a@b.c')).result.status
    ).toBe('invalid')
  })
})

describe('S/MIME in the reading path', () => {
  it('shows a signed email as signed by the sender, with its text', async () => {
    setSmimeTrustForTests([CA])
    const { createTestDb, closeTestDb } = await import('../helpers/db')
    const { parseSecureMail } = await import('@main/mail-security')
    const db = createTestDb()
    try {
      const detached = await parseSecureMail(db, fixture('detached.eml'))
      expect(detached.security).toMatchObject({
        format: 'smime',
        encrypted: false,
        signature: 'valid',
        signerAddress: 'anna@example.org'
      })
      expect(detached.parsed.text).toContain('Hallo Tim')
      const opaque = await parseSecureMail(db, fixture('opaque.eml'))
      expect(opaque.security).toMatchObject({ format: 'smime', signature: 'valid' })
      expect(opaque.parsed.text).toContain('Hallo Tim')
      expect(opaque.parsed.subject).toBe('S/MIME opaque')
    } finally {
      closeTestDb(db)
    }
  })

  it('encrypted S/MIME stays locked and says so', async () => {
    const { createTestDb, closeTestDb } = await import('../helpers/db')
    const { parseSecureMail } = await import('@main/mail-security')
    const db = createTestDb()
    try {
      const raw = Buffer.from(
        'From: anna@example.org\r\nTo: tim@me.example\r\nSubject: secret\r\nMIME-Version: 1.0\r\n' +
          'Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name="smime.p7m"\r\n' +
          'Content-Transfer-Encoding: base64\r\n\r\nMIAGCSqGSIb3DQEHA6CAMIACAQAx\r\n'
      )
      const result = await parseSecureMail(db, raw)
      expect(result.security).toMatchObject({
        format: 'smime',
        encrypted: true,
        decryption: 'failed'
      })
      expect(result.parsed.text).toBeNull()
    } finally {
      closeTestDb(db)
    }
  })
})
