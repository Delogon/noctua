import type { MessageSecurityInfo } from '@shared/types'
import type { StringKey } from '@renderer/i18n/strings'

/** OpenPGP verdict → what the mail view shows (pure, see EncryptionStatus.tsx). */

type Tone = 'ok' | 'info' | 'alert'

interface Status {
  tone: Tone
  title: StringKey
  note: StringKey | null
}

export function encryptionStatus(security: MessageSecurityInfo): Status | null {
  if (security.format === 'smime') return smimeStatus(security)
  if (security.decryption === 'failed') {
    return { tone: 'alert', title: 'pgpFailed', note: 'pgpFailedNote' }
  }
  switch (security.signature) {
    case 'invalid':
      return { tone: 'alert', title: 'pgpInvalid', note: null }
    case 'mismatch':
      return { tone: 'alert', title: 'pgpMismatch', note: null }
    case 'valid':
      return {
        tone: 'ok',
        title: security.encrypted ? 'pgpEncryptedSigned' : 'pgpSigned',
        note: 'pgpKeyNote'
      }
    case 'unknown_key':
      return security.encrypted
        ? { tone: 'ok', title: 'pgpEncrypted', note: 'pgpUnknownKeyNote' }
        : { tone: 'info', title: 'pgpUnknownKey', note: 'pgpUnknownKeyNote' }
    case 'none':
      return security.encrypted
        ? { tone: 'ok', title: 'pgpEncrypted', note: 'pgpUnsignedNote' }
        : null
  }
}

/** S/MIME: same tones, own wording (certificates and issuers, not keys). */
function smimeStatus(security: MessageSecurityInfo): Status | null {
  if (security.decryption === 'failed') {
    return { tone: 'info', title: 'smimeEncrypted', note: 'smimeEncryptedNote' }
  }
  switch (security.signature) {
    case 'invalid':
      return { tone: 'alert', title: 'pgpInvalid', note: null }
    case 'mismatch':
      return { tone: 'alert', title: 'pgpMismatch', note: null }
    case 'valid':
      return {
        tone: 'ok',
        title: security.encrypted ? 'pgpEncryptedSigned' : 'pgpSigned',
        note: 'smimeCertNote'
      }
    case 'unknown_key':
      return security.encrypted
        ? { tone: 'ok', title: 'pgpEncrypted', note: 'smimeUntrustedNote' }
        : { tone: 'info', title: 'smimeUntrusted', note: 'smimeUntrustedNote' }
    case 'none':
      return security.encrypted
        ? { tone: 'ok', title: 'pgpEncrypted', note: 'pgpUnsignedNote' }
        : null
  }
}

/** "1234 5678 9ABC DEF0" — the last 16 hex digits, the part people compare. */
export function shortFingerprint(fpr: string | null): string {
  if (!fpr) return ''
  return (fpr.slice(-16).match(/.{4}/g) ?? []).join(' ')
}
