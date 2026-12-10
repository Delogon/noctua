/** Shared ASN.1 / PKCS#12 / CMS OID constants and ArrayBuffer helpers for S/MIME modules. */

export const OID_DATA = '1.2.840.113549.1.7.1'
export const OID_RSA_ENCRYPTION = '1.2.840.113549.1.1.1'
export const OID_KEY_BAG = '1.2.840.113549.1.12.10.1.1'
export const OID_SHROUDED_KEY_BAG = '1.2.840.113549.1.12.10.1.2'
export const OID_CERT_BAG = '1.2.840.113549.1.12.10.1.3'

/** Copy a Buffer or Uint8Array slice into a standalone ArrayBuffer for ASN.1 / PKI.js. */
export function toArrayBuffer(buf: Buffer | Uint8Array): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}
