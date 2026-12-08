import { randomBytes } from 'node:crypto'
import type Database from 'better-sqlite3-multiple-ciphers'
import * as openpgp from 'openpgp'
import { deleteSecret, getSecret, setSecret } from '../auth/secrets'

/**
 * Key storage for OpenPGP. Own private keys live in the (SQLCipher-encrypted)
 * DB, additionally locked with a random passphrase that sits in the keychain
 * vault — no passphrase prompts in daily use, but a copied DB alone does not
 * reveal the key. Other people's public keys are stored per address with
 * their source (Autocrypt header, manual import, …).
 */

export interface OwnKeyInfo {
  fingerprint: string
  accountId: number | null
  userIds: string[]
  createdAt: number
  backedUpAt: number | null
  /** ms epoch; null = never expires */
  expiresAt: number | null
  armoredPublic: string
}

export interface PeerKeyInfo {
  address: string
  fingerprint: string
  source: PeerKeySource
  preferEncrypt: 'mutual' | 'nopreference'
  firstSeen: number
  lastSeen: number
  verified: boolean
}

export type PeerKeySource = 'autocrypt' | 'manual' | 'wkd' | 'keyserver' | 'carddav'

const passphraseKey = (fingerprint: string): string => `pgp.passphrase.${fingerprint}`

const fpr = (key: openpgp.Key): string => key.getFingerprint().toUpperCase()

/** Expiry of the primary key in ms; null = never. */
async function keyExpiry(key: openpgp.Key): Promise<number | null> {
  try {
    const time = await key.getExpirationTime()
    return time instanceof Date ? time.getTime() : null
  } catch {
    return null
  }
}

export function isExpired(info: Pick<OwnKeyInfo, 'expiresAt'>, now = Date.now()): boolean {
  return info.expiresAt !== null && info.expiresAt <= now
}

/** Email addresses of a key's user IDs (lower case). */
export function keyAddresses(key: openpgp.Key): string[] {
  return key.users.map((u) => u.userID?.email?.toLowerCase()).filter((e): e is string => !!e)
}

/**
 * New key pair for an address: v4 Ed25519 + Curve25519 — readable by every
 * current implementation (GnuPG/LibrePGP as well as RFC 9580 clients).
 */
export async function generateOwnKey(
  db: Database.Database,
  input: { accountId: number | null; name: string | null; email: string }
): Promise<OwnKeyInfo> {
  const passphrase = randomBytes(32).toString('base64url')
  const { privateKey } = await openpgp.generateKey({
    type: 'ecc',
    curve: 'curve25519Legacy',
    userIDs: [{ name: input.name ?? undefined, email: input.email.toLowerCase() }],
    passphrase,
    format: 'armored'
  })
  return storeOwnKey(db, input.accountId, privateKey, passphrase)
}

/**
 * Imports an existing private key (armored). An encrypted key needs its
 * passphrase once; it is then re-locked with a fresh vault passphrase.
 * Expired keys are accepted on purpose: they still decrypt old mail, and the
 * settings offer to extend them (see extendOwnKey).
 */
export async function importOwnKey(
  db: Database.Database,
  input: { accountId: number | null; armored: string; passphrase?: string }
): Promise<OwnKeyInfo> {
  let key = await openpgp.readPrivateKey({ armoredKey: input.armored })
  if (!key.isDecrypted()) {
    if (!input.passphrase) throw new Error('Dieser Schlüssel ist mit einem Passwort geschützt')
    try {
      key = await openpgp.decryptKey({ privateKey: key, passphrase: input.passphrase })
    } catch {
      throw new Error('Das Passwort passt nicht zu diesem Schlüssel')
    }
  }
  if (await key.isRevoked()) throw new Error('Dieser Schlüssel wurde widerrufen')
  const passphrase = randomBytes(32).toString('base64url')
  const locked = await openpgp.encryptKey({ privateKey: key, passphrase })
  return storeOwnKey(db, input.accountId, locked.armor(), passphrase)
}

async function storeOwnKey(
  db: Database.Database,
  accountId: number | null,
  armoredPrivate: string,
  passphrase: string
): Promise<OwnKeyInfo> {
  const key = await openpgp.readPrivateKey({ armoredKey: armoredPrivate })
  const fingerprint = fpr(key)
  const userIds = key.getUserIDs()
  const armoredPublic = key.toPublic().armor()
  const expiresAt = await keyExpiry(key)
  const now = Date.now()
  setSecret(passphraseKey(fingerprint), passphrase)
  db.prepare(
    `INSERT INTO pgp_own_keys
       (fingerprint, account_id, user_ids_json, armored_private, armored_public, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(fingerprint) DO UPDATE SET
       account_id = excluded.account_id,
       user_ids_json = excluded.user_ids_json,
       armored_private = excluded.armored_private,
       armored_public = excluded.armored_public,
       expires_at = excluded.expires_at`
  ).run(
    fingerprint,
    accountId,
    JSON.stringify(userIds),
    armoredPrivate,
    armoredPublic,
    now,
    expiresAt
  )
  // Mails that could not be opened so far may be readable with this key
  db.prepare(
    `UPDATE messages SET body_state = 'none', body_attempts = 0
     WHERE id IN (SELECT message_id FROM message_security WHERE decryption = 'failed')`
  ).run()
  return getOwnKey(db, fingerprint)!
}

interface OwnKeyRow {
  fingerprint: string
  account_id: number | null
  user_ids_json: string
  armored_public: string
  created_at: number
  backed_up_at: number | null
  expires_at: number | null
}

function toOwnKeyInfo(row: OwnKeyRow): OwnKeyInfo {
  return {
    fingerprint: row.fingerprint,
    accountId: row.account_id,
    userIds: JSON.parse(row.user_ids_json) as string[],
    createdAt: row.created_at,
    backedUpAt: row.backed_up_at,
    expiresAt: row.expires_at,
    armoredPublic: row.armored_public
  }
}

export function getOwnKey(db: Database.Database, fingerprint: string): OwnKeyInfo | null {
  const row = db
    .prepare(
      `SELECT fingerprint, account_id, user_ids_json, armored_public, created_at, backed_up_at,
              expires_at
       FROM pgp_own_keys WHERE fingerprint = ?`
    )
    .get(fingerprint) as OwnKeyRow | undefined
  return row ? toOwnKeyInfo(row) : null
}

export function listOwnKeys(db: Database.Database): OwnKeyInfo[] {
  return (
    db
      .prepare(
        `SELECT fingerprint, account_id, user_ids_json, armored_public, created_at, backed_up_at,
                expires_at
         FROM pgp_own_keys ORDER BY created_at`
      )
      .all() as OwnKeyRow[]
  ).map(toOwnKeyInfo)
}

/** Recomputes the stored expiry of all own keys (keys imported before migration 043). */
export async function refreshOwnKeyExpiry(db: Database.Database): Promise<void> {
  const rows = db
    .prepare('SELECT fingerprint, armored_public, expires_at FROM pgp_own_keys')
    .all() as Array<{ fingerprint: string; armored_public: string; expires_at: number | null }>
  for (const row of rows) {
    try {
      const expiresAt = await keyExpiry(await openpgp.readKey({ armoredKey: row.armored_public }))
      if (expiresAt !== row.expires_at) {
        db.prepare('UPDATE pgp_own_keys SET expires_at = ? WHERE fingerprint = ?').run(
          expiresAt,
          row.fingerprint
        )
      }
    } catch {
      // unreadable entry — leave as is
    }
  }
}

export function deleteOwnKey(db: Database.Database, fingerprint: string): void {
  db.prepare('DELETE FROM pgp_own_keys WHERE fingerprint = ?').run(fingerprint)
  deleteSecret(passphraseKey(fingerprint))
}

/** All own private keys, unlocked — for decryption only, never leaves main. */
export async function unlockedOwnKeys(db: Database.Database): Promise<openpgp.PrivateKey[]> {
  const rows = db.prepare('SELECT fingerprint, armored_private FROM pgp_own_keys').all() as Array<{
    fingerprint: string
    armored_private: string
  }>
  const keys: openpgp.PrivateKey[] = []
  for (const row of rows) {
    const passphrase = getSecret(passphraseKey(row.fingerprint))
    if (!passphrase) continue
    try {
      const locked = await openpgp.readPrivateKey({ armoredKey: row.armored_private })
      keys.push(await openpgp.decryptKey({ privateKey: locked, passphrase }))
    } catch (error) {
      console.warn(
        `[pgp] Schlüssel ${row.fingerprint.slice(-8)} nicht entsperrbar:`,
        error instanceof Error ? error.message.slice(0, 80) : 'unbekannt'
      )
    }
  }
  return keys
}

/**
 * Extends an own key: same key material and fingerprint, fresh self-signatures
 * without an expiry date (like `gpg --quick-set-expire <fpr> 0`). Contacts need
 * the updated public key — export it again (Phase 2 sends it via Autocrypt).
 */
export async function extendOwnKey(
  db: Database.Database,
  fingerprint: string
): Promise<OwnKeyInfo> {
  const key = (await unlockedOwnKeys(db)).find((k) => fpr(k) === fingerprint)
  if (!key) throw new Error('Schlüssel nicht gefunden')
  const row = db
    .prepare('SELECT account_id FROM pgp_own_keys WHERE fingerprint = ?')
    .get(fingerprint) as { account_id: number | null }
  const userIDs = key.users
    .map((u) => u.userID)
    .filter((u): u is NonNullable<typeof u> => !!u)
    .map((u) => ({
      name: u.name || undefined,
      email: u.email || undefined,
      comment: u.comment || undefined
    }))
  const passphrase = randomBytes(32).toString('base64url')
  const { privateKey } = await openpgp.reformatKey({
    privateKey: key,
    userIDs,
    keyExpirationTime: 0,
    passphrase,
    format: 'armored'
  })
  return storeOwnKey(db, row.account_id, privateKey, passphrase)
}

/**
 * Backup: the private key, encrypted with a fresh recovery code the user
 * writes down (same idea as the Autocrypt setup code: 9 groups of 4 digits).
 */
export async function exportOwnKeyBackup(
  db: Database.Database,
  fingerprint: string
): Promise<{ armored: string; recoveryCode: string }> {
  const keys = await unlockedOwnKeys(db)
  const key = keys.find((k) => fpr(k) === fingerprint)
  if (!key) throw new Error('Schlüssel nicht gefunden')
  const digits = Array.from(randomBytes(36), (b) => String(b % 10)).join('')
  const recoveryCode = digits.match(/.{4}/g)!.join('-')
  const locked = await openpgp.encryptKey({ privateKey: key, passphrase: recoveryCode })
  db.prepare('UPDATE pgp_own_keys SET backed_up_at = ? WHERE fingerprint = ?').run(
    Date.now(),
    fingerprint
  )
  return { armored: locked.armor(), recoveryCode }
}

// ── Other people's keys ──

/**
 * Stores a public key for an address. Only keys that actually carry the
 * address as a user ID are accepted (an Autocrypt header for someone else's
 * key must not attach it to the sender). Returns the fingerprint.
 */
export async function upsertPeerKey(
  db: Database.Database,
  input: {
    address: string
    key: openpgp.PublicKey
    source: PeerKeySource
    preferEncrypt?: 'mutual' | 'nopreference'
    seenAt?: number
  }
): Promise<string | null> {
  const address = input.address.toLowerCase()
  if (!keyAddresses(input.key).includes(address)) return null
  if (await input.key.isRevoked()) return null
  try {
    await input.key.getEncryptionKey()
  } catch {
    return null // no usable encryption subkey (expired, revoked, …)
  }
  const fingerprint = fpr(input.key)
  const seen = input.seenAt ?? Date.now()
  db.prepare(
    `INSERT INTO pgp_peer_keys
       (address, fingerprint, armored_public, source, prefer_encrypt, first_seen, last_seen)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(address, fingerprint) DO UPDATE SET
       armored_public = excluded.armored_public,
       prefer_encrypt = excluded.prefer_encrypt,
       last_seen = max(pgp_peer_keys.last_seen, excluded.last_seen)`
  ).run(
    address,
    fingerprint,
    input.key.armor(),
    input.source,
    input.preferEncrypt ?? 'nopreference',
    seen,
    seen
  )
  return fingerprint
}

/** Public keys that may have signed mail from this address (own keys included). */
export async function verificationKeysFor(
  db: Database.Database,
  address: string | null
): Promise<openpgp.PublicKey[]> {
  if (!address) return []
  const peer = db
    .prepare('SELECT armored_public FROM pgp_peer_keys WHERE address = ?')
    .all(address.toLowerCase()) as Array<{ armored_public: string }>
  const own = db.prepare('SELECT armored_public FROM pgp_own_keys').all() as Array<{
    armored_public: string
  }>
  const keys: openpgp.PublicKey[] = []
  for (const row of [...peer, ...own]) {
    try {
      keys.push(await openpgp.readKey({ armoredKey: row.armored_public }))
    } catch {
      // unreadable entry — skip
    }
  }
  return keys
}

export function listPeerKeys(db: Database.Database): PeerKeyInfo[] {
  return (
    db
      .prepare(
        `SELECT address, fingerprint, source, prefer_encrypt, first_seen, last_seen, verified
         FROM pgp_peer_keys ORDER BY address, last_seen DESC`
      )
      .all() as Array<{
      address: string
      fingerprint: string
      source: PeerKeySource
      prefer_encrypt: 'mutual' | 'nopreference'
      first_seen: number
      last_seen: number
      verified: number
    }>
  ).map((r) => ({
    address: r.address,
    fingerprint: r.fingerprint,
    source: r.source,
    preferEncrypt: r.prefer_encrypt,
    firstSeen: r.first_seen,
    lastSeen: r.last_seen,
    verified: r.verified === 1
  }))
}

/** Manual import of someone's public key (armored); one row per user-ID address. */
export async function importPeerKey(db: Database.Database, armored: string): Promise<string[]> {
  const key = await openpgp.readKey({ armoredKey: armored })
  if (key.isPrivate())
    throw new Error('Das ist ein privater Schlüssel – bitte nur den öffentlichen')
  const stored: string[] = []
  for (const address of keyAddresses(key)) {
    const fingerprint = await upsertPeerKey(db, { address, key, source: 'manual' })
    if (fingerprint) stored.push(address)
  }
  if (stored.length === 0) throw new Error('Der Schlüssel enthält keine gültige E-Mail-Adresse')
  return stored
}
