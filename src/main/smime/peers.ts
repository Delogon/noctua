import { X509Certificate } from 'node:crypto'
import type Database from 'better-sqlite3-multiple-ciphers'
import { certificateAddresses, certificateAllows } from './verify'

/**
 * Other people's S/MIME certificates. Unlike OpenPGP there is no key lookup:
 * a certificate is learned when its owner sends a signed email whose
 * signature checks out (trusted chain, address matches the sender). That is
 * how Outlook and Apple Mail do it, too.
 */

/** Can this certificate receive encrypted email (key usage and EKU, if stated)? */
export function canEncryptTo(der: Buffer): boolean {
  return certificateAllows(der, 'encrypt')
}

export function rememberPeerCert(
  db: Database.Database,
  address: string,
  der: Buffer,
  now = Date.now()
): boolean {
  const lower = address.toLowerCase()
  let x509: X509Certificate
  try {
    x509 = new X509Certificate(der)
  } catch {
    return false
  }
  if (!certificateAddresses(der).includes(lower) || !canEncryptTo(der)) return false
  const notAfter = Date.parse(x509.validTo)
  if (!(notAfter > now)) return false
  const fingerprint = x509.fingerprint256.replace(/:/g, '').toUpperCase()
  db.prepare(
    `INSERT INTO smime_peer_certs (address, fingerprint, cert_der, not_after, first_seen, last_seen)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(address, fingerprint) DO UPDATE SET
       last_seen = max(smime_peer_certs.last_seen, excluded.last_seen)`
  ).run(lower, fingerprint, der, notAfter, now, now)
  return true
}

/** The certificate to encrypt to: valid now, most recently seen. Null = none. */
export function peerCertFor(
  db: Database.Database,
  address: string,
  now = Date.now()
): Buffer | null {
  const row = db
    .prepare(
      `SELECT cert_der FROM smime_peer_certs WHERE address = ? AND not_after > ?
       ORDER BY last_seen DESC LIMIT 1`
    )
    .get(address.toLowerCase(), now) as { cert_der: Buffer } | undefined
  return row?.cert_der ?? null
}

export function listPeerCerts(
  db: Database.Database
): Array<{ address: string; fingerprint: string; notAfter: number; lastSeen: number }> {
  return (
    db
      .prepare(
        `SELECT address, fingerprint, not_after, last_seen FROM smime_peer_certs
         ORDER BY address, last_seen DESC`
      )
      .all() as Array<{
      address: string
      fingerprint: string
      not_after: number
      last_seen: number
    }>
  ).map((r) => ({
    address: r.address,
    fingerprint: r.fingerprint,
    notAfter: r.not_after,
    lastSeen: r.last_seen
  }))
}
