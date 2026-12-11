import type Database from 'better-sqlite3-multiple-ciphers'
import * as openpgp from 'openpgp'
import { isSenderDomainVerified } from '../db/repos/message-headers'
import { makeSnippet, parseMail, type ParsedMail } from '../mail/parser'
import {
  NO_SIGNATURE,
  securityOf,
  type MessageSecurity,
  type SignatureResult
} from '../mail-security/types'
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

export interface PgpSecureParseResult {
  parsed: ParsedMail
  security: MessageSecurity | null
}

const MAX_ARMORED_BYTES = 25 * 1024 * 1024
const LOCKED_SNIPPET = 'Verschlüsselte Nachricht'
const ARMOR_MESSAGE = /^\s*(-----BEGIN PGP MESSAGE-----[\s\S]*?-----END PGP MESSAGE-----)\s*$/
const ARMOR_SIGNED =
  /^\s*(-----BEGIN PGP SIGNED MESSAGE-----[\s\S]*?-----END PGP SIGNATURE-----)\s*$/

export interface PgpIncomingKeys {
  decryption: () => Promise<openpgp.PrivateKey[]>
  verification: () => Promise<openpgp.PublicKey[]>
}

export function isPgpProtocol(protocol: string | undefined): boolean {
  return protocol?.toLowerCase() === 'application/pgp-encrypted'
}

export function isPgpSignatureProtocol(protocol: string | undefined): boolean {
  return protocol?.toLowerCase() === 'application/pgp-signature'
}

export function extractFromAddress(value: string | null): string | null {
  if (!value) return null
  const angle = value.match(/<([^<>\s]+@[^<>\s]+)>/)
  const bare = angle?.[1] ?? value.match(/[^\s<>"',;:]+@[^\s<>"',;:]+/)?.[0]
  return bare ? bare.toLowerCase() : null
}

export async function createPgpIncomingKeys(
  db: Database.Database,
  outer: { headers: Buffer },
  outerFields: HeaderField[],
  fromAddr: string | null
): Promise<PgpIncomingKeys> {
  // Autocrypt keys are only learned from mail whose sender domain the
  // provider authenticated — otherwise a forged From could plant a key and
  // later "validly" sign as that person.
  const senderVerified = isSenderDomainVerified(outer.headers.toString('latin1'), false, fromAddr)
  const autocryptKey = senderVerified ? await importAutocrypt(db, outerFields, fromAddr) : null
  let ownKeys: openpgp.PrivateKey[] | null = null
  let verifyKeys: openpgp.PublicKey[] | null = null
  return {
    decryption: async (): Promise<openpgp.PrivateKey[]> => (ownKeys ??= await unlockedOwnKeys(db)),
    verification: async (): Promise<openpgp.PublicKey[]> =>
      (verifyKeys ??= [
        ...(await verificationKeysFor(db, fromAddr)),
        ...(autocryptKey ? [autocryptKey] : [])
      ])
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

export async function decryptPgpMime(
  source: Buffer,
  outer: { headers: Buffer; body: Buffer },
  boundary: string | undefined,
  keys: PgpIncomingKeys,
  fromAddr: string | null
): Promise<PgpSecureParseResult> {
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
  if (!result) return failedPgpResult(source, 'pgp-mime')

  const inner = Buffer.from(result.data)
  // The decrypted entity may itself be multipart/signed (sign, then encrypt)
  const innerEntity = splitEntity(inner)
  const innerType = parseContentType(headerValue(parseHeaders(innerEntity.headers), 'content-type'))
  let sig = result.signature
  if (
    sig.status === 'none' &&
    innerType.type === 'multipart/signed' &&
    isPgpSignatureProtocol(innerType.params.protocol)
  ) {
    sig = await verifyPgpMultipartSigned(innerEntity.body, innerType.params.boundary, keys, fromAddr)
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
  keys: PgpIncomingKeys,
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
export async function verifyPgpMultipartSigned(
  body: Buffer,
  boundary: string | undefined,
  keys: PgpIncomingKeys,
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

/** Inline PGP: the whole text body is one armored block (no mixing). */
export async function handleInlinePgp(
  parsed: ParsedMail,
  keys: PgpIncomingKeys,
  fromAddr: string | null
): Promise<PgpSecureParseResult | null> {
  const text = parsed.text
  if (!text) return null
  const encrypted = ARMOR_MESSAGE.exec(text)?.[1]
  if (encrypted) {
    const result = await decryptArmored(encrypted, keys, fromAddr)
    if (!result) {
      return {
        parsed: withLockedBody(parsed),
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
export function withLockedBody(parsed: ParsedMail): ParsedMail {
  return { ...parsed, text: null, html: null, snippet: LOCKED_SNIPPET, attachments: [] }
}

async function failedPgpResult(
  source: Buffer,
  format: MessageSecurity['format']
): Promise<PgpSecureParseResult> {
  const parsed = await parseMail(source)
  return {
    parsed: withLockedBody(parsed),
    security: securityOf(format, true, 'failed', NO_SIGNATURE)
  }
}

/** Raw multipart/encrypted PGP/MIME source → decrypted inner source when possible. */
export async function openPgpEncryptedSource(
  db: Database.Database,
  source: Buffer,
  outer: { headers: Buffer; body: Buffer },
  boundary: string | undefined
): Promise<Buffer> {
  const parts = boundary ? splitMultipart(outer.body, boundary) : []
  const payload = parts[1] ? splitEntity(parts[1]) : null
  if (!payload) return source
  const armored = decodeTransferEncoding(
    payload.body,
    headerValue(parseHeaders(payload.headers), 'content-transfer-encoding')
  ).toString('latin1')
  const result = await decryptArmored(
    armored,
    {
      decryption: () => unlockedOwnKeys(db),
      verification: async () => []
    },
    null
  )
  return result ? buildDecryptedMessage(outer.headers, Buffer.from(result.data)).source : source
}
