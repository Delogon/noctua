import { UserError } from '@shared/errors'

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

export interface SignatureResult {
  status: SignatureStatus
  fingerprint: string | null
  address: string | null
}

export const NO_SIGNATURE: SignatureResult = { status: 'none', fingerprint: null, address: null }

export function securityOf(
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

export type RecipientKeyState = 'key' | 'missing'

export interface EncryptionPlan {
  /** Every recipient has a key and the sender has one. */
  possible: boolean
  /** Final decision for this send. */
  encrypt: boolean
  recipients: Array<{
    address: string
    state: RecipientKeyState
    /** The key replaced an earlier one recently (ms epoch), else null. */
    keyChangedAt: number | null
  }>
  /** The sender has no usable own key (and none can be created). */
  missingOwnKey: boolean
  /** Encrypted and every key used is post-quantum (ML-KEM-768+X25519). */
  postQuantum: boolean
  /** The organization requires encryption: no plain-text sending. */
  required: boolean
  /**
   * How it would be encrypted: OpenPGP first; S/MIME when not everyone has
   * an OpenPGP key but everyone has a certificate (and so does the sender).
   */
  method: 'pgp' | 'smime' | null
}

export interface PlanInput {
  accountId: number
  recipients: string[]
  /** undefined = automatic (setting), true/false = composer toggle */
  encrypt?: boolean
  /** Ask WKD / keys.openpgp.org for missing keys (per setting). */
  lookup: boolean
  /** Calendar replies (iMIP): exempt from the organization's must-encrypt rule */
  system?: boolean
}

export class EncryptionUnavailableError extends UserError {
  constructor(missing: string[], missingOwnKey: boolean) {
    super(
      missingOwnKey
        ? 'Verschlüsselt senden geht nicht: für dieses Konto gibt es keinen eigenen Schlüssel'
        : `Verschlüsselt senden geht nicht: kein Schlüssel für ${missing.join(', ')}`
    )
    this.name = 'EncryptionUnavailableError'
  }
}
