import { webcrypto, X509Certificate } from 'node:crypto'
import { rootCertificates } from 'node:tls'
import * as asn1js from 'asn1js'
import * as pkijs from 'pkijs'

/**
 * S/MIME (RFC 8551) signature checks, reading side. Verifies CMS SignedData
 * from multipart/signed (detached, application/pkcs7-signature) and opaque
 * signed-data (application/pkcs7-mime; smime-type=signed-data). Nothing here
 * goes to the network: no OCSP/CRL lookups, trust comes from the bundled root
 * certificates (Node's Mozilla bundle) only.
 */

let engineReady = false
export function ensureSmimeEngine(): void {
  if (engineReady) return
  pkijs.setEngine(
    'node-webcrypto',
    new pkijs.CryptoEngine({ name: 'node-webcrypto', crypto: webcrypto as unknown as Crypto })
  )
  engineReady = true
}

export type SmimeSignatureStatus = 'valid' | 'invalid' | 'untrusted' | 'mismatch'

export interface SmimeSignatureResult {
  status: SmimeSignatureStatus
  /** SHA-256 of the signer certificate, hex upper case */
  fingerprint: string | null
  /** E-mail addresses in the signer certificate */
  addresses: string[]
  /** Signer certificate (DER), so its sender can later be encrypted to */
  certificate: Buffer | null
}

let trustOverride: pkijs.Certificate[] | null = null
let systemRoots: pkijs.Certificate[] | null = null

/** Tests only: replace the trusted roots (null = back to the bundled ones). */
export function setSmimeTrustForTests(pems: string[] | null): void {
  trustOverride = pems ? pems.map(certFromPem) : null
}

function trustAnchors(): pkijs.Certificate[] {
  if (trustOverride) return trustOverride
  if (!systemRoots) {
    systemRoots = []
    for (const pem of rootCertificates) {
      try {
        systemRoots.push(certFromPem(pem))
      } catch {
        // A root pkijs cannot parse is simply not a trust anchor here
      }
    }
  }
  return systemRoots
}

function certFromPem(pem: string): pkijs.Certificate {
  const der = Buffer.from(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64')
  return pkijs.Certificate.fromBER(new Uint8Array(der))
}

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}

function readSignedData(der: Buffer): pkijs.SignedData {
  const asn = asn1js.fromBER(toArrayBuffer(der))
  if (asn.offset === -1) throw new Error('not DER')
  const info = new pkijs.ContentInfo({ schema: asn.result })
  if (info.contentType !== pkijs.ContentInfo.SIGNED_DATA) throw new Error('not signed-data')
  return new pkijs.SignedData({ schema: info.content })
}

/** E-mail addresses of a certificate: subjectAltName rfc822Name, else subject emailAddress. */
export function certificateAddresses(der: Buffer): string[] {
  try {
    const x509 = new X509Certificate(der)
    const fromSan = (x509.subjectAltName ?? '')
      .split(/,\s*/)
      .filter((entry) => entry.startsWith('email:'))
      .map((entry) => entry.slice(6).trim().toLowerCase())
    if (fromSan.length > 0) return fromSan
    const subjectMail = x509.subject.match(/(?:^|\n)emailAddress=([^\n]+)/)?.[1]
    return subjectMail ? [subjectMail.trim().toLowerCase()] : []
  } catch {
    return []
  }
}

const OID_EMAIL_PROTECTION = '1.3.6.1.5.5.7.3.4'
const OID_ANY_EKU = '2.5.29.37.0'
const OID_KEY_USAGE = '2.5.29.15'

/**
 * Purpose checks (RFC 8550, 4.4): the extended key usage, if present, must
 * allow email; the key usage, if present, must allow signing ('sign') or
 * encrypting a content key ('encrypt': key encipherment or key agreement).
 */
export function certificateAllows(der: Buffer, use: 'sign' | 'encrypt'): boolean {
  try {
    const eku = new X509Certificate(der).keyUsage
    if (
      eku &&
      eku.length > 0 &&
      !eku.includes(OID_EMAIL_PROTECTION) &&
      !eku.includes(OID_ANY_EKU)
    ) {
      return false
    }
    const cert = pkijs.Certificate.fromBER(
      der.buffer.slice(der.byteOffset, der.byteOffset + der.byteLength) as ArrayBuffer
    )
    const usage = cert.extensions?.find((e) => e.extnID === OID_KEY_USAGE)?.parsedValue as
      asn1js.BitString | undefined
    if (!usage) return true
    const first = usage.valueBlock.valueHexView[0] ?? 0
    // bit 0 digitalSignature, 1 nonRepudiation, 2 keyEncipherment, 4 keyAgreement
    return use === 'sign' ? (first & 0xc0) !== 0 : (first & 0x28) !== 0
  } catch {
    return false
  }
}

function fingerprintOf(der: Buffer): string {
  return new X509Certificate(der).fingerprint256.replace(/:/g, '').toUpperCase()
}

/**
 * Verifies a CMS SignedData. `content` is the signed data for a detached
 * signature (the exact first part of multipart/signed, CRLF line ends);
 * omitted for opaque signed-data. Returns the embedded content as well.
 */
export async function verifySmime(
  signatureDer: Buffer,
  content: Buffer | null,
  fromAddr: string | null,
  now: Date = new Date()
): Promise<{ result: SmimeSignatureResult; content: Buffer | null }> {
  ensureSmimeEngine()
  const fail: SmimeSignatureResult = {
    status: 'invalid',
    fingerprint: null,
    addresses: [],
    certificate: null
  }
  let signed: pkijs.SignedData
  try {
    signed = readSignedData(signatureDer)
  } catch {
    return { result: fail, content: null }
  }
  const embedded = signed.encapContentInfo.eContent
    ? Buffer.from(signed.encapContentInfo.eContent.getValue())
    : null
  const data = content ?? embedded
  if (!data) return { result: fail, content: null }

  // 1. The signature itself (math + message digest), independent of trust
  const signerCert = await verifiedSigner(signed, data, now)
  if (!signerCert) return { result: fail, content: embedded }

  const certDer = Buffer.from(signerCert.toSchema().toBER(false))
  const addresses = certificateAddresses(certDer)
  const base = { fingerprint: fingerprintOf(certDer), addresses, certificate: certDer }

  // 2. Trust: a chain to a known root, valid now (intermediates from the message)
  const intermediates = (signed.certificates ?? []).filter(
    (c): c is pkijs.Certificate => c instanceof pkijs.Certificate
  )
  // A certificate made for something else (a web server, code signing) does
  // not vouch for email, even from a trusted CA (RFC 8550, 4.4)
  const trusted =
    certificateAllows(certDer, 'sign') && (await chainTrusted([...intermediates, signerCert], now))
  if (!trusted) return { result: { status: 'untrusted', ...base }, content: embedded }

  // 3. The certificate must belong to the sender
  const matches = fromAddr !== null && addresses.includes(fromAddr)
  return { result: { status: matches ? 'valid' : 'mismatch', ...base }, content: embedded }
}

async function verifiedSigner(
  signed: pkijs.SignedData,
  data: Buffer,
  now: Date
): Promise<pkijs.Certificate | null> {
  try {
    const outcome = await signed.verify({
      signer: 0,
      data: toArrayBuffer(data),
      checkChain: false,
      extendedMode: true,
      checkDate: now
    })
    return outcome.signatureVerified ? (outcome.signerCertificate ?? null) : null
  } catch {
    return null
  }
}

async function chainTrusted(certs: pkijs.Certificate[], now: Date): Promise<boolean> {
  try {
    const engine = new pkijs.CertificateChainValidationEngine({
      trustedCerts: trustAnchors(),
      certs,
      checkDate: now
    })
    return (await engine.verify()).result === true
  } catch {
    return false
  }
}
