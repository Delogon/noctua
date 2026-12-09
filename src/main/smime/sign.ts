import { createHash, createPrivateKey, randomBytes, sign } from 'node:crypto'
import * as asn1js from 'asn1js'
import * as pkijs from 'pkijs'
import MailComposer from 'nodemailer/lib/mail-composer'
import MimeNode from 'nodemailer/lib/mime-node'
import type Mail from 'nodemailer/lib/mailer'
import { splitEntity } from '../pgp/mime'
import { ensureSmimeEngine } from './verify'
import { envelopeSmime } from './encrypt'
import { getSetting } from '../db'

/**
 * S/MIME signing (RFC 8551, multipart/signed with a detached CMS
 * signature). Outlook, Apple Mail and Thunderbird show it as "signed" and
 * learn the sender's certificate from it, which they need to encrypt back.
 */

export const SMIME_SIGN_KEY = 'smime.sign'

/** Default on: signing only happens once the user imported a certificate. */
export function smimeSignEnabled(): boolean {
  return getSetting(SMIME_SIGN_KEY) !== '0'
}

export interface SmimeSigner {
  certificate: Buffer
  chain: Buffer[]
  pkcs8: Buffer
}

const OID_DATA = '1.2.840.113549.1.7.1'
const OID_CONTENT_TYPE = '1.2.840.113549.1.9.3'
const OID_MESSAGE_DIGEST = '1.2.840.113549.1.9.4'
const OID_SIGNING_TIME = '1.2.840.113549.1.9.5'
const OID_SHA256 = '2.16.840.1.101.3.4.2.1'
const OID_RSA_SHA256 = '1.2.840.113549.1.1.11'
const OID_ECDSA_SHA256 = '1.2.840.10045.4.3.2'

function ab(buf: Buffer | Uint8Array): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}

/** Detached CMS SignedData over `content` (DER). */
export async function signDetached(content: Buffer, signer: SmimeSigner): Promise<Buffer> {
  ensureSmimeEngine()
  const cert = pkijs.Certificate.fromBER(ab(signer.certificate))
  const chain = signer.chain.map((der) => pkijs.Certificate.fromBER(ab(der)))
  const digest = createHash('sha256').update(content).digest()
  const signed = new pkijs.SignedData({
    version: 1,
    encapContentInfo: new pkijs.EncapsulatedContentInfo({ eContentType: OID_DATA }),
    signerInfos: [
      new pkijs.SignerInfo({
        version: 1,
        sid: new pkijs.IssuerAndSerialNumber({
          issuer: cert.issuer,
          serialNumber: cert.serialNumber
        }),
        signedAttrs: new pkijs.SignedAndUnsignedAttributes({
          type: 0,
          attributes: [
            new pkijs.Attribute({
              type: OID_CONTENT_TYPE,
              values: [new asn1js.ObjectIdentifier({ value: OID_DATA })]
            }),
            new pkijs.Attribute({
              type: OID_SIGNING_TIME,
              values: [new asn1js.UTCTime({ valueDate: new Date() })]
            }),
            new pkijs.Attribute({
              type: OID_MESSAGE_DIGEST,
              values: [new asn1js.OctetString({ valueHex: ab(digest) })]
            })
          ]
        })
      })
    ],
    certificates: [cert, ...chain]
  })
  const signerInfo = signed.signerInfos[0]
  // The signature covers the DER of the attributes as a SET (tag 0x31), not
  // the [0] IMPLICIT form they are stored in (RFC 5652, 5.4).
  const attrs = Buffer.from(signerInfo.signedAttrs!.toSchema().toBER(false))
  attrs[0] = 0x31
  const key = createPrivateKey({ key: signer.pkcs8, format: 'der', type: 'pkcs8' })
  const signature = sign('sha256', attrs, key)
  signerInfo.digestAlgorithm = new pkijs.AlgorithmIdentifier({ algorithmId: OID_SHA256 })
  signerInfo.signatureAlgorithm = new pkijs.AlgorithmIdentifier(
    key.asymmetricKeyType === 'rsa'
      ? { algorithmId: OID_RSA_SHA256, algorithmParams: new asn1js.Null() }
      : { algorithmId: OID_ECDSA_SHA256 }
  )
  signerInfo.signature = new asn1js.OctetString({ valueHex: ab(signature) })
  signed.digestAlgorithms = [
    new pkijs.AlgorithmIdentifier({ algorithmId: OID_SHA256, algorithmParams: new asn1js.Null() })
  ]
  const info = new pkijs.ContentInfo({
    contentType: pkijs.ContentInfo.SIGNED_DATA,
    content: signed.toSchema(true)
  })
  return Buffer.from(info.toSchema().toBER(false))
}

const CONTENT_HEADERS = /^content-(type|transfer-encoding|disposition|id|description|language)$/i

/** The body entity of a message as MailComposer builds it, without routing headers. */
async function bodyEntity(message: Mail.Options): Promise<Buffer> {
  const built = await new MailComposer({
    ...message,
    from: undefined,
    to: undefined,
    cc: undefined,
    bcc: undefined,
    subject: undefined,
    messageId: undefined,
    date: undefined,
    inReplyTo: undefined,
    references: undefined,
    headers: undefined
  })
    .compile()
    .build()
  // Canonical form (RFC 8551, 3.1.1): every line ends in CRLF. MailComposer
  // leaves bare LFs inside quoted-printable text, which readers then rewrite.
  const { headers, body } = splitEntity(
    Buffer.from(built.toString('latin1').replace(/\r?\n/g, '\r\n'), 'latin1')
  )
  // Unfolded header fields, keeping their original (folded) bytes
  const fields = headers
    .toString('latin1')
    .split(/\r\n(?![ \t])/)
    .filter((field) => field && CONTENT_HEADERS.test(field.split(':')[0].trim()))
  // No trailing line break: the CRLF before the outer boundary belongs to the
  // delimiter, and readers (OpenSSL among them) disagree on any extra one.
  let end = body.length
  while (end > 0 && (body[end - 1] === 0x0a || body[end - 1] === 0x0d)) end--
  return Buffer.concat([
    Buffer.from(fields.join('\r\n') + '\r\n\r\n', 'latin1'),
    body.subarray(0, end)
  ])
}

function routingHeaders(
  message: Mail.Options & { messageId: string; date: Date }
): Record<string, string> {
  return {
    From: message.from as string,
    To: message.to as string,
    ...(message.cc ? { Cc: message.cc as string } : {}),
    Subject: message.subject ?? '',
    Date: message.date.toUTCString().replace(/GMT/, '+0000'),
    'Message-ID': message.messageId,
    ...(message.inReplyTo ? { 'In-Reply-To': message.inReplyTo as string } : {}),
    ...(message.references ? { References: message.references as string } : {})
  }
}

/** The complete signed message: routing headers outside, signed body inside. */
export async function buildSmimeSignedMail(
  message: Mail.Options & { messageId: string; date: Date },
  signer: SmimeSigner,
  autocrypt: string | null
): Promise<Buffer> {
  const inner = await bodyEntity(message)
  const signature = await signDetached(inner, signer)
  const outer = new MimeNode(
    'multipart/signed; protocol="application/pkcs7-signature"; micalg=sha-256'
  )
  outer.setHeader(routingHeaders(message))
  if (autocrypt) outer.setHeader('Autocrypt', { prepared: true, value: autocrypt })
  outer.appendChild(new MimeNode().setRaw(inner))
  outer
    .createChild('application/pkcs7-signature; name="smime.p7s"')
    .setHeader('Content-Disposition', 'attachment; filename="smime.p7s"')
    .setHeader('Content-Transfer-Encoding', 'base64')
    .setContent(signature)
  return outer.build()
}

/** multipart/signed as a bare MIME entity (no routing headers), to be encrypted. */
async function signedEntity(message: Mail.Options, signer: SmimeSigner): Promise<Buffer> {
  const inner = await bodyEntity(message)
  const signature = await signDetached(inner, signer)
  const boundary = `----noctua-s-${randomBytes(12).toString('hex')}`
  const b64 = signature
    .toString('base64')
    .match(/.{1,76}/g)!
    .join('\r\n')
  return Buffer.concat([
    Buffer.from(
      'Content-Type: multipart/signed; protocol="application/pkcs7-signature";\r\n' +
        ` micalg=sha-256; boundary="${boundary}"\r\n\r\n--${boundary}\r\n`,
      'latin1'
    ),
    inner,
    Buffer.from(
      `\r\n--${boundary}\r\n` +
        'Content-Type: application/pkcs7-signature; name="smime.p7s"\r\n' +
        'Content-Transfer-Encoding: base64\r\n' +
        'Content-Disposition: attachment; filename="smime.p7s"\r\n\r\n' +
        `${b64}\r\n--${boundary}--\r\n`,
      'latin1'
    )
  ])
}

/**
 * Signed, then encrypted (RFC 8551, 3.6): the signature sits inside, so only
 * the recipients see who signed. `recipients` includes the sender's own
 * certificate, so the Sent copy stays readable.
 */
export async function buildSmimeEncryptedMail(
  message: Mail.Options & { messageId: string; date: Date },
  signer: SmimeSigner,
  recipients: Buffer[],
  autocrypt: string | null
): Promise<Buffer> {
  const enveloped = envelopeSmime(await signedEntity(message, signer), recipients)
  const outer = new MimeNode('application/pkcs7-mime; smime-type=enveloped-data; name="smime.p7m"')
  outer.setHeader(routingHeaders(message))
  if (autocrypt) outer.setHeader('Autocrypt', { prepared: true, value: autocrypt })
  outer.setHeader('Content-Disposition', 'attachment; filename="smime.p7m"')
  outer.setHeader('Content-Transfer-Encoding', 'base64')
  outer.setContent(enveloped)
  return outer.build()
}
