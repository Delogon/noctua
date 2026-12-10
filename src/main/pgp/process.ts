import type Database from 'better-sqlite3-multiple-ciphers'
import * as openpgp from 'openpgp'
import { makeSnippet, parseMail, type ParsedMail } from '../mail/parser'
import { isSenderDomainVerified } from '../db/repos/message-headers'
import { keyAddresses, unlockedOwnKeys, upsertPeerKey, verificationKeysFor } from './keystore'
import {
  buildDecryptedMessage,
  decodeTransferEncoding,
  headerValue,
  parseAutocryptHeader,
  parseContentType,
  parseHeaders,
  splitEntity,
  splitMultipart,
  toCrlf,
  type HeaderField
} from './mime'
import { verifySmime, type SmimeSignatureResult } from '../smime/verify'
import { rememberPeerCert } from '../smime/peers'
import { decryptSmime } from '../smime/decrypt'
import { unlockedOwnCerts } from '../smime/certstore'

/**
 * Reading side of OpenPGP (Phase 1): decrypts PGP/MIME and inline PGP,
 * verifies signatures, picks up Autocrypt keys. Runs in main before the
 * normal parser, so everything downstream (body, attachments, search) sees
 * the plaintext. Nothing here sends data anywhere.
 *
 * EFAIL protection: only messages that are encrypted as a whole are
 * decrypted (multipart/encrypted at the top, or a text body that is nothing
 * but one armored block); integrity protection (MDC/AEAD) is mandatory —
 * OpenPGP.js refuses unprotected ciphertext by default.
 */

export type SignatureStatus = 'none' | 'valid' | 'invalid' | 'unknown_key' | 'mismatch'

export interface MessageSecurity {
  format: 'pgp-mime' | 'inline' | 'smime'
  encrypted: boolean
  decryption: 'none' | 'ok' | 'failed'
  signature: SignatureStatus
  signerFingerprint: string | null
  signerAddress: string | null
  /** Subject from protected headers (the outer one is a placeholder like "...") */
  protectedSubject: string | null
}

export interface SecureParseResult {
  parsed: ParsedMail
  security: MessageSecurity | null
}

const MAX_ARMORED_BYTES = 25 * 1024 * 1024

interface Keys {
  decryption: () => Promise<openpgp.PrivateKey[]>
  verification: () => Promise<openpgp.PublicKey[]>
}

/**
 * Parses a raw message, decrypting/verifying OpenPGP content on the way.
 * Autocrypt keys of the sender are stored (they are public by definition).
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
  const fromAddr = extractAddress(headerValue(outerFields, 'from'))

  // Autocrypt keys are only learned from mail whose sender domain the
  // provider authenticated — otherwise a forged From could plant a key and
  // later "validly" sign as that person.
  const senderVerified = isSenderDomainVerified(outer.headers.toString('latin1'), false, fromAddr)
  const autocryptKey = senderVerified ? await importAutocrypt(db, outerFields, fromAddr) : null
  let ownKeys: openpgp.PrivateKey[] | null = null
  let verifyKeys: openpgp.PublicKey[] | null = null
  const keys: Keys = {
    decryption: async () => (ownKeys ??= await unlockedOwnKeys(db)),
    verification: async () =>
      (verifyKeys ??= [
        ...(await verificationKeysFor(db, fromAddr)),
        ...(autocryptKey ? [autocryptKey] : [])
      ])
  }

  const type = parseContentType(headerValue(outerFields, 'content-type'))
  if (type.type === 'multipart/encrypted' && isPgp(type.params.protocol)) {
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
  if (type.type === 'multipart/signed' && isPgpSignature(type.params.protocol)) {
    const parsed = await parseMail(source)
    const sig = await verifyMultipartSigned(outer.body, type.params.boundary, keys, fromAddr)
    return { parsed, security: securityOf('pgp-mime', false, 'none', sig) }
  }

  const parsed = await parseMail(source)
  return (await handleInline(parsed, keys, fromAddr)) ?? { parsed, security: null }
}

function isPgp(protocol: string | undefined): boolean {
  return protocol?.toLowerCase() === 'application/pgp-encrypted'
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
    parsed: lockedBody(parsed),
    security: securityOf('smime', true, 'failed', NO_SIGNATURE)
  }
}

function isPgpSignature(protocol: string | undefined): boolean {
  return protocol?.toLowerCase() === 'application/pgp-signature'
}

function extractAddress(value: string | null): string | null {
  if (!value) return null
  const angle = value.match(/<([^<>\s]+@[^<>\s]+)>/)
  const bare = angle?.[1] ?? value.match(/[^\s<>"',;:]+@[^\s<>"',;:]+/)?.[0]
  return bare ? bare.toLowerCase() : null
}

interface SignatureResult {
  status: SignatureStatus
  fingerprint: string | null
  address: string | null
}

const NO_SIGNATURE: SignatureResult = { status: 'none', fingerprint: null, address: null }

function securityOf(
  format: MessageSecurity['format'],
  encrypted: boolean,
  decryption: MessageSecurity['decryption'],
  sig: SignatureResult,
  protectedSubject: string | null = null
): MessageSecurity {
  return {
    format,
    encrypted,
    decryption,
    signature: sig.status,
    signerFingerprint: sig.fingerprint,
    signerAddress: sig.address,
    protectedSubject
  }
}

async function importAutocrypt(
  db: Database.Database,
  fields: HeaderField[],
  fromAddr: string | null
): Promise<openpgp.PublicKey | null> {
  const values = fields.filter((f) => f.name.toLowerCase() === 'autocrypt')
  // Exactly one header for the From address; more than one = ignore all (spec)
  const forSender = values
    .map((f) => parseAutocryptHeader(f.value))
    .filter((h) => h !== null && h.addr === fromAddr)
  if (forSender.length !== 1 || !fromAddr) return null
  const header = forSender[0]!
  try {
    const key = await openpgp.readKey({ binaryKey: new Uint8Array(header.keydata) })
    const dateHeader = headerValue(fields, 'date')
    const sent = dateHeader ? Date.parse(dateHeader) : NaN
    // A date in the future must not push last_seen ahead of real mail
    const seenAt = Number.isFinite(sent) ? Math.min(sent, Date.now()) : Date.now()
    const stored = await upsertPeerKey(db, {
      address: fromAddr,
      key,
      source: 'autocrypt',
      preferEncrypt: header.preferEncrypt,
      seenAt
    })
    return stored ? key : null
  } catch {
    return null
  }
}

async function decryptPgpMime(
  source: Buffer,
  outer: { headers: Buffer; body: Buffer },
  boundary: string | undefined,
  keys: Keys,
  fromAddr: string | null
): Promise<SecureParseResult> {
  const parts = boundary ? splitMultipart(outer.body, boundary) : []
  // RFC 3156: part 1 = version (application/pgp-encrypted), part 2 = ciphertext
  const payload = parts[1] ? splitEntity(parts[1]) : null
  const armored = payload
    ? decodeTransferEncoding(
        payload.body,
        headerValue(parseHeaders(payload.headers), 'content-transfer-encoding')
      ).toString('latin1')
    : ''
  const result = await decryptArmored(armored, keys, fromAddr)
  if (!result) return failedResult(source, 'pgp-mime')

  const inner = Buffer.from(result.data)
  // The decrypted entity may itself be multipart/signed (sign, then encrypt)
  const innerEntity = splitEntity(inner)
  const innerType = parseContentType(headerValue(parseHeaders(innerEntity.headers), 'content-type'))
  let sig = result.signature
  if (
    sig.status === 'none' &&
    innerType.type === 'multipart/signed' &&
    isPgpSignature(innerType.params.protocol)
  ) {
    sig = await verifyMultipartSigned(innerEntity.body, innerType.params.boundary, keys, fromAddr)
  }
  const built = buildDecryptedMessage(outer.headers, inner)
  const parsed = await parseMail(built.source)
  if (built.protectedSubject) parsed.subject = built.protectedSubject
  return {
    parsed,
    security: securityOf('pgp-mime', true, 'ok', sig, built.protectedSubject)
  }
}

/** Decrypts an armored message; null if no own key fits or it is broken. */
async function decryptArmored(
  armored: string,
  keys: Keys,
  fromAddr: string | null
): Promise<{ data: Uint8Array; signature: SignatureResult } | null> {
  if (!armored.includes('-----BEGIN PGP MESSAGE-----') || armored.length > MAX_ARMORED_BYTES) {
    return null
  }
  const decryptionKeys = await keys.decryption()
  if (decryptionKeys.length === 0) return null
  try {
    const verificationKeys = await keys.verification()
    const message = await openpgp.readMessage({ armoredMessage: armored })
    const { data, signatures } = await openpgp.decrypt({
      message,
      decryptionKeys,
      verificationKeys,
      format: 'binary'
    })
    const signature = await evaluateSignatures(signatures, verificationKeys, fromAddr)
    return { data: data as Uint8Array, signature }
  } catch (error) {
    console.warn(
      '[pgp] Entschlüsselung fehlgeschlagen:',
      error instanceof Error ? error.message.slice(0, 120) : 'unbekannt'
    )
    return null
  }
}

/** First signature decides; signed-by-another-address counts as a mismatch. */
async function evaluateSignatures(
  signatures: Array<{ keyID: openpgp.KeyID; verified: Promise<true> }>,
  verificationKeys: openpgp.PublicKey[],
  fromAddr: string | null
): Promise<SignatureResult> {
  if (signatures.length === 0) return NO_SIGNATURE
  const sig = signatures[0]
  const signer = verificationKeys.find((k) => k.getKeys(sig.keyID).length > 0)
  if (!signer) return { status: 'unknown_key', fingerprint: null, address: null }
  const fingerprint = signer.getFingerprint().toUpperCase()
  try {
    await sig.verified
  } catch {
    return { status: 'invalid', fingerprint, address: null }
  }
  const addresses = keyAddresses(signer)
  const matches = fromAddr !== null && addresses.includes(fromAddr)
  return {
    status: matches ? 'valid' : 'mismatch',
    fingerprint,
    address: matches ? fromAddr : (addresses[0] ?? null)
  }
}

/** RFC 3156 multipart/signed: detached signature over the exact first part. */
async function verifyMultipartSigned(
  body: Buffer,
  boundary: string | undefined,
  keys: Keys,
  fromAddr: string | null
): Promise<SignatureResult> {
  const parts = boundary ? splitMultipart(body, boundary) : []
  if (parts.length < 2) return { status: 'invalid', fingerprint: null, address: null }
  const sigEntity = splitEntity(parts[1])
  const armoredSignature = decodeTransferEncoding(
    sigEntity.body,
    headerValue(parseHeaders(sigEntity.headers), 'content-transfer-encoding')
  ).toString('latin1')
  try {
    const verificationKeys = await keys.verification()
    const signature = await openpgp.readSignature({ armoredSignature })
    const message = await openpgp.createMessage({ binary: toCrlf(parts[0]) })
    const { signatures } = await openpgp.verify({
      message,
      signature,
      verificationKeys
    })
    return evaluateSignatures(signatures, verificationKeys, fromAddr)
  } catch {
    return { status: 'invalid', fingerprint: null, address: null }
  }
}

const ARMOR_MESSAGE = /^\s*(-----BEGIN PGP MESSAGE-----[\s\S]*?-----END PGP MESSAGE-----)\s*$/
const ARMOR_SIGNED =
  /^\s*(-----BEGIN PGP SIGNED MESSAGE-----[\s\S]*?-----END PGP SIGNATURE-----)\s*$/

/** Inline PGP: the whole text body is one armored block (no mixing). */
async function handleInline(
  parsed: ParsedMail,
  keys: Keys,
  fromAddr: string | null
): Promise<SecureParseResult | null> {
  const text = parsed.text
  if (!text) return null
  const encrypted = ARMOR_MESSAGE.exec(text)?.[1]
  if (encrypted) {
    const result = await decryptArmored(encrypted, keys, fromAddr)
    if (!result) {
      return {
        parsed: lockedBody(parsed),
        security: securityOf('inline', true, 'failed', NO_SIGNATURE)
      }
    }
    const plain = new TextDecoder('utf-8').decode(result.data)
    return {
      parsed: withText(parsed, plain),
      security: securityOf('inline', true, 'ok', result.signature)
    }
  }
  const signed = ARMOR_SIGNED.exec(text)?.[1]
  if (signed) {
    try {
      const verificationKeys = await keys.verification()
      const message = await openpgp.readCleartextMessage({ cleartextMessage: signed })
      const { signatures, data } = await openpgp.verify({
        message,
        verificationKeys
      })
      const sig = await evaluateSignatures(signatures, verificationKeys, fromAddr)
      return {
        parsed: withText(parsed, String(data)),
        security: securityOf('inline', false, 'none', sig)
      }
    } catch {
      return {
        parsed,
        security: securityOf('inline', false, 'none', {
          status: 'invalid',
          fingerprint: null,
          address: null
        })
      }
    }
  }
  return null
}

function withText(parsed: ParsedMail, text: string): ParsedMail {
  // Decrypted inline text replaces the body; any HTML version would be the
  // armored block again (or worse, an attacker's mix) — drop it.
  return { ...parsed, text, html: null, snippet: makeSnippet(text, null) }
}

/** What we keep of a message we cannot open: headers, no body. */
function lockedBody(parsed: ParsedMail): ParsedMail {
  return { ...parsed, text: null, html: null, snippet: LOCKED_SNIPPET, attachments: [] }
}

const LOCKED_SNIPPET = 'Verschlüsselte Nachricht'

async function failedResult(
  source: Buffer,
  format: MessageSecurity['format']
): Promise<SecureParseResult> {
  const parsed = await parseMail(source)
  return { parsed: lockedBody(parsed), security: securityOf(format, true, 'failed', NO_SIGNATURE) }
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
  if (type.type !== 'multipart/encrypted' || !isPgp(type.params.protocol)) return source
  const parts = type.params.boundary ? splitMultipart(outer.body, type.params.boundary) : []
  const payload = parts[1] ? splitEntity(parts[1]) : null
  if (!payload) return source
  const armored = decodeTransferEncoding(
    payload.body,
    headerValue(parseHeaders(payload.headers), 'content-transfer-encoding')
  ).toString('latin1')
  const result = await decryptArmored(
    armored,
    { decryption: () => unlockedOwnKeys(db), verification: async () => [] },
    null
  )
  return result ? buildDecryptedMessage(outer.headers, Buffer.from(result.data)).source : source
}
