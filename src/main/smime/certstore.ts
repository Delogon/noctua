import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  X509Certificate
} from 'node:crypto'
import type Database from 'better-sqlite3-multiple-ciphers'
import * as pkijs from 'pkijs'
import { deleteSecret, getSecret, setSecret } from '../auth/secrets'
import { certificateAddresses, ensureSmimeEngine } from './verify'
import { isLegacyP12, LegacyP12PasswordError, readLegacyP12 } from './legacy-p12'

/**
 * Own S/MIME certificates. Imported from a .p12/.pfx file (password needed
 * once); the private key is then sealed with a random key from the keychain
 * vault. Nothing is generated here: S/MIME certificates come from a CA.
 */

const OID_KEY_BAG = '1.2.840.113549.1.12.10.1.1'
const OID_SHROUDED_KEY_BAG = '1.2.840.113549.1.12.10.1.2'
const OID_CERT_BAG = '1.2.840.113549.1.12.10.1.3'

const sealKeyName = (fingerprint: string): string => `smime.key.${fingerprint}`

export interface OwnCertInfo {
  fingerprint: string
  accountId: number | null
  addresses: string[]
  subject: string
  issuer: string
  notAfter: number
}

export class P12Error extends Error {
  constructor(
    readonly reason: 'password' | 'legacy' | 'nokey' | 'format',
    message: string
  ) {
    super(message)
    this.name = 'P12Error'
  }
}

function ab(buf: Buffer | Uint8Array): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}

/** Certificates and the private key from a PKCS#12 file. */
async function readP12(
  data: Buffer,
  password: string
): Promise<{ certs: Buffer[]; pkcs8: Buffer }> {
  ensureSmimeEngine()
  // Older exports (3DES/RC2, Windows' and OpenSSL 1.x' default) are read by hand
  if (isLegacyP12(data)) return readOldP12(data, password)
  const pw = ab(Buffer.from(password, 'utf8'))
  let pfx: pkijs.PFX
  try {
    pfx = pkijs.PFX.fromBER(ab(data))
  } catch {
    throw new P12Error('format', 'Keine gültige .p12-Datei')
  }
  try {
    await pfx.parseInternalValues({ password: pw, checkIntegrity: true })
  } catch (error) {
    throw classify(error)
  }
  const safes = pfx.parsedValue?.authenticatedSafe
  if (!safes) throw new P12Error('format', 'Keine gültige .p12-Datei')
  try {
    await safes.parseInternalValues({
      safeContents: safes.safeContents.map(() => ({ password: pw }))
    })
  } catch (error) {
    throw classify(error)
  }
  const bags = (safes.parsedValue?.safeContents ?? []).flatMap((s) => s.value.safeBags)
  const certs: Buffer[] = []
  let pkcs8: Buffer | null = null
  for (const bag of bags) {
    if (bag.bagId === OID_CERT_BAG) {
      const value = (bag.bagValue as pkijs.CertBag).parsedValue
      if (value instanceof pkijs.Certificate) certs.push(Buffer.from(value.toSchema().toBER(false)))
    } else if (bag.bagId === OID_SHROUDED_KEY_BAG) {
      const shrouded = bag.bagValue as pkijs.PKCS8ShroudedKeyBag
      try {
        // Protected in the typings, but the documented way to open the bag
        await (
          shrouded as unknown as {
            parseInternalValues(p: { password: ArrayBuffer }): Promise<void>
          }
        ).parseInternalValues({ password: pw })
      } catch (error) {
        throw classify(error)
      }
      const info = shrouded.parsedValue
      if (info) pkcs8 = Buffer.from(info.toSchema().toBER(false))
    } else if (bag.bagId === OID_KEY_BAG) {
      pkcs8 = Buffer.from((bag.bagValue as pkijs.PrivateKeyInfo).toSchema().toBER(false))
    }
  }
  if (!pkcs8 || certs.length === 0) {
    throw new P12Error('nokey', 'Die Datei enthält kein Zertifikat mit privatem Schlüssel')
  }
  return { certs, pkcs8 }
}

function readOldP12(data: Buffer, password: string): { certs: Buffer[]; pkcs8: Buffer } {
  let read: ReturnType<typeof readLegacyP12>
  try {
    read = readLegacyP12(data, password)
  } catch (error) {
    if (error instanceof LegacyP12PasswordError) {
      throw new P12Error('password', 'Falsches Passwort für diese Datei')
    }
    throw new P12Error(
      'legacy',
      'Diese Datei nutzt eine Verschlüsselung, die Noctua nicht lesen kann. Bitte mit AES neu exportieren.'
    )
  }
  if (!read.pkcs8 || read.certs.length === 0) {
    throw new P12Error('nokey', 'Die Datei enthält kein Zertifikat mit privatem Schlüssel')
  }
  return { certs: read.certs, pkcs8: read.pkcs8 }
}

function classify(error: unknown): P12Error {
  const message = error instanceof Error ? error.message : String(error)
  if (/contentEncryptionAlgorithm|Unknown|not supported|unsupported/i.test(message)) {
    return new P12Error(
      'legacy',
      'Diese Datei nutzt eine alte Verschlüsselung (3DES/RC2). Bitte mit AES neu exportieren.'
    )
  }
  return new P12Error('password', 'Falsches Passwort für diese Datei')
}

/** The certificate whose public key matches the private key (the others are the chain). */
function pickLeaf(certs: Buffer[], pkcs8: Buffer): Buffer | null {
  const publicFromPrivate = createPublicKey(
    createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' })
  )
    .export({ format: 'der', type: 'spki' })
    .toString('base64')
  return (
    certs.find((der) => {
      try {
        const spki = new X509Certificate(der).publicKey.export({ format: 'der', type: 'spki' })
        return spki.toString('base64') === publicFromPrivate
      } catch {
        return false
      }
    }) ?? null
  )
}

function seal(pkcs8: Buffer, key: Buffer): Buffer {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([cipher.update(pkcs8), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body])
}

function unseal(sealed: Buffer, key: Buffer): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12))
  decipher.setAuthTag(sealed.subarray(12, 28))
  return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()])
}

/** Imports a .p12/.pfx; the account is the one whose address the certificate names. */
export async function importP12(
  db: Database.Database,
  input: { data: Buffer; password: string }
): Promise<OwnCertInfo> {
  const { certs, pkcs8 } = await readP12(input.data, input.password)
  const leaf = pickLeaf(certs, pkcs8)
  if (!leaf) throw new P12Error('nokey', 'Kein Zertifikat passt zum privaten Schlüssel')
  const x509 = new X509Certificate(leaf)
  const fingerprint = x509.fingerprint256.replace(/:/g, '').toUpperCase()
  const addresses = certificateAddresses(leaf)
  const chain = certs.filter((c) => !c.equals(leaf)).map((c) => c.toString('base64'))
  const account = addresses.length
    ? (db
        .prepare(
          `SELECT id FROM accounts WHERE lower(email) IN (${addresses.map(() => '?').join(',')}) LIMIT 1`
        )
        .get(...addresses) as { id: number } | undefined)
    : undefined
  const sealKey = randomBytes(32)
  setSecret(sealKeyName(fingerprint), sealKey.toString('base64'))
  db.prepare(
    `INSERT INTO smime_own_certs
       (fingerprint, account_id, cert_der, chain_der_json, addresses_json, subject, issuer,
        not_after, sealed_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(fingerprint) DO UPDATE SET
       account_id = excluded.account_id, chain_der_json = excluded.chain_der_json,
       sealed_key = excluded.sealed_key`
  ).run(
    fingerprint,
    account?.id ?? null,
    leaf,
    JSON.stringify(chain),
    JSON.stringify(addresses),
    x509.subject.replace(/\n/g, ', '),
    x509.issuer.replace(/\n/g, ', '),
    Date.parse(x509.validTo),
    seal(pkcs8, sealKey),
    Date.now()
  )
  // Mail that could not be opened so far may be readable with this certificate
  db.prepare(
    `UPDATE messages SET body_state = 'none', body_attempts = 0
     WHERE id IN (SELECT message_id FROM message_security WHERE decryption = 'failed')`
  ).run()
  return {
    fingerprint,
    accountId: account?.id ?? null,
    addresses,
    subject: x509.subject.replace(/\n/g, ', '),
    issuer: x509.issuer.replace(/\n/g, ', '),
    notAfter: Date.parse(x509.validTo)
  }
}

export function listOwnCerts(db: Database.Database): OwnCertInfo[] {
  const rows = db
    .prepare(
      `SELECT fingerprint, account_id, addresses_json, subject, issuer, not_after
         FROM smime_own_certs ORDER BY created_at`
    )
    .all() as Array<{
    fingerprint: string
    account_id: number | null
    addresses_json: string
    subject: string
    issuer: string
    not_after: number
  }>
  return rows.map((r) => ({
    fingerprint: r.fingerprint,
    accountId: r.account_id,
    addresses: JSON.parse(r.addresses_json) as string[],
    subject: r.subject,
    issuer: r.issuer,
    notAfter: r.not_after
  }))
}

export function deleteOwnCert(db: Database.Database, fingerprint: string): void {
  db.prepare('DELETE FROM smime_own_certs WHERE fingerprint = ?').run(fingerprint)
  deleteSecret(sealKeyName(fingerprint))
}

/** Certificates with their unsealed private keys, for decryption (main only). */
export function unlockedOwnCerts(
  db: Database.Database
): Array<{ certificate: Buffer; pkcs8: Buffer }> {
  const rows = db
    .prepare('SELECT fingerprint, cert_der, sealed_key FROM smime_own_certs')
    .all() as Array<{ fingerprint: string; cert_der: Buffer; sealed_key: Buffer }>
  const out: Array<{ certificate: Buffer; pkcs8: Buffer }> = []
  for (const row of rows) {
    const key = getSecret(sealKeyName(row.fingerprint))
    if (!key) continue
    try {
      out.push({
        certificate: row.cert_der,
        pkcs8: unseal(row.sealed_key, Buffer.from(key, 'base64'))
      })
    } catch {
      // Vault entry does not match (restored DB without keychain): skip
    }
  }
  return out
}

/** The account's current certificate with its key, for signing (main only). */
export function signingCertFor(
  db: Database.Database,
  accountId: number,
  now = Date.now()
): { certificate: Buffer; chain: Buffer[]; pkcs8: Buffer } | null {
  const row = db
    .prepare(
      `SELECT fingerprint, cert_der, chain_der_json, sealed_key FROM smime_own_certs
        WHERE account_id = ? AND not_after > ? ORDER BY not_after DESC LIMIT 1`
    )
    .get(accountId, now) as
    | { fingerprint: string; cert_der: Buffer; chain_der_json: string; sealed_key: Buffer }
    | undefined
  if (!row) return null
  const key = getSecret(sealKeyName(row.fingerprint))
  if (!key) return null
  try {
    return {
      certificate: row.cert_der,
      chain: (JSON.parse(row.chain_der_json) as string[]).map((b) => Buffer.from(b, 'base64')),
      pkcs8: unseal(row.sealed_key, Buffer.from(key, 'base64'))
    }
  } catch {
    return null
  }
}
