import { createDecipheriv, createHash, createHmac, timingSafeEqual } from 'node:crypto'
import * as asn1js from 'asn1js'
import * as pkijs from 'pkijs'

/**
 * Older PKCS#12 files (RFC 7292 PBES1): what Windows ("TripleDES-SHA1"),
 * older macOS keychains and OpenSSL before 3.0 export by default. The key is
 * protected with 3DES, the certificates with RC2-40, both keyed by the
 * PKCS#12 KDF (SHA-1). Neither cipher is in WebCrypto and RC2 is gone from
 * current OpenSSL builds, so both are done here: 3DES with Node's crypto,
 * RC2 (RFC 2268) in a few lines below. Only for reading an imported file.
 */

const OID_DATA = '1.2.840.113549.1.7.1'
const OID_ENCRYPTED_DATA = '1.2.840.113549.1.7.6'
const OID_CERT_BAG = '1.2.840.113549.1.12.10.1.3'
const OID_KEY_BAG = '1.2.840.113549.1.12.10.1.1'
const OID_SHROUDED_KEY_BAG = '1.2.840.113549.1.12.10.1.2'

const PBES1: Record<string, { cipher: 'des-ede3-cbc' | 'des-ede-cbc' | 'rc2'; key: number }> = {
  '1.2.840.113549.1.12.1.3': { cipher: 'des-ede3-cbc', key: 24 },
  '1.2.840.113549.1.12.1.4': { cipher: 'des-ede-cbc', key: 16 },
  '1.2.840.113549.1.12.1.5': { cipher: 'rc2', key: 16 },
  '1.2.840.113549.1.12.1.6': { cipher: 'rc2', key: 5 }
}

export class LegacyP12PasswordError extends Error {}

function ab(buf: Buffer | Uint8Array): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}

/** Content octets of an OCTET STRING, primitive or constructed (BER). */
function octets(value: asn1js.OctetString): Buffer {
  if (!value.idBlock.isConstructed) return Buffer.from(value.valueBlock.valueHexView)
  return Buffer.concat((value.valueBlock.value as asn1js.OctetString[]).map((part) => octets(part)))
}

/** Upper bound on untrusted PKCS#12 KDF iterations to prevent main-thread CPU DoS. */
export const MAX_LEGACY_P12_ITERATIONS = 2_000_000
const OID_SHA1 = '1.3.14.3.2.26'

/** RFC 7292 B.2 with SHA-1 (u = 20, v = 64). id 1 = key, 2 = IV, 3 = MAC key. */
export function pkcs12Kdf(
  password: string,
  salt: Buffer,
  id: 1 | 2 | 3,
  iterations: number,
  length: number
): Buffer {
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_LEGACY_P12_ITERATIONS) {
    throw new Error(`PKCS#12: ungültige Iterationszahl (${iterations})`)
  }
  const u = 20
  const v = 64
  // BMPString, big endian, with two zero bytes at the end
  const pw = Buffer.alloc((password.length + 1) * 2)
  for (let i = 0; i < password.length; i++) pw.writeUInt16BE(password.charCodeAt(i), i * 2)
  const fill = (src: Buffer): Buffer => {
    if (src.length === 0) return Buffer.alloc(0)
    const out = Buffer.alloc(v * Math.ceil(src.length / v))
    for (let i = 0; i < out.length; i++) out[i] = src[i % src.length]
    return out
  }
  const D = Buffer.alloc(v, id)
  let I = Buffer.concat([fill(salt), fill(pw)])
  const out: Buffer[] = []
  let produced = 0
  while (produced < length) {
    let A = createHash('sha1').update(D).update(I).digest()
    for (let i = 1; i < iterations; i++) A = createHash('sha1').update(A).digest()
    out.push(A)
    produced += u
    if (produced >= length) break
    const B = fill(A).subarray(0, v)
    const next = Buffer.alloc(I.length)
    for (let j = 0; j < I.length; j += v) {
      // I_j = (I_j + B + 1) mod 2^(v*8)
      let carry = 1
      for (let k = v - 1; k >= 0; k--) {
        const sum = I[j + k] + B[k] + carry
        next[j + k] = sum & 0xff
        carry = sum >> 8
      }
    }
    I = next
  }
  return Buffer.concat(out).subarray(0, length)
}

// ── RC2 (RFC 2268), decryption only ──

// prettier-ignore
const PITABLE = Buffer.from(
  'd978f9c419ddb5ed28e9fd794aa0d89dc67e37832b76538e624c6488448bfba2' +
  '179a59f587b34f1361456d8d09817d32bd8f40eb86b77b0bf09521225c6b4e82' +
  '54d66593ce60b21c7356c014a78cf1dc1275ca1f3bbee4d1423dd430a33cb626' +
  '6fbf0eda4669075727f21d9bbc944303f811c7f690ef3ee706c3d52fc8661ed7' +
  '08e8eade8052eef784aa72ac354d6a2a961ad2715a1549744b9fd05e0418a4ec' +
  'c2e0416e0f51cbcc2491af50a1f47039997c3a8523b8b47afc02365b25559731' +
  '2d5dfa98e38a92ae05df2910676cbac9d300e6cfe19ea82c6316013f58e289a9' +
  '0d38341bab33ffb0bb480c5fb9b1cd2ec5f3db47e5a59c770aa62068fe7fc1ad',
  'hex'
)

function rc2Expand(key: Buffer, effectiveBits: number): Uint16Array {
  const L = Buffer.alloc(128)
  key.copy(L)
  const T = key.length
  for (let i = T; i < 128; i++) L[i] = PITABLE[(L[i - 1] + L[i - T]) & 0xff]
  const T8 = Math.ceil(effectiveBits / 8)
  const TM = 0xff % 2 ** (8 + effectiveBits - 8 * T8)
  L[128 - T8] = PITABLE[L[128 - T8] & TM]
  for (let i = 127 - T8; i >= 0; i--) L[i] = PITABLE[L[i + 1] ^ L[i + T8]]
  const K = new Uint16Array(64)
  for (let i = 0; i < 64; i++) K[i] = L[2 * i] | (L[2 * i + 1] << 8)
  return K
}

function rc2DecryptBlock(K: Uint16Array, block: Buffer): Buffer {
  const R = [0, 1, 2, 3].map((i) => block.readUInt16LE(i * 2))
  const S = [1, 2, 3, 5]
  let j = 63
  const mixDown = (): void => {
    for (let i = 3; i >= 0; i--) {
      R[i] = ((R[i] >>> S[i]) | (R[i] << (16 - S[i]))) & 0xffff
      R[i] =
        (R[i] - K[j] - (R[(i + 3) % 4] & R[(i + 2) % 4]) - (~R[(i + 3) % 4] & R[(i + 1) % 4])) &
        0xffff
      j--
    }
  }
  const mashDown = (): void => {
    for (let i = 3; i >= 0; i--) R[i] = (R[i] - K[R[(i + 3) % 4] & 63]) & 0xffff
  }
  for (let r = 0; r < 5; r++) mixDown()
  mashDown()
  for (let r = 0; r < 6; r++) mixDown()
  mashDown()
  for (let r = 0; r < 5; r++) mixDown()
  const out = Buffer.alloc(8)
  R.forEach((w, i) => out.writeUInt16LE(w, i * 2))
  return out
}

export function rc2CbcDecrypt(
  key: Buffer,
  effectiveBits: number,
  iv: Buffer,
  data: Buffer
): Buffer {
  if (data.length === 0 || data.length % 8 !== 0) throw new Error('RC2: falsche Blocklänge')
  const K = rc2Expand(key, effectiveBits)
  const out = Buffer.alloc(data.length)
  let prev = iv
  for (let o = 0; o < data.length; o += 8) {
    const block = data.subarray(o, o + 8)
    const plain = rc2DecryptBlock(K, block)
    for (let i = 0; i < 8; i++) out[o + i] = plain[i] ^ prev[i]
    prev = block
  }
  const pad = out[out.length - 1]
  if (pad < 1 || pad > 8 || out.subarray(out.length - pad).some((b) => b !== pad)) {
    throw new LegacyP12PasswordError('padding')
  }
  return out.subarray(0, out.length - pad)
}

function pbes1Decrypt(
  algorithm: pkijs.AlgorithmIdentifier,
  password: string,
  data: Buffer
): Buffer {
  const spec = PBES1[algorithm.algorithmId]
  if (!spec) throw new Error(`PKCS#12: Verfahren ${algorithm.algorithmId} wird nicht unterstützt`)
  const params = algorithm.algorithmParams as asn1js.Sequence
  const salt = octets(params.valueBlock.value[0] as asn1js.OctetString)
  const iterations = (params.valueBlock.value[1] as asn1js.Integer).valueBlock.valueDec
  const key = pkcs12Kdf(password, salt, 1, iterations, spec.key)
  const iv = pkcs12Kdf(password, salt, 2, iterations, 8)
  if (spec.cipher === 'rc2') return rc2CbcDecrypt(key, spec.key * 8, iv, data)
  try {
    const decipher = createDecipheriv(spec.cipher, key, iv)
    return Buffer.concat([decipher.update(data), decipher.final()])
  } catch {
    throw new LegacyP12PasswordError('padding')
  }
}

/** Is this an old-style (PBES1) PKCS#12 file? */
export function isLegacyP12(data: Buffer): boolean {
  try {
    const pfx = pkijs.PFX.fromBER(ab(data))
    const auth = authenticatedSafe(pfx)
    return (
      auth.safeContents.some((ci) => {
        if (ci.contentType !== OID_ENCRYPTED_DATA) return false
        const enc = new pkijs.EncryptedData({ schema: ci.content })
        return enc.encryptedContentInfo.contentEncryptionAlgorithm.algorithmId in PBES1
      }) ||
      safeBags(auth, null).some((bag) => {
        if (bag.bagId !== OID_SHROUDED_KEY_BAG) return false
        const shrouded = bag.bagValue as pkijs.PKCS8ShroudedKeyBag
        return shrouded.encryptionAlgorithm.algorithmId in PBES1
      })
    )
  } catch {
    return false
  }
}

function authenticatedSafe(pfx: pkijs.PFX): pkijs.AuthenticatedSafe {
  if (pfx.authSafe.contentType !== OID_DATA) throw new Error('PKCS#12: Format')
  const asn = asn1js.fromBER(ab(octets(pfx.authSafe.content as asn1js.OctetString)))
  return new pkijs.AuthenticatedSafe({ schema: asn.result })
}

/** Safe bags; encrypted SafeContents only when a password is given. */
function safeBags(auth: pkijs.AuthenticatedSafe, password: string | null): pkijs.SafeBag[] {
  const bags: pkijs.SafeBag[] = []
  for (const ci of auth.safeContents) {
    let der: Buffer | null = null
    if (ci.contentType === OID_DATA) {
      der = octets(ci.content as asn1js.OctetString)
    } else if (ci.contentType === OID_ENCRYPTED_DATA && password !== null) {
      const enc = new pkijs.EncryptedData({ schema: ci.content })
      const encrypted = enc.encryptedContentInfo.getEncryptedContent()
      if (!encrypted) continue
      der = pbes1Decrypt(
        enc.encryptedContentInfo.contentEncryptionAlgorithm,
        password,
        Buffer.from(encrypted)
      )
    }
    if (!der) continue
    const asn = asn1js.fromBER(ab(der))
    if (asn.offset === -1) throw new LegacyP12PasswordError('asn1')
    bags.push(...new pkijs.SafeContents({ schema: asn.result }).safeBags)
  }
  return bags
}

/** Certificates and the PKCS#8 key from an old-style file. */
export function readLegacyP12(
  data: Buffer,
  password: string
): { certs: Buffer[]; pkcs8: Buffer | null } {
  const pfx = pkijs.PFX.fromBER(ab(data))
  const authBytes = octets(pfx.authSafe.content as asn1js.OctetString)
  // The MAC tells a wrong password apart from a broken file
  if (pfx.macData) {
    const mac = pfx.macData
    const digestOid = mac.mac.digestAlgorithm.algorithmId
    if (digestOid === OID_SHA1) {
      const salt = octets(mac.macSalt)
      const key = pkcs12Kdf(password, salt, 3, mac.iterations ?? 1, 20)
      const expected = octets(mac.mac.digest)
      const actual = createHmac('sha1', key).update(authBytes).digest()
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        throw new LegacyP12PasswordError('mac')
      }
    }
  }
  const certs: Buffer[] = []
  let pkcs8: Buffer | null = null
  for (const bag of safeBags(authenticatedSafe(pfx), password)) {
    if (bag.bagId === OID_CERT_BAG) {
      const value = (bag.bagValue as pkijs.CertBag).parsedValue
      if (value instanceof pkijs.Certificate) certs.push(Buffer.from(value.toSchema().toBER(false)))
    } else if (bag.bagId === OID_SHROUDED_KEY_BAG) {
      const shrouded = bag.bagValue as pkijs.PKCS8ShroudedKeyBag
      pkcs8 = pbes1Decrypt(shrouded.encryptionAlgorithm, password, octets(shrouded.encryptedData))
    } else if (bag.bagId === OID_KEY_BAG) {
      pkcs8 = Buffer.from((bag.bagValue as pkijs.PrivateKeyInfo).toSchema().toBER(false))
    }
  }
  return { certs, pkcs8 }
}
