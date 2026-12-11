import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import * as openpgp from 'openpgp'
import {
  generateOwnKey,
  importOwnKey,
  importPeerKey,
  listOwnKeys,
  listPeerKeys,
  exportOwnKeyBackup,
  extendOwnKey,
  isExpired,
  refreshOwnKeyExpiry
} from '@main/pgp/keystore'
import { openSecureSource, parseSecureMail } from '@main/mail-security'
import { closeTestDb, createTestDb } from '../helpers/db'

/** A correspondent ("Anna") with her own key pair, outside Noctua. */
let anna: { privateKey: openpgp.PrivateKey; publicKey: openpgp.PublicKey }
let mallory: { privateKey: openpgp.PrivateKey; publicKey: openpgp.PublicKey }

beforeAll(async () => {
  const make = async (
    email: string
  ): Promise<{ privateKey: openpgp.PrivateKey; publicKey: openpgp.PublicKey }> => {
    const { privateKey, publicKey } = await openpgp.generateKey({
      type: 'ecc',
      curve: 'curve25519Legacy',
      userIDs: [{ name: email, email }],
      format: 'object'
    })
    return { privateKey, publicKey }
  }
  anna = await make('anna@example.org')
  mallory = await make('mallory@evil.example')
})

let db: Database.Database
beforeEach(() => {
  db = createTestDb()
})
afterEach(() => closeTestDb(db))

const AUTH_PASS =
  'Authentication-Results: mx.me.example; dkim=pass header.d=example.org; dmarc=pass header.from=example.org'

function headers(extra: string[] = []): string[] {
  return [
    'From: Anna <anna@example.org>',
    'To: Tim <tim@me.example>',
    'Date: Mon, 07 Dec 2026 10:00:00 +0100',
    'Message-ID: <x1@example.org>',
    ...extra
  ]
}

async function ownKey(): Promise<openpgp.PublicKey> {
  const info = await generateOwnKey(db, { accountId: null, name: 'Tim', email: 'tim@me.example' })
  return openpgp.readKey({ armoredKey: info.armoredPublic })
}

async function pgpMime(
  inner: string,
  recipient: openpgp.PublicKey,
  opts: { sign?: openpgp.PrivateKey; subject?: string } = {}
): Promise<Buffer> {
  const encrypted = await openpgp.encrypt({
    message: await openpgp.createMessage({ text: inner.replace(/\r?\n/g, '\r\n') }),
    encryptionKeys: recipient,
    signingKeys: opts.sign
  })
  return Buffer.from(
    [
      ...headers([AUTH_PASS]),
      `Subject: ${opts.subject ?? '...'}`,
      'MIME-Version: 1.0',
      'Content-Type: multipart/encrypted; protocol="application/pgp-encrypted"; boundary="b1"',
      '',
      '--b1',
      'Content-Type: application/pgp-encrypted',
      '',
      'Version: 1',
      '',
      '--b1',
      'Content-Type: application/octet-stream; name="encrypted.asc"',
      '',
      String(encrypted).trim(),
      '',
      '--b1--',
      ''
    ].join('\r\n')
  )
}

describe('PGP/MIME decryption', () => {
  it('decrypts to the inner body, keeps routing headers, verifies the inner signature', async () => {
    const me = await ownKey()
    await importPeerKey(db, anna.publicKey.armor())
    const source = await pgpMime(
      'Content-Type: text/plain; charset=utf-8\r\n\r\nGeheimes Angebot über 5 €\r\n',
      me,
      { sign: anna.privateKey }
    )
    const { parsed, security } = await parseSecureMail(db, source)
    expect(parsed.text?.trim()).toBe('Geheimes Angebot über 5 €')
    expect(parsed.from?.address).toBe('anna@example.org')
    expect(security).toMatchObject({
      format: 'pgp-mime',
      encrypted: true,
      decryption: 'ok',
      signature: 'valid',
      signerAddress: 'anna@example.org'
    })
  })

  it('uses the protected subject and decrypts attachments', async () => {
    const me = await ownKey()
    const inner = [
      'Content-Type: multipart/mixed; boundary="in"; protected-headers="v1"',
      'Subject: =?utf-8?Q?Vertrag_f=C3=BCr_M=C3=A4rz?=',
      '',
      '--in',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Anbei.',
      '--in',
      'Content-Type: application/pdf; name="vertrag.pdf"',
      'Content-Disposition: attachment; filename="vertrag.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from('%PDF-1.4 test').toString('base64'),
      '--in--',
      ''
    ].join('\r\n')
    const source = await pgpMime(inner, me)
    const { parsed, security } = await parseSecureMail(db, source)
    expect(parsed.subject).toBe('Vertrag für März')
    expect(security?.protectedSubject).toBe('Vertrag für März')
    expect(security?.signature).toBe('none')
    expect(parsed.attachments.map((a) => a.filename)).toEqual(['vertrag.pdf'])
    // Attachment extraction re-reads the raw source and must see the same parts
    const opened = await openSecureSource(db, source)
    expect(opened.toString('latin1')).toContain('vertrag.pdf')
  })

  it('reports a message it cannot open without leaking the ciphertext as body', async () => {
    const other = await openpgp.readKey({ armoredKey: mallory.publicKey.armor() })
    await ownKey()
    const source = await pgpMime('Content-Type: text/plain\r\n\r\nnicht für dich\r\n', other)
    const { parsed, security } = await parseSecureMail(db, source)
    expect(security).toMatchObject({ encrypted: true, decryption: 'failed' })
    expect(parsed.text).toBeNull()
    expect(parsed.attachments).toEqual([])
    expect(parsed.snippet).toContain('Verschlüsselte Nachricht')
  })

  it('flags a signature from a key that is not the sender’s', async () => {
    const me = await ownKey()
    await importPeerKey(db, mallory.publicKey.armor())
    // Mallory signs, but the From line says Anna — key for mallory is known
    const source = await pgpMime('Content-Type: text/plain\r\n\r\nHallo\r\n', me, {
      sign: mallory.privateKey
    })
    const { security } = await parseSecureMail(db, source)
    // Mallory's key is not a verification key for anna@ → unknown key
    expect(security?.signature).toBe('unknown_key')
  })
})

describe('PGP/MIME signed (multipart/signed)', () => {
  async function signedMail(body: string, signer: openpgp.PrivateKey): Promise<Buffer> {
    const signedPart = `Content-Type: text/plain; charset=utf-8\r\n\r\n${body}\r\n`
    const signature = await openpgp.sign({
      message: await openpgp.createMessage({ text: signedPart }),
      signingKeys: signer,
      detached: true
    })
    return Buffer.from(
      [
        ...headers([AUTH_PASS]),
        'Subject: Signiert',
        'MIME-Version: 1.0',
        'Content-Type: multipart/signed; micalg=pgp-sha256; protocol="application/pgp-signature"; boundary="s1"',
        '',
        '--s1',
        signedPart,
        '--s1',
        'Content-Type: application/pgp-signature; name="signature.asc"',
        '',
        String(signature).trim(),
        '',
        '--s1--',
        ''
      ].join('\r\n')
    )
  }

  it('verifies a valid signature from a known key', async () => {
    await importPeerKey(db, anna.publicKey.armor())
    const { parsed, security } = await parseSecureMail(
      db,
      await signedMail('Hallo Tim', anna.privateKey)
    )
    expect(parsed.text?.trim()).toBe('Hallo Tim')
    expect(security).toMatchObject({ encrypted: false, signature: 'valid' })
  })

  it('detects a modified body', async () => {
    await importPeerKey(db, anna.publicKey.armor())
    const source = (await signedMail('Bitte 100 € überweisen', anna.privateKey))
      .toString('utf8')
      .replace('100 €', '900 €')
    const { security } = await parseSecureMail(db, Buffer.from(source, 'utf8'))
    expect(security?.signature).toBe('invalid')
  })

  it('without the key: unknown, not valid', async () => {
    const { security } = await parseSecureMail(db, await signedMail('Hallo', anna.privateKey))
    expect(security?.signature).toBe('unknown_key')
  })
})

describe('Inline PGP', () => {
  it('decrypts a body that is a single armored block', async () => {
    const me = await ownKey()
    const armored = await openpgp.encrypt({
      message: await openpgp.createMessage({ text: 'Inline geheim' }),
      encryptionKeys: me
    })
    const source = Buffer.from(
      [...headers(), 'Subject: inline', 'Content-Type: text/plain', '', String(armored), ''].join(
        '\r\n'
      )
    )
    const { parsed, security } = await parseSecureMail(db, source)
    expect(parsed.text).toBe('Inline geheim')
    expect(parsed.html).toBeNull()
    expect(security).toMatchObject({ format: 'inline', encrypted: true, decryption: 'ok' })
  })

  it('does not decrypt an armored block mixed with other text (EFAIL)', async () => {
    const me = await ownKey()
    const armored = await openpgp.encrypt({
      message: await openpgp.createMessage({ text: 'geheim' }),
      encryptionKeys: me
    })
    const source = Buffer.from(
      [
        ...headers(),
        'Subject: gemischt',
        'Content-Type: text/plain',
        '',
        'Davor steht Text des Angreifers',
        String(armored),
        ''
      ].join('\r\n')
    )
    const { parsed, security } = await parseSecureMail(db, source)
    expect(security).toBeNull()
    expect(parsed.text).toContain('BEGIN PGP MESSAGE')
  })

  it('verifies a cleartext-signed message', async () => {
    await importPeerKey(db, anna.publicKey.armor())
    const signed = await openpgp.sign({
      message: await openpgp.createCleartextMessage({ text: 'Klartext mit Unterschrift' }),
      signingKeys: anna.privateKey
    })
    const source = Buffer.from(
      [...headers(), 'Subject: clear', 'Content-Type: text/plain', '', String(signed), ''].join(
        '\r\n'
      )
    )
    const { parsed, security } = await parseSecureMail(db, source)
    expect(parsed.text?.trim()).toBe('Klartext mit Unterschrift')
    expect(security).toMatchObject({ format: 'inline', encrypted: false, signature: 'valid' })
  })
})

describe('Autocrypt', () => {
  function autocryptMail(
    key: openpgp.PublicKey,
    auth: string | null,
    from = 'anna@example.org'
  ): Buffer {
    const keydata = Buffer.from(key.write()).toString('base64')
    const folded = keydata.match(/.{1,76}/g)!.join('\r\n ')
    return Buffer.from(
      [
        `From: Anna <${from}>`,
        'To: tim@me.example',
        'Subject: hi',
        ...(auth ? [auth] : []),
        `Autocrypt: addr=${from}; prefer-encrypt=mutual; keydata=\r\n ${folded}`,
        'Content-Type: text/plain',
        '',
        'Hallo',
        ''
      ].join('\r\n')
    )
  }

  it('learns the sender key from a verified sender', async () => {
    await parseSecureMail(db, autocryptMail(anna.publicKey, AUTH_PASS))
    expect(listPeerKeys(db)).toMatchObject([
      { address: 'anna@example.org', source: 'autocrypt', preferEncrypt: 'mutual' }
    ])
  })

  it('ignores Autocrypt headers when the sender domain is not authenticated', async () => {
    await parseSecureMail(db, autocryptMail(anna.publicKey, null))
    expect(listPeerKeys(db)).toEqual([])
  })

  it('ignores a key whose user ID does not match the sender', async () => {
    await parseSecureMail(db, autocryptMail(mallory.publicKey, AUTH_PASS))
    expect(listPeerKeys(db)).toEqual([])
  })
})

describe('Own keys', () => {
  it('generates a v4 Curve25519 key and keeps the private key locked', async () => {
    const info = await generateOwnKey(db, { accountId: null, name: 'Tim', email: 'Tim@Me.example' })
    expect(info.userIds).toEqual(['Tim <tim@me.example>'])
    const pub = await openpgp.readKey({ armoredKey: info.armoredPublic })
    expect(pub.keyPacket.version).toBe(4)
    const row = db.prepare('SELECT armored_private FROM pgp_own_keys').get() as {
      armored_private: string
    }
    expect((await openpgp.readPrivateKey({ armoredKey: row.armored_private })).isDecrypted()).toBe(
      false
    )
  })

  it('imports a passphrase-protected key and re-locks it', async () => {
    const { privateKey } = await openpgp.generateKey({
      userIDs: [{ email: 'tim@me.example' }],
      passphrase: 'alt',
      format: 'armored'
    })
    await expect(importOwnKey(db, { accountId: null, armored: privateKey })).rejects.toThrow(
      /Passwort/
    )
    const info = await importOwnKey(db, { accountId: null, armored: privateKey, passphrase: 'alt' })
    expect(listOwnKeys(db).map((k) => k.fingerprint)).toEqual([info.fingerprint])
  })

  it('backup is locked with the recovery code', async () => {
    const info = await generateOwnKey(db, { accountId: null, name: null, email: 'tim@me.example' })
    const { armored, recoveryCode } = await exportOwnKeyBackup(db, info.fingerprint)
    expect(recoveryCode).toMatch(/^\d{4}(-\d{4}){8}$/)
    const locked = await openpgp.readPrivateKey({ armoredKey: armored })
    const unlocked = await openpgp.decryptKey({ privateKey: locked, passphrase: recoveryCode })
    expect(unlocked.getFingerprint().toUpperCase()).toBe(info.fingerprint)
    expect(listOwnKeys(db)[0].backedUpAt).not.toBeNull()
  })
})

describe('Expired own keys', () => {
  async function expiredKey(): Promise<string> {
    const { privateKey } = await openpgp.generateKey({
      type: 'ecc',
      curve: 'curve25519Legacy',
      userIDs: [{ name: 'Tim', email: 'tim@me.example' }],
      keyExpirationTime: 365 * 86400,
      date: new Date(Date.now() - 3 * 365 * 86400_000),
      format: 'armored'
    })
    return privateKey
  }

  it('imports an expired key but reports the expiry', async () => {
    const info = await importOwnKey(db, { accountId: null, armored: await expiredKey() })
    expect(info.expiresAt).not.toBeNull()
    expect(isExpired(info)).toBe(true)
    expect(isExpired(listOwnKeys(db)[0])).toBe(true)
  })

  it('extends it: same fingerprint, no expiry, usable for encryption again', async () => {
    const info = await importOwnKey(db, { accountId: null, armored: await expiredKey() })
    const extended = await extendOwnKey(db, info.fingerprint)
    expect(extended.fingerprint).toBe(info.fingerprint)
    expect(extended.expiresAt).toBeNull()
    expect(listOwnKeys(db)).toHaveLength(1)
    const pub = await openpgp.readKey({ armoredKey: extended.armoredPublic })
    await expect(pub.getEncryptionKey()).resolves.toBeTruthy()
  })

  it('new keys never expire', async () => {
    const info = await generateOwnKey(db, { accountId: null, name: null, email: 'tim@me.example' })
    expect(info.expiresAt).toBeNull()
  })
})

describe('Key expiry backfill (migration 043)', () => {
  it('fills in the expiry of keys stored before the column existed', async () => {
    const { privateKey } = await openpgp.generateKey({
      userIDs: [{ email: 'tim@me.example' }],
      keyExpirationTime: 86400,
      date: new Date(Date.now() - 2 * 86400_000),
      format: 'armored'
    })
    const info = await importOwnKey(db, { accountId: null, armored: privateKey })
    db.prepare('UPDATE pgp_own_keys SET expires_at = NULL').run()
    expect(isExpired(listOwnKeys(db)[0])).toBe(false)
    await refreshOwnKeyExpiry(db)
    expect(listOwnKeys(db)[0]).toMatchObject({ fingerprint: info.fingerprint })
    expect(isExpired(listOwnKeys(db)[0])).toBe(true)
  })
})
