import type Database from 'better-sqlite3-multiple-ciphers'
import { parseMail, type ParsedMail } from '../mail/parser'
import {
  buildDecryptedMessage,
  decodeTransferEncoding,
  headerValue,
  parseContentType,
  parseHeaders,
  splitEntity,
  splitMultipart,
  toCrlf
} from '../pgp/mime'
import {
  createPgpIncomingKeys,
  decryptPgpMime,
  extractFromAddress,
  handleInlinePgp,
  isPgpProtocol,
  isPgpSignatureProtocol,
  openPgpEncryptedSource,
  verifyPgpMultipartSigned,
  withLockedBody
} from '../pgp/process'
import { unlockedOwnCerts } from '../smime/certstore'
import { decryptSmime } from '../smime/decrypt'
import { rememberPeerCert } from '../smime/peers'
import { verifySmime, type SmimeSignatureResult } from '../smime/verify'
import {
  NO_SIGNATURE,
  securityOf,
  type MessageSecurity,
  type SignatureResult,
  type SignatureStatus
} from './types'

export type { MessageSecurity, SignatureStatus } from './types'

export interface SecureParseResult {
  parsed: ParsedMail
  security: MessageSecurity | null
}

/**
 * Parses a raw message, decrypting/verifying OpenPGP and S/MIME content on the way.
 * Autocrypt keys and valid S/MIME peer certificates are stored.
 * Never throws for crypto problems: a message that cannot be opened is
 * returned with `decryption: 'failed'` and an explanatory body.
 */
export async function parseSecureMail(
  db: Database.Database,
  source: Buffer,
  /** S/MIME nesting (encrypted → signed); bounded against crafted loops */
  depth = 0
): Promise<SecureParseResult> {
  const outer = splitEntity(source)
  const outerFields = parseHeaders(outer.headers)
  const fromAddr = extractFromAddress(headerValue(outerFields, 'from'))
  const keys = await createPgpIncomingKeys(db, outer, outerFields, fromAddr)

  const type = parseContentType(headerValue(outerFields, 'content-type'))
  if (type.type === 'multipart/encrypted' && isPgpProtocol(type.params.protocol)) {
    return decryptPgpMime(source, outer, type.params.boundary, keys, fromAddr)
  }
  // S/MIME (RFC 8551): signatures are checked; encrypted S/MIME needs an
  // imported certificate and is shown as such until then.
  if (type.type === 'multipart/signed' && isSmimeSignature(type.params.protocol)) {
    const parsed = await parseMail(source)
    const sig = await verifySmimeMultipart(db, outer.body, type.params.boundary, fromAddr)
    return { parsed, security: securityOf('smime', false, 'none', sig) }
  }
  if (isSmimeMime(type.type)) {
    const smimeType = type.params['smime-type']?.toLowerCase()
    if (smimeType === 'signed-data') {
      const der = decodeTransferEncoding(
        outer.body,
        headerValue(outerFields, 'content-transfer-encoding')
      )
      const { result, content } = await verifySmime(der, null, fromAddr)
      rememberSigner(db, result, fromAddr)
      // The signed content is the real message; the outer headers stay
      const inner = content ? buildDecryptedMessage(outer.headers, content).source : source
      const parsed = await parseMail(inner)
      return { parsed, security: securityOf('smime', false, 'none', smimeSignature(result)) }
    }
    if (smimeType === 'enveloped-data' || smimeType === 'authenveloped-data' || !smimeType) {
      const der = decodeTransferEncoding(
        outer.body,
        headerValue(outerFields, 'content-transfer-encoding')
      )
      const own = depth < 2 ? unlockedOwnCerts(db) : []
      const plain = own.length > 0 ? await decryptSmime(der, own) : null
      if (!plain) return smimeEncryptedResult(source)
      // Usually signed inside: the inner verdict is the signature
      const inner = await parseSecureMail(
        db,
        buildDecryptedMessage(outer.headers, plain).source,
        depth + 1
      )
      const sig: SignatureResult =
        inner.security?.format === 'smime'
          ? {
              status: inner.security.signature,
              fingerprint: inner.security.signerFingerprint,
              address: inner.security.signerAddress
            }
          : NO_SIGNATURE
      return { parsed: inner.parsed, security: securityOf('smime', true, 'ok', sig) }
    }
  }
  if (type.type === 'multipart/signed' && isPgpSignatureProtocol(type.params.protocol)) {
    const parsed = await parseMail(source)
    const sig = await verifyPgpMultipartSigned(outer.body, type.params.boundary, keys, fromAddr)
    return { parsed, security: securityOf('pgp-mime', false, 'none', sig) }
  }

  const parsed = await parseMail(source)
  return (await handleInlinePgp(parsed, keys, fromAddr)) ?? { parsed, security: null }
}

function isSmimeSignature(protocol: string | undefined): boolean {
  const p = protocol?.toLowerCase()
  return p === 'application/pkcs7-signature' || p === 'application/x-pkcs7-signature'
}

function isSmimeMime(type: string): boolean {
  return type === 'application/pkcs7-mime' || type === 'application/x-pkcs7-mime'
}

/** S/MIME verdict in the shared vocabulary: an unknown CA reads like an unknown key. */
function smimeSignature(result: SmimeSignatureResult): SignatureResult {
  const status: SignatureStatus = result.status === 'untrusted' ? 'unknown_key' : result.status
  return {
    status,
    fingerprint: result.fingerprint,
    address: result.addresses[0] ?? null
  }
}

/**
 * A good S/MIME signature carries the sender's certificate: keep it, so a
 * reply can be encrypted to them (only for a trusted chain and matching From).
 */
function rememberSigner(
  db: Database.Database,
  result: SmimeSignatureResult,
  fromAddr: string | null
): void {
  if (result.status !== 'valid' || !result.certificate || !fromAddr) return
  try {
    rememberPeerCert(db, fromAddr, result.certificate)
  } catch {
    // Storing is a convenience; reading the mail never fails over it
  }
}

/** RFC 8551 multipart/signed: detached CMS signature over the exact first part. */
async function verifySmimeMultipart(
  db: Database.Database,
  body: Buffer,
  boundary: string | undefined,
  fromAddr: string | null
): Promise<SignatureResult> {
  const parts = boundary ? splitMultipart(body, boundary) : []
  if (parts.length < 2) return { status: 'invalid', fingerprint: null, address: null }
  const sigEntity = splitEntity(parts[1])
  const der = decodeTransferEncoding(
    sigEntity.body,
    headerValue(parseHeaders(sigEntity.headers), 'content-transfer-encoding')
  )
  const { result } = await verifySmime(der, toCrlf(parts[0]), fromAddr)
  rememberSigner(db, result, fromAddr)
  const sig = smimeSignature(result)
  // With a mismatch, name the address the certificate is for
  return result.status === 'mismatch' ? { ...sig, address: result.addresses[0] ?? null } : sig
}

/** Encrypted S/MIME: not readable yet (no certificate import); body locked, state honest. */
async function smimeEncryptedResult(source: Buffer): Promise<SecureParseResult> {
  const parsed = await parseMail(source)
  return {
    parsed: withLockedBody(parsed),
    security: securityOf('smime', true, 'failed', NO_SIGNATURE)
  }
}

/** Persists the security verdict (inside the body transaction). */
export function storeMessageSecurity(
  db: Database.Database,
  messageId: number,
  security: MessageSecurity | null
): void {
  if (!security) {
    db.prepare('DELETE FROM message_security WHERE message_id = ?').run(messageId)
    return
  }
  db.prepare(
    `INSERT INTO message_security
       (message_id, format, encrypted, decryption, signature, signer_fingerprint, signer_address, checked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(message_id) DO UPDATE SET
       format = excluded.format, encrypted = excluded.encrypted, decryption = excluded.decryption,
       signature = excluded.signature, signer_fingerprint = excluded.signer_fingerprint,
       signer_address = excluded.signer_address, checked_at = excluded.checked_at`
  ).run(
    messageId,
    security.format,
    security.encrypted ? 1 : 0,
    security.decryption,
    security.signature,
    security.signerFingerprint,
    security.signerAddress,
    Date.now()
  )
  if (security.protectedSubject) {
    db.prepare('UPDATE messages SET subject = ? WHERE id = ?').run(
      security.protectedSubject,
      messageId
    )
  }
}

/** Raw source → the source the attachment code should parse (decrypted when possible). */
export async function openSecureSource(
  db: Database.Database,
  source: Buffer,
  depth = 0
): Promise<Buffer> {
  const outer = splitEntity(source)
  const outerFields = parseHeaders(outer.headers)
  const type = parseContentType(headerValue(outerFields, 'content-type'))
  const smimeType = type.params['smime-type']?.toLowerCase()
  // Encrypted S/MIME: open with an own certificate, then look inside again (bounded depth)
  if (
    isSmimeMime(type.type) &&
    depth < 2 &&
    (smimeType === 'enveloped-data' || smimeType === 'authenveloped-data' || !smimeType)
  ) {
    const der = decodeTransferEncoding(
      outer.body,
      headerValue(outerFields, 'content-transfer-encoding')
    )
    const plain = await decryptSmime(der, unlockedOwnCerts(db))
    return plain
      ? openSecureSource(db, buildDecryptedMessage(outer.headers, plain).source, depth + 1)
      : source
  }
  // Opaque S/MIME signed-data: the attachments live inside the signed content
  if (isSmimeMime(type.type) && smimeType === 'signed-data') {
    const der = decodeTransferEncoding(
      outer.body,
      headerValue(outerFields, 'content-transfer-encoding')
    )
    const { content } = await verifySmime(der, null, null)
    return content ? buildDecryptedMessage(outer.headers, content).source : source
  }
  if (type.type !== 'multipart/encrypted' || !isPgpProtocol(type.params.protocol)) return source
  return openPgpEncryptedSource(db, source, outer, type.params.boundary)
}
