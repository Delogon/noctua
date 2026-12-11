import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import * as openpgp from 'openpgp'
import { getSetting, setSetting } from '@main/db'
import { __setOrgConfigForTest } from '@main/org-config'
import { applyOrgDefaults } from '@main/org-defaults'
import { encryptionRequired, keyserverHost, managedSettingKeys } from '@main/org-policy'
import { upsertPeerKey } from '@main/pgp/keystore'
import { findRecipientKey, setLookupFetchForTests } from '@main/pgp/lookup'
import { EncryptionUnavailableError, outgoingSecurity, planEncryption } from '@main/mail-security'
import { buildNetworkConnections } from '@main/network-connections'
import { orgConfigSchema, type OrgConfig } from '@shared/org-config'
import { closeTestDb, createTestDb, seedAccount } from '../helpers/db'

let anna: openpgp.PublicKey

beforeAll(async () => {
  const { publicKey } = await openpgp.generateKey({
    type: 'ecc',
    curve: 'curve25519Legacy',
    userIDs: [{ email: 'anna@example.org' }],
    format: 'object'
  })
  anna = publicKey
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
  __setOrgConfigForTest(undefined)
  setLookupFetchForTests(null)
  closeTestDb(db)
})

const org = (encryption: OrgConfig['encryption']): OrgConfig => {
  const config = orgConfigSchema.parse({ encryption })
  __setOrgConfigForTest(config)
  return config
}

describe('Org config: encryption', () => {
  it('rejects unknown fields and bad keyserver names at build time', () => {
    expect(orgConfigSchema.safeParse({ encryption: { requireEncrypt: true } }).success).toBe(false)
    expect(orgConfigSchema.safeParse({ encryption: { keyserver: 'https://x' } }).success).toBe(
      false
    )
    expect(
      orgConfigSchema.safeParse({ encryption: { keyserver: 'keys.acme.example' } }).success
    ).toBe(true)
  })

  it('without an org config nothing changes', () => {
    __setOrgConfigForTest(null)
    applyOrgDefaults('en-US')
    expect(getSetting('pgp.keyLookup')).toBeNull()
    expect(managedSettingKeys()).toEqual([])
    expect(encryptionRequired()).toBe(false)
    expect(keyserverHost()).toBe('keys.openpgp.org')
  })

  it('presets are defaults: a user choice wins', () => {
    setSetting('pgp.keyLookup', 'wkd+keyserver')
    org({ keyLookup: 'off', postQuantum: false })
    applyOrgDefaults('en-US')
    expect(getSetting('pgp.keyLookup')).toBe('wkd+keyserver')
    expect(getSetting('pgp.postQuantum')).toBe('0')
    expect(managedSettingKeys()).toEqual([])
  })

  it('enforced presets are applied at every start and listed as managed', () => {
    setSetting('pgp.keyLookup', 'wkd+keyserver')
    org({ keyLookup: 'wkd', aiPolicy: 'off', enforce: true })
    applyOrgDefaults('en-US')
    expect(getSetting('pgp.keyLookup')).toBe('wkd')
    expect(getSetting('pgp.aiPolicy')).toBe('off')
    expect(managedSettingKeys().sort()).toEqual(['pgp.aiPolicy', 'pgp.keyLookup'])
  })

  it('an own keyserver replaces keys.openpgp.org, also in the network list', async () => {
    org({ keyserver: 'keys.acme.example' })
    const calls: string[] = []
    setLookupFetchForTests(async (url) => {
      calls.push(url)
      if (url.startsWith('https://keys.acme.example/vks/v1/by-email/')) {
        return new Response(anna.armor())
      }
      return new Response('', { status: 404 })
    })
    expect(await findRecipientKey(db, 'anna@example.org', { lookup: true })).not.toBeNull()
    expect(calls.some((u) => u.includes('keys.openpgp.org'))).toBe(false)
    const list = buildNetworkConnections({
      accounts: [],
      profiles: [],
      taskProfiles: { triage: 'apple', draft: 'apple', stt: 'apple', decision: '' } as const,
      feed: { mode: 'off' } as never,
      autoUpdates: false,
      embeddingsCached: true,
      localOnly: false,
      keyLookup: 'wkd+keyserver',
      keyserver: keyserverHost()
    })
    expect(list.some((c) => c.kind === 'keys' && c.host === 'keys.acme.example')).toBe(true)
  })
})

describe('Org config: encrypt or do not send', () => {
  it('refuses plain sending, even when switched off in the composer', async () => {
    org({ requireEncryption: true })
    const plan = await planEncryption(db, {
      accountId,
      recipients: ['nokey@example.org'],
      encrypt: false,
      lookup: false
    })
    expect(plan).toMatchObject({ encrypt: false, required: true })
    await expect(
      outgoingSecurity(db, { accountId, to: ['nokey@example.org'], cc: [], encrypt: false }, ME)
    ).rejects.toBeInstanceOf(EncryptionUnavailableError)
  })

  it('encrypts when every key is there, even if the user switched it off', async () => {
    org({ requireEncryption: true })
    await upsertPeerKey(db, { address: 'anna@example.org', key: anna, source: 'manual' })
    const security = await outgoingSecurity(
      db,
      { accountId, to: ['anna@example.org'], cc: [], encrypt: false },
      ME
    )
    expect(security.encryption).not.toBeNull()
  })

  it('calendar replies (iMIP) are exempt, so invitations can still be answered', async () => {
    org({ requireEncryption: true })
    const security = await outgoingSecurity(
      db,
      { accountId, to: ['organizer@example.org'], cc: [], icalEvent: { method: 'REPLY' } },
      ME
    )
    expect(security.encryption).toBeNull()
  })
})
