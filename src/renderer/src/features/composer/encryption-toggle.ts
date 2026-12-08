import type { InvokeOutput } from '@shared/ipc-contract'

export type EncryptionToggleState =
  | { kind: 'encrypted'; postQuantum: boolean }
  /** Possible, but switched off (composer or setting) */
  | { kind: 'off' }
  /** Automatic mode and someone has no key: goes out unencrypted */
  | { kind: 'plain'; missing: string[]; missingOwnKey: boolean }
  /** Asked for, but someone has no key: sending is refused until switched off */
  | { kind: 'blocked'; missing: string[]; missingOwnKey: boolean }

/**
 * What the composer shows. Only null before the first answer: once there are
 * recipients the user always sees whether the email will be encrypted.
 */
export function encryptionToggleState(
  plan: InvokeOutput<'pgp:recipients'> | undefined,
  encrypt: boolean | undefined
): EncryptionToggleState | null {
  if (!plan) return null
  if (plan.encrypt) return { kind: 'encrypted', postQuantum: plan.postQuantum }
  if (plan.possible) return { kind: 'off' }
  const missing = plan.recipients.filter((r) => r.state === 'missing').map((r) => r.address)
  return {
    kind: encrypt === true ? 'blocked' : 'plain',
    missing,
    missingOwnKey: plan.missingOwnKey
  }
}
