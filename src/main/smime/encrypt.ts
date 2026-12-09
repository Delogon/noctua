import {
  constants,
  createCipheriv,
  createECDH,
  publicEncrypt,
  randomBytes,
  X509Certificate
} from 'node:crypto'
import * as asn1js from 'asn1js'
import * as pkijs from 'pkijs'
import { ensureSmimeEngine } from './verify'
import { x963Kdf } from './decrypt'

/**
 * S/MIME encryption (RFC 8551 EnvelopedData) with the algorithms every
 * mail client opens: AES-256-CBC content, RSA PKCS#1 v1.5 key transport for
 * RSA certificates, ECDH (RFC 5753, ephemeral-static, X9.63 KDF with SHA-256)
 * and AES-256 key wrap for EC certificates. The counterpart of decrypt.ts.
 */

const OID_DATA = '1.2.840.113549.1.7.1'
const OID_RSA = '1.2.840.113549.1.1.1'
const OID_AES256_CBC = '2.16.840.1.101.3.4.1.42'
const OID_AES256_WRAP = '2.16.840.1.101.3.4.1.45'
const OID_ECDH_SHA256 = '1.3.132.1.11.1'
const OID_EC_PUBLIC_KEY = '1.2.840.10045.2.1'
const CURVE_OIDS: Record<string, string> = {
  prime256v1: '1.2.840.10045.3.1.7',
  secp384r1: '1.3.132.0.34',
  secp521r1: '1.3.132.0.35'
}

function ab(buf: Buffer | Uint8Array): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}

function issuerAndSerial(cert: pkijs.Certificate): pkijs.IssuerAndSerialNumber {
  return new pkijs.IssuerAndSerialNumber({ issuer: cert.issuer, serialNumber: cert.serialNumber })
}

function rsaRecipient(der: Buffer, cert: pkijs.Certificate, cek: Buffer): pkijs.RecipientInfo {
  const encryptedKey = publicEncrypt(
    { key: new X509Certificate(der).publicKey, padding: constants.RSA_PKCS1_PADDING },
    cek
  )
  return new pkijs.RecipientInfo({
    variant: 1,
    value: new pkijs.KeyTransRecipientInfo({
      version: 0,
      rid: issuerAndSerial(cert),
      keyEncryptionAlgorithm: new pkijs.AlgorithmIdentifier({
        algorithmId: OID_RSA,
        algorithmParams: new asn1js.Null()
      }),
      encryptedKey: new asn1js.OctetString({ valueHex: ab(encryptedKey) })
    })
  })
}

function ecRecipient(der: Buffer, cert: pkijs.Certificate, cek: Buffer): pkijs.RecipientInfo {
  const publicKey = new X509Certificate(der).publicKey
  const curve = publicKey.asymmetricKeyDetails?.namedCurve
  const jwk = publicKey.export({ format: 'jwk' })
  if (!curve || !CURVE_OIDS[curve] || !jwk.x || !jwk.y) {
    throw new Error(`S/MIME: Kurve ${curve ?? '?'} wird nicht unterstützt`)
  }
  const recipientPoint = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from(jwk.y, 'base64url')
  ])
  const ephemeral = createECDH(curve)
  const ephemeralPoint = ephemeral.generateKeys()
  const z = ephemeral.computeSecret(recipientPoint)
  // ECC-CMS-SharedInfo: wrap algorithm, key length in bits ([2])
  const bits = Buffer.alloc(4)
  bits.writeUInt32BE(256)
  const sharedInfo = new asn1js.Sequence({
    value: [
      new pkijs.AlgorithmIdentifier({ algorithmId: OID_AES256_WRAP }).toSchema(),
      new asn1js.Constructed({
        idBlock: { tagClass: 3, tagNumber: 2 },
        value: [new asn1js.OctetString({ valueHex: ab(bits) })]
      })
    ]
  })
  const kek = x963Kdf('sha256', z, Buffer.from(sharedInfo.toBER(false)), 32)
  const wrap = createCipheriv('id-aes256-wrap', kek, Buffer.from('A6A6A6A6A6A6A6A6', 'hex'))
  const wrapped = Buffer.concat([wrap.update(cek), wrap.final()])
  return new pkijs.RecipientInfo({
    variant: 2,
    value: new pkijs.KeyAgreeRecipientInfo({
      version: 3,
      originator: new pkijs.OriginatorIdentifierOrKey({
        variant: 3,
        value: new pkijs.OriginatorPublicKey({
          algorithm: new pkijs.AlgorithmIdentifier({
            algorithmId: OID_EC_PUBLIC_KEY,
            algorithmParams: new asn1js.ObjectIdentifier({ value: CURVE_OIDS[curve] })
          }),
          publicKey: new asn1js.BitString({ valueHex: ab(ephemeralPoint) })
        })
      }),
      keyEncryptionAlgorithm: new pkijs.AlgorithmIdentifier({
        algorithmId: OID_ECDH_SHA256,
        algorithmParams: new pkijs.AlgorithmIdentifier({ algorithmId: OID_AES256_WRAP }).toSchema()
      }),
      recipientEncryptedKeys: new pkijs.RecipientEncryptedKeys({
        encryptedKeys: [
          new pkijs.RecipientEncryptedKey({
            rid: new pkijs.KeyAgreeRecipientIdentifier({
              variant: 1,
              value: issuerAndSerial(cert)
            }),
            encryptedKey: new asn1js.OctetString({ valueHex: ab(wrapped) })
          })
        ]
      })
    })
  })
}

/** EnvelopedData (DER ContentInfo) of `content` for every certificate given. */
export function envelopeSmime(content: Buffer, certificates: Buffer[]): Buffer {
  ensureSmimeEngine()
  const cek = randomBytes(32)
  const iv = randomBytes(16)
  const cipher = createCipheriv('aes-256-cbc', cek, iv)
  const encrypted = Buffer.concat([cipher.update(content), cipher.final()])
  const recipientInfos = certificates.map((der) => {
    const cert = pkijs.Certificate.fromBER(ab(der))
    const type = new X509Certificate(der).publicKey.asymmetricKeyType
    if (type === 'rsa') return rsaRecipient(der, cert, cek)
    if (type === 'ec') return ecRecipient(der, cert, cek)
    throw new Error(`S/MIME: Schlüsseltyp ${type ?? '?'} wird nicht unterstützt`)
  })
  const env = new pkijs.EnvelopedData({
    // 2 as soon as key agreement (ECDH) is in (RFC 5652, 6.1)
    version: recipientInfos.some((r) => r.variant === 2) ? 2 : 0,
    recipientInfos,
    encryptedContentInfo: new pkijs.EncryptedContentInfo({
      contentType: OID_DATA,
      contentEncryptionAlgorithm: new pkijs.AlgorithmIdentifier({
        algorithmId: OID_AES256_CBC,
        algorithmParams: new asn1js.OctetString({ valueHex: ab(iv) })
      }),
      encryptedContent: new asn1js.OctetString({ valueHex: ab(encrypted) })
    })
  })
  const info = new pkijs.ContentInfo({
    contentType: pkijs.ContentInfo.ENVELOPED_DATA,
    content: env.toSchema()
  })
  return Buffer.from(info.toSchema().toBER(false))
}
