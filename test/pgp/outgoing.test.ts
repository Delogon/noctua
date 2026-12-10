import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import * as openpgp from 'openpgp'
import { setSetting } from '@main/db'
import {
  addPostQuantumSubkey,
  importOwnKey,
  listOwnKeys,
  listPeerKeys,
  recentKeyChange,
  upsertPeerKey
} from '@main/pgp/keystore'
import { findRecipientKey, setLookupFetchForTests, wkdUrls, zbase32 } from '@main/pgp/lookup'
import {
  buildEncryptedMail,
  EncryptionUnavailableError,
  outgoingSecurity,
  planEncryption
} from '@main/pgp/outgoing'
import { parseAutocryptHeader } from '@main/pgp/mime'
import { parseSecureMail } from '@main/pgp/process'
import { buildNetworkConnections } from '@main/network-connections'
import { closeTestDb, createTestDb, seedAccount } from '../helpers/db'

let anna: { privateKey: openpgp.PrivateKey; publicKey: openpgp.PublicKey }
let bert: { privateKey: openpgp.PrivateKey; publicKey: openpgp.PublicKey }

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
  bert = await make('bert@example.net')
})

let db: Database.Database
let accountId: number
const ME = 'tim@me.example'

beforeEach(() => {
  db = createTestDb()
  accountId = seedAccount(db, { email: ME })
  setLookupFetchForTests(async () => {
    throw new Error('network not allowed in this test')
  })
})
afterEach(() => {
  setLookupFetchForTests(null)
  closeTestDb(db)
})

function message(extra: { bcc?: string[] } = {}): Parameters<typeof buildEncryptedMail>[0] {
  return {
    from: { name: 'Tim', address: ME },
    to: ['anna@example.org'],
    subject: 'Quarterly numbers',
    text: 'Hello Anna,\nthe numbers are attached.\n',
    html: '<p>Hello Anna,</p><p>the numbers are attached.</p>',
    messageId: '<m1@me.example>',
    date: new Date('2026-12-08T10:00:00Z'),
    inReplyTo: '<prev@example.org>',
    references: '<prev@example.org>',
    ...extra
  }
}

function armoredPart(raw: Buffer): string {
  const text = raw.toString('utf8')
  return text.slice(
    text.indexOf('-----BEGIN PGP MESSAGE-----'),
    text.indexOf('-----END PGP MESSAGE-----') + '-----END PGP MESSAGE-----'.length
  )
}

describe('Sending encrypted mail', () => {
  it('encrypts and signs as PGP/MIME with a protected subject', async () => {
    await upsertPeerKey(db, { address: 'anna@example.org', key: anna.publicKey, source: 'manual' })
    const security = await outgoingSecurity(db, { accountId, to: ['anna@example.org'], cc: [] }, ME)
    expect(security.encryption).not.toBeNull()
    expect(security.encryption!.hideRecipients).toBe(false)

    const raw = await buildEncryptedMail(message(), security.encryption!, security.autocrypt)
    const text = raw.toString('utf8')
    const outerHeaders = text.slice(0, text.indexOf('\r\n\r\n'))
    expect(outerHeaders).toMatch(/^Subject: \.\.\.$/m)
    expect(outerHeaders).toMatch(
      /multipart\/encrypted;[\s\S]*protocol="application\/pgp-encrypted"/
    )
    expect(outerHeaders).toMatch(/^Message-ID: <m1@me\.example>$/m)
    expect(outerHeaders).toMatch(/^In-Reply-To: <prev@example\.org>$/m)
    expect(outerHeaders).toMatch(/^Autocrypt: addr=tim@me\.example; prefer-encrypt=mutual;/m)
    expect(text).not.toContain('Quarterly numbers')
    expect(text).not.toContain('Hello Anna')

    // Anna, with any OpenPGP client: decrypts, sees the real subject inside
    const { data, signatures } = await openpgp.decrypt({
      message: await openpgp.readMessage({ armoredMessage: armoredPart(raw) }),
      decryptionKeys: anna.privateKey,
      verificationKeys: security.encryption!.signingKey.toPublic(),
      format: 'binary'
    })
    await expect(signatures[0].verified).resolves.toBe(true)
    const inner = Buffer.from(data as Uint8Array).toString('utf8')
    expect(inner).toMatch(/protected-headers="?v1"?/)
    expect(inner).toMatch(/^Subject: Quarterly numbers$/m)
    expect(inner).toContain('Hello Anna')
  })

  it('stays readable in Sent: the own key opens it, subject and signature check out', async () => {
    await upsertPeerKey(db, { address: 'anna@example.org', key: anna.publicKey, source: 'manual' })
    const security = await outgoingSecurity(db, { accountId, to: ['anna@example.org'], cc: [] }, ME)
    const raw = await buildEncryptedMail(message(), security.encryption!, security.autocrypt)

    const { parsed, security: info } = await parseSecureMail(db, raw)
    expect(info?.format).toBe('pgp-mime')
    expect(info?.decryption).toBe('ok')
    expect(info?.signature).toBe('valid')
    expect(parsed.subject).toBe('Quarterly numbers')
    expect(parsed.text).toContain('the numbers are attached')
  })

  it('hides recipient key IDs when there is a Bcc, and every recipient can still read it', async () => {
    await upsertPeerKey(db, { address: 'anna@example.org', key: anna.publicKey, source: 'manual' })
    await upsertPeerKey(db, { address: 'bert@example.net', key: bert.publicKey, source: 'manual' })
    const security = await outgoingSecurity(
      db,
      { accountId, to: ['anna@example.org'], cc: [], bcc: ['bert@example.net'] },
      ME
    )
    expect(security.encryption!.hideRecipients).toBe(true)
    const raw = await buildEncryptedMail(
      message({ bcc: ['bert@example.net'] }),
      security.encryption!,
      security.autocrypt
    )
    expect(raw.toString('utf8')).not.toMatch(/^Bcc:/im)
    const msg = await openpgp.readMessage({ armoredMessage: armoredPart(raw) })
    expect(msg.getEncryptionKeyIDs().every((id) => id.isWildcard())).toBe(true)
    for (const reader of [anna, bert]) {
      const { data } = await openpgp.decrypt({
        message: await openpgp.readMessage({ armoredMessage: armoredPart(raw) }),
        decryptionKeys: reader.privateKey
      })
      expect(String(data)).toContain('Hello Anna')
    }
  })
})

describe('Deciding whether to encrypt', () => {
  it('creates the account key on first use and sends it via Autocrypt', async () => {
    expect(listOwnKeys(db)).toHaveLength(0)
    const security = await outgoingSecurity(
      db,
      { accountId, to: ['nokey@example.org'], cc: [] },
      ME
    )
    expect(security.encryption).toBeNull()
    const own = listOwnKeys(db)
    expect(own).toHaveLength(1)
    expect(own[0].accountId).toBe(accountId)
    const header = parseAutocryptHeader(security.autocrypt!)
    expect(header?.addr).toBe(ME)
    const key = await openpgp.readKey({ binaryKey: header!.keydata })
    expect(key.getFingerprint().toUpperCase()).toBe(own[0].fingerprint)
    expect(key.isPrivate()).toBe(false)
  })

  it('goes out plain when one recipient has no key', async () => {
    await upsertPeerKey(db, { address: 'anna@example.org', key: anna.publicKey, source: 'manual' })
    const plan = await planEncryption(db, {
      accountId,
      recipients: ['anna@example.org', 'Nokey@Example.org'],
      lookup: false
    })
    expect(plan).toMatchObject({ possible: false, encrypt: false, missingOwnKey: false })
    expect(plan.recipients).toEqual([
      { address: 'anna@example.org', state: 'key', keyChangedAt: null },
      { address: 'nokey@example.org', state: 'missing', keyChangedAt: null }
    ])
  })

  it('points out a key that quietly replaced an earlier one', async () => {
    const day = 24 * 60 * 60 * 1000
    const now = Date.now()
    await upsertPeerKey(db, {
      address: 'anna@example.org',
      key: anna.publicKey,
      source: 'autocrypt',
      seenAt: now - 90 * day
    })
    const plan = async (): Promise<number | null> =>
      (await planEncryption(db, { accountId, recipients: ['anna@example.org'], lookup: false }))
        .recipients[0].keyChangedAt
    expect(await plan()).toBeNull()

    const { publicKey: newKey } = await openpgp.generateKey({
      type: 'ecc',
      curve: 'curve25519Legacy',
      userIDs: [{ email: 'anna@example.org' }],
      format: 'object'
    })
    await upsertPeerKey(db, {
      address: 'anna@example.org',
      key: newKey,
      source: 'autocrypt',
      seenAt: now - day
    })
    expect(await plan()).toBe(now - day)
    // Older than 30 days: no longer news
    expect(
      recentKeyChange(db, 'anna@example.org', newKey.getFingerprint(), now + 31 * day)
    ).toBeNull()
    // Added by hand: the user knows
    db.prepare("UPDATE pgp_peer_keys SET source = 'manual' WHERE fingerprint = ?").run(
      newKey.getFingerprint().toUpperCase()
    )
    expect(await plan()).toBeNull()
  })

  it('refuses an explicit "encrypt" it cannot honour instead of sending plain', async () => {
    await expect(
      outgoingSecurity(db, { accountId, to: ['nokey@example.org'], cc: [], encrypt: true }, ME)
    ).rejects.toBeInstanceOf(EncryptionUnavailableError)
  })

  it('respects the settings: no automatic encryption, no Autocrypt, no key creation', async () => {
    await upsertPeerKey(db, { address: 'anna@example.org', key: anna.publicKey, source: 'manual' })
    setSetting('pgp.encryptDefault', '0')
    setSetting('pgp.autocrypt', '0')
    const plain = await outgoingSecurity(db, { accountId, to: ['anna@example.org'], cc: [] }, ME)
    expect(plain).toEqual({ autocrypt: null, encryption: null, smime: null })
    expect(listOwnKeys(db)).toHaveLength(0)

    setSetting('pgp.autocrypt', '1')
    const auto = await planEncryption(db, {
      accountId,
      recipients: ['anna@example.org'],
      lookup: false
    })
    expect(auto).toMatchObject({ possible: true, encrypt: false })
    const forced = await outgoingSecurity(
      db,
      { accountId, to: ['anna@example.org'], cc: [], encrypt: true },
      ME
    )
    expect(forced.encryption).not.toBeNull()
    // Without "encrypt by default" the header does not claim prefer-encrypt=mutual
    expect(forced.autocrypt).not.toContain('prefer-encrypt')
  })

  it('switched off in the composer: plain even though every key is there', async () => {
    await upsertPeerKey(db, { address: 'anna@example.org', key: anna.publicKey, source: 'manual' })
    const security = await outgoingSecurity(
      db,
      { accountId, to: ['anna@example.org'], cc: [], encrypt: false },
      ME
    )
    expect(security.encryption).toBeNull()
    expect(security.autocrypt).toContain('addr=tim@me.example')
  })
})

describe('Key lookup', () => {
  it('builds WKD URLs with the z-base-32 hash of the local part', () => {
    // Test vector from draft-koch-openpgp-webkey-service
    expect(wkdUrls('Joe.Doe@Example.ORG')).toEqual({
      advanced:
        'https://openpgpkey.example.org/.well-known/openpgpkey/example.org/hu/iy9q119eutrkn8s1mk4r39qejnbu3n5q?l=Joe.Doe',
      direct:
        'https://example.org/.well-known/openpgpkey/hu/iy9q119eutrkn8s1mk4r39qejnbu3n5q?l=Joe.Doe'
    })
    expect(zbase32(Buffer.from([0]))).toBe('yy')
  })

  it('finds a key via WKD, stores it, and does not ask again', async () => {
    const calls: string[] = []
    setLookupFetchForTests(async (url) => {
      calls.push(url)
      return new Response(anna.publicKey.write(), { status: 200 })
    })
    const key = await findRecipientKey(db, 'anna@example.org', { lookup: true })
    expect(key?.getFingerprint()).toBe(anna.publicKey.getFingerprint())
    expect(calls[0]).toMatch(/^https:\/\/openpgpkey\.example\.org\/\.well-known\/openpgpkey\//)
    expect(listPeerKeys(db)).toMatchObject([{ address: 'anna@example.org', source: 'wkd' }])
    await findRecipientKey(db, 'anna@example.org', { lookup: true })
    expect(calls).toHaveLength(1)
  })

  it('falls back to keys.openpgp.org and rejects keys for another address', async () => {
    const calls: string[] = []
    setLookupFetchForTests(async (url) => {
      calls.push(url)
      if (url.includes('keys.openpgp.org')) return new Response(anna.publicKey.armor())
      if (url.includes('openpgpkey.example.org')) return new Response('', { status: 404 })
      throw new Error('unexpected')
    })
    expect(await findRecipientKey(db, 'anna@example.org', { lookup: true })).not.toBeNull()
    expect(listPeerKeys(db)[0].source).toBe('keyserver')

    // A server answering with someone else's key for bert gets nowhere
    expect(await findRecipientKey(db, 'bert@example.net', { lookup: true })).toBeNull()
    const before = calls.length
    expect(await findRecipientKey(db, 'bert@example.net', { lookup: true })).toBeNull()
    expect(calls.length).toBe(before) // the miss is remembered
  })

  it('makes no request in Local only or when switched off', async () => {
    let called = false
    setLookupFetchForTests(async () => {
      called = true
      return new Response(anna.publicKey.write())
    })
    setSetting('privacy.localOnly', '1')
    expect(await findRecipientKey(db, 'anna@example.org', { lookup: true })).toBeNull()
    setSetting('privacy.localOnly', '0')
    setSetting('pgp.keyLookup', 'off')
    expect(await findRecipientKey(db, 'anna@example.org', { lookup: true })).toBeNull()
    expect(called).toBe(false)
  })

  it('WKD only: never asks the keyserver', async () => {
    const calls: string[] = []
    setLookupFetchForTests(async (url) => {
      calls.push(url)
      return new Response('', { status: 404 })
    })
    setSetting('pgp.keyLookup', 'wkd')
    expect(await findRecipientKey(db, 'anna@example.org', { lookup: true })).toBeNull()
    expect(calls.some((u) => u.includes('keys.openpgp.org'))).toBe(false)
  })
})

describe('Network list', () => {
  const base = {
    accounts: [],
    profiles: [],
    taskProfiles: { triage: 'apple', draft: 'apple', stt: 'apple', decision: '' } as const,
    feed: { mode: 'off' } as never,
    autoUpdates: false,
    embeddingsCached: true
  }
  const keys = (input: Partial<Parameters<typeof buildNetworkConnections>[0]>): string[] =>
    buildNetworkConnections({ ...base, localOnly: false, ...input })
      .filter((c) => c.kind === 'keys')
      .map((c) => `${c.host}:${c.status}`)

  it('lists the key lookups honestly', () => {
    expect(keys({})).toEqual([
      'openpgpkey.<recipient domain>:on-demand',
      'keys.openpgp.org:on-demand'
    ])
    expect(keys({ keyLookup: 'wkd' })).toEqual([
      'openpgpkey.<recipient domain>:on-demand',
      'keys.openpgp.org:off'
    ])
    expect(keys({ localOnly: true })).toEqual([
      'openpgpkey.<recipient domain>:blocked',
      'keys.openpgp.org:blocked'
    ])
  })
})

describe('Post-quantum (RFC 9980)', () => {
  const PQ = openpgp.enums.publicKey.pqc_mlkem_x25519

  async function pqContact(email: string): Promise<openpgp.PrivateKey> {
    const { privateKey } = await openpgp.generateKey({
      type: 'ecc',
      curve: 'curve25519Legacy',
      userIDs: [{ email }],
      subkeys: [{}, { type: 'pqc' }],
      format: 'object'
    })
    return privateKey
  }

  it('new keys get an ML-KEM-768+X25519 subkey next to X25519, on a v4 key', async () => {
    await outgoingSecurity(db, { accountId, to: ['nokey@example.org'], cc: [] }, ME)
    const key = await openpgp.readKey({ armoredKey: listOwnKeys(db)[0].armoredPublic })
    expect(key.keyPacket.version).toBe(4)
    expect(key.subkeys.map((s) => s.keyPacket.algorithm)).toEqual([
      openpgp.enums.publicKey.ecdh,
      PQ
    ])
    expect(listOwnKeys(db)[0].origin).toBe('generated')
  })

  it('encrypts quantum-safe when every recipient has a post-quantum key', async () => {
    const carla = await pqContact('carla@example.org')
    await upsertPeerKey(db, {
      address: 'carla@example.org',
      key: carla.toPublic(),
      source: 'manual'
    })
    const plan = await planEncryption(db, {
      accountId,
      recipients: ['carla@example.org'],
      lookup: false
    })
    expect(plan).toMatchObject({ encrypt: true, postQuantum: true })

    const security = await outgoingSecurity(
      db,
      { accountId, to: ['carla@example.org'], cc: [] },
      ME
    )
    const raw = await buildEncryptedMail(
      { ...message(), to: ['carla@example.org'] },
      security.encryption!,
      security.autocrypt
    )
    const msg = await openpgp.readMessage({ armoredMessage: armoredPart(raw) })
    const algos = msg.packets
      .filterByTag(openpgp.enums.packet.publicKeyEncryptedSessionKey)
      .map((p) => (p as openpgp.PublicKeyEncryptedSessionKeyPacket).publicKeyAlgorithm)
    expect(algos).toEqual([PQ, PQ])
    const { data } = await openpgp.decrypt({ message: msg, decryptionKeys: carla })
    expect(String(data)).toContain('Hello Anna')
    // The Sent copy still opens with the own (post-quantum) key
    expect((await parseSecureMail(db, raw)).security?.decryption).toBe('ok')
  })

  it('is not called quantum-safe when one recipient only has a classic key', async () => {
    const carla = await pqContact('carla@example.org')
    await upsertPeerKey(db, {
      address: 'carla@example.org',
      key: carla.toPublic(),
      source: 'manual'
    })
    await upsertPeerKey(db, { address: 'anna@example.org', key: anna.publicKey, source: 'manual' })
    const plan = await planEncryption(db, {
      accountId,
      recipients: ['carla@example.org', 'anna@example.org'],
      lookup: false
    })
    expect(plan).toMatchObject({ encrypt: true, postQuantum: false })
  })

  it('upgrades keys Noctua made earlier, but never an imported key on its own', async () => {
    setSetting('pgp.postQuantum', '0')
    await outgoingSecurity(db, { accountId, to: ['nokey@example.org'], cc: [] }, ME)
    const before = listOwnKeys(db)[0]
    const classic = await openpgp.readKey({ armoredKey: before.armoredPublic })
    expect(classic.subkeys.map((s) => s.keyPacket.algorithm)).not.toContain(PQ)

    setSetting('pgp.postQuantum', '1')
    await outgoingSecurity(db, { accountId, to: ['nokey@example.org'], cc: [] }, ME)
    const after = listOwnKeys(db)[0]
    expect(after.fingerprint).toBe(before.fingerprint)
    const upgraded = await openpgp.readKey({ armoredKey: after.armoredPublic })
    expect(upgraded.subkeys.map((s) => s.keyPacket.algorithm)).toContain(PQ)

    // Imported key: stays classic until the user asks
    const other = seedAccount(db, { email: 'anna@example.org' })
    await importOwnKey(db, { accountId: other, armored: anna.privateKey.armor() })
    await outgoingSecurity(
      db,
      { accountId: other, to: ['nokey@example.org'], cc: [] },
      'anna@example.org'
    )
    const imported = listOwnKeys(db).find((k) => k.accountId === other)!
    expect(imported.origin).toBe('imported')
    const stillClassic = await openpgp.readKey({ armoredKey: imported.armoredPublic })
    expect(stillClassic.subkeys.map((s) => s.keyPacket.algorithm)).not.toContain(PQ)
    await addPostQuantumSubkey(db, imported.fingerprint)
    const optedIn = await openpgp.readKey({
      armoredKey: listOwnKeys(db).find((k) => k.accountId === other)!.armoredPublic
    })
    expect(optedIn.subkeys.map((s) => s.keyPacket.algorithm)).toContain(PQ)
  })
})

describe('Sharing the post-quantum part', () => {
  const PQ = openpgp.enums.publicKey.pqc_mlkem_x25519
  const sharedAlgos = async (autocrypt: string): Promise<number[]> => {
    const key = await openpgp.readKey({ binaryKey: parseAutocryptHeader(autocrypt)!.keydata })
    return key.subkeys.map((s) => s.keyPacket.algorithm)
  }

  it('classic contacts (and unknown ones) get the key without the ML-KEM subkey', async () => {
    await upsertPeerKey(db, { address: 'anna@example.org', key: anna.publicKey, source: 'manual' })
    const toAnna = await outgoingSecurity(db, { accountId, to: ['anna@example.org'], cc: [] }, ME)
    expect(await sharedAlgos(toAnna.autocrypt!)).not.toContain(PQ)
    const toNobody = await outgoingSecurity(db, { accountId, to: ['new@example.org'], cc: [] }, ME)
    expect(await sharedAlgos(toNobody.autocrypt!)).not.toContain(PQ)
    // …but the mail to Anna is still encrypted to our full key for the Sent copy
    expect(toAnna.encryption).not.toBeNull()
  })

  it('RFC 9980 contacts get the full key', async () => {
    const { privateKey: carla } = await openpgp.generateKey({
      type: 'ecc',
      curve: 'curve25519Legacy',
      userIDs: [{ email: 'carla@example.org' }],
      subkeys: [{}, { type: 'pqc' }],
      format: 'object'
    })
    await upsertPeerKey(db, {
      address: 'carla@example.org',
      key: carla.toPublic(),
      source: 'manual'
    })
    const security = await outgoingSecurity(
      db,
      { accountId, to: ['carla@example.org'], cc: [] },
      ME
    )
    expect(await sharedAlgos(security.autocrypt!)).toContain(PQ)
  })
})
