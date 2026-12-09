import { describe, expect, it } from 'vitest'
import { encryptionStatus, shortFingerprint } from '@renderer/features/paper/encryption-status'
import type { MessageSecurityInfo } from '@shared/types'

const base: MessageSecurityInfo = {
  format: 'pgp-mime',
  encrypted: true,
  decryption: 'ok',
  signature: 'none',
  signerFingerprint: null,
  signerAddress: null
}

describe('encryptionStatus', () => {
  it('calm line for encrypted mail, alert for problems', () => {
    expect(encryptionStatus(base)).toMatchObject({ tone: 'ok', title: 'pgpEncrypted' })
    expect(encryptionStatus({ ...base, signature: 'valid' })?.title).toBe('pgpEncryptedSigned')
    expect(encryptionStatus({ ...base, decryption: 'failed' })?.tone).toBe('alert')
    expect(encryptionStatus({ ...base, signature: 'invalid' })?.tone).toBe('alert')
    expect(encryptionStatus({ ...base, signature: 'mismatch' })?.tone).toBe('alert')
  })

  it('signed-only mail shows the signer; unsigned plain mail shows nothing', () => {
    expect(encryptionStatus({ ...base, encrypted: false, signature: 'valid' })?.title).toBe(
      'pgpSigned'
    )
    expect(encryptionStatus({ ...base, encrypted: false, signature: 'unknown_key' })?.tone).toBe(
      'info'
    )
    expect(encryptionStatus({ ...base, encrypted: false })).toBeNull()
  })

  it('formats the comparable end of a fingerprint', () => {
    expect(shortFingerprint('0123456789ABCDEF0123456789ABCDEF01234567')).toBe('89AB CDEF 0123 4567')
    expect(shortFingerprint(null)).toBe('')
  })
  it('S/MIME speaks of certificates and never asks for a PGP key', () => {
    const smime: MessageSecurityInfo = { ...base, format: 'smime', encrypted: false }
    expect(encryptionStatus({ ...smime, signature: 'valid' })).toMatchObject({
      tone: 'ok',
      title: 'pgpSigned',
      note: 'smimeCertNote'
    })
    expect(encryptionStatus({ ...smime, signature: 'unknown_key' })?.title).toBe('smimeUntrusted')
    expect(encryptionStatus({ ...smime, signature: 'invalid' })?.tone).toBe('alert')
    expect(encryptionStatus({ ...smime, signature: 'none' })).toBeNull()
    expect(encryptionStatus({ ...smime, encrypted: true, decryption: 'failed' })?.title).toBe(
      'smimeEncrypted'
    )
    expect(encryptionStatus({ ...smime, encrypted: true, signature: 'valid' })?.title).toBe(
      'pgpEncryptedSigned'
    )
    expect(encryptionStatus({ ...smime, encrypted: true })?.title).toBe('pgpEncrypted')
  })
})
