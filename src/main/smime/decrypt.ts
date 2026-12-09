import {
  constants,
  createDecipheriv,
  createECDH,
  createHash,
  createPrivateKey,
  privateDecrypt
} from 'node:crypto'
import * as asn1js from 'asn1js'
import * as pkijs from 'pkijs'
import { ensureSmimeEngine } from './verify'

/**
 * Opens S/MIME EnvelopedData (RFC 5652/8551) with an own certificate.
 * PKI.js handles ECDH key agreement and RSA-OAEP; RSA PKCS#1 v1.5 key
 * transport (what most mail clients still send) is not in WebCrypto, so that
 * case is done with Node's crypto here.
 */

const RSA_ENCRYPTION = '1.2.840.113549.1.1.1'
const AES_CBC: Record<string, string> = {
  '2.16.840.1.101.3.4.1.2': 'aes-128-cbc',
  '2.16.840.1.101.3.4.1.22': 'aes-192-cbc',
  '2.16.840.1.101.3.4.1.42': 'aes-256-cbc'
}

function ab(buf: Buffer | Uint8Array): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}

export async function decryptSmime(
  der: Buffer,
  own: Array<{ certificate: Buffer; pkcs8: Buffer }>
): Promise<Buffer | null> {
  ensureSmimeEngine()
  let env: pkijs.EnvelopedData
  try {
    const asn = asn1js.fromBER(ab(der))
    const info = new pkijs.ContentInfo({ schema: asn.result })
    if (info.contentType !== pkijs.ContentInfo.ENVELOPED_DATA) return null
    env = new pkijs.EnvelopedData({ schema: info.content })
  } catch {
    return null
  }
  for (const { certificate, pkcs8 } of own) {
    const cert = pkijs.Certificate.fromBER(ab(certificate))
    for (let index = 0; index < env.recipientInfos.length; index++) {
      const manual = rsaPkcs1(env, index, cert, pkcs8) ?? ecdhStd(env, index, cert, pkcs8)
      if (manual) return manual
      try {
        const plain = await env.decrypt(index, {
          recipientCertificate: cert,
          recipientPrivateKey: ab(pkcs8)
        })
        return Buffer.from(plain)
      } catch {
        // Not for this certificate, or an algorithm we cannot do: next
      }
    }
  }
  return null
}

/** RSA key transport with PKCS#1 v1.5 padding + AES-CBC content (the common case). */
function rsaPkcs1(
  env: pkijs.EnvelopedData,
  index: number,
  cert: pkijs.Certificate,
  pkcs8: Buffer
): Buffer | null {
  const info = env.recipientInfos[index]
  if (info.variant !== 1) return null
  const ktri = info.value as pkijs.KeyTransRecipientInfo
  if (ktri.keyEncryptionAlgorithm.algorithmId !== RSA_ENCRYPTION) return null
  if (!recipientMatches(ktri, cert)) return null
  const cipherName = AES_CBC[env.encryptedContentInfo.contentEncryptionAlgorithm.algorithmId]
  const encrypted = env.encryptedContentInfo.getEncryptedContent()
  if (!cipherName || !encrypted) return null
  try {
    const key = createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' })
    const cek = privateDecrypt(
      { key, padding: constants.RSA_PKCS1_PADDING },
      Buffer.from(ktri.encryptedKey.valueBlock.valueHexView)
    )
    const params = env.encryptedContentInfo.contentEncryptionAlgorithm
      .algorithmParams as asn1js.OctetString
    const iv = Buffer.from(params.valueBlock.valueHexView)
    const decipher = createDecipheriv(cipherName, cek, iv)
    return Buffer.concat([decipher.update(Buffer.from(encrypted)), decipher.final()])
  } catch {
    return null
  }
}

const KDF_HASH: Record<string, string> = {
  // dhSinglePass-stdDH-*kdf-scheme (RFC 5753), ANSI X9.63 KDF
  '1.3.133.16.840.63.0.2': 'sha1',
  '1.3.132.1.11.0': 'sha224',
  '1.3.132.1.11.1': 'sha256',
  '1.3.132.1.11.2': 'sha384',
  '1.3.132.1.11.3': 'sha512'
}
const AES_WRAP: Record<string, { cipher: string; bits: number }> = {
  '2.16.840.1.101.3.4.1.5': { cipher: 'id-aes128-wrap', bits: 128 },
  '2.16.840.1.101.3.4.1.25': { cipher: 'id-aes192-wrap', bits: 192 },
  '2.16.840.1.101.3.4.1.45': { cipher: 'id-aes256-wrap', bits: 256 }
}
const CURVES: Record<string, string> = {
  'P-256': 'prime256v1',
  'P-384': 'secp384r1',
  'P-521': 'secp521r1'
}

/** ECDH key agreement (RFC 5753, ephemeral-static, standard DH) + AES key wrap. */
function ecdhStd(
  env: pkijs.EnvelopedData,
  index: number,
  cert: pkijs.Certificate,
  pkcs8: Buffer
): Buffer | null {
  const info = env.recipientInfos[index]
  if (info.variant !== 2) return null
  const kari = info.value as pkijs.KeyAgreeRecipientInfo
  const hash = KDF_HASH[kari.keyEncryptionAlgorithm.algorithmId]
  const wrapAlg = new pkijs.AlgorithmIdentifier({
    schema: kari.keyEncryptionAlgorithm.algorithmParams
  })
  const wrap = AES_WRAP[wrapAlg.algorithmId]
  if (!hash || !wrap || kari.originator.variant !== 3) return null
  const mine = kari.recipientEncryptedKeys.encryptedKeys.find((k) => {
    const rid = k.rid
    return (
      rid.variant === 1 &&
      rid.value instanceof pkijs.IssuerAndSerialNumber &&
      rid.value.issuer.isEqual(cert.issuer) &&
      rid.value.serialNumber.isEqual(cert.serialNumber)
    )
  })
  const cipherName = AES_CBC[env.encryptedContentInfo.contentEncryptionAlgorithm.algorithmId]
  const encrypted = env.encryptedContentInfo.getEncryptedContent()
  if (!mine || !cipherName || !encrypted) return null
  try {
    const jwk = createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' }).export({
      format: 'jwk'
    })
    const curve = jwk.crv ? CURVES[jwk.crv] : undefined
    if (!curve || !jwk.d) return null
    const ecdh = createECDH(curve)
    ecdh.setPrivateKey(Buffer.from(jwk.d, 'base64url'))
    const originator = kari.originator.value as pkijs.OriginatorPublicKey
    const z = ecdh.computeSecret(Buffer.from(originator.publicKey.valueBlock.valueHexView))
    // ECC-CMS-SharedInfo: wrap algorithm, optional ukm, key length in bits
    const sharedInfo = new asn1js.Sequence({
      value: [
        new pkijs.AlgorithmIdentifier({ algorithmId: wrapAlg.algorithmId }).toSchema(),
        ...(kari.ukm
          ? [
              new asn1js.Constructed({
                idBlock: { tagClass: 3, tagNumber: 0 },
                value: [kari.ukm]
              })
            ]
          : []),
        new asn1js.Constructed({
          idBlock: { tagClass: 3, tagNumber: 2 },
          value: [new asn1js.OctetString({ valueHex: bitsBE(wrap.bits) })]
        })
      ]
    })
    const info2 = Buffer.from(sharedInfo.toBER(false))
    const kek = x963Kdf(hash, z, info2, wrap.bits / 8)
    const unwrap = createDecipheriv(wrap.cipher, kek, Buffer.from('A6A6A6A6A6A6A6A6', 'hex'))
    const cek = Buffer.concat([
      unwrap.update(Buffer.from(mine.encryptedKey.valueBlock.valueHexView)),
      unwrap.final()
    ])
    const params = env.encryptedContentInfo.contentEncryptionAlgorithm
      .algorithmParams as asn1js.OctetString
    const decipher = createDecipheriv(cipherName, cek, Buffer.from(params.valueBlock.valueHexView))
    return Buffer.concat([decipher.update(Buffer.from(encrypted)), decipher.final()])
  } catch {
    return null
  }
}

function bitsBE(bits: number): ArrayBuffer {
  const out = Buffer.alloc(4)
  out.writeUInt32BE(bits)
  return ab(out)
}

/** ANSI X9.63 KDF: Hash(Z || counter || SharedInfo), counter from 1. */
export function x963Kdf(hash: string, z: Buffer, sharedInfo: Buffer, length: number): Buffer {
  const parts: Buffer[] = []
  let total = 0
  for (let counter = 1; total < length; counter++) {
    const c = Buffer.alloc(4)
    c.writeUInt32BE(counter)
    const block = createHash(hash).update(z).update(c).update(sharedInfo).digest()
    parts.push(block)
    total += block.length
  }
  return Buffer.concat(parts).subarray(0, length)
}

function recipientMatches(ktri: pkijs.KeyTransRecipientInfo, cert: pkijs.Certificate): boolean {
  const rid = ktri.rid
  if (rid instanceof pkijs.IssuerAndSerialNumber) {
    return rid.issuer.isEqual(cert.issuer) && rid.serialNumber.isEqual(cert.serialNumber)
  }
  // Subject key identifier: let PKI.js decide
  return false
}
