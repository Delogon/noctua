import type { InvokeOutput } from '@shared/ipc-contract'

export type EncryptionToggleState =
  /** required: the organization allows no plain-text sending */
  | { kind: 'encrypted'; postQuantum: boolean; required?: boolean }
  /** Possible, but switched off (composer or setting) */
  | { kind: 'off' }
  /** Automatic mode and someone has no key: goes out unencrypted */
  | { kind: 'plain'; missing: string[]; missingOwnKey: boolean }
  /** Asked for (or required), but someone has no key: sending is refused */
  | { kind: 'blocked'; missing: string[]; missingOwnKey: boolean; required?: boolean }

/**
 * What the composer shows. Only null before the first answer: once there are
 * recipients the user always sees whether the email will be encrypted.
 */
export function encryptionToggleState(
  plan: InvokeOutput<'pgp:recipients'> | undefined,
  encrypt: boolean | undefined
): EncryptionToggleState | null {
  if (!plan) return null
  if (plan.encrypt) {
    return plan.required
      ? { kind: 'encrypted', postQuantum: plan.postQuantum, required: true }
      : { kind: 'encrypted', postQuantum: plan.postQuantum }
  }
  if (plan.possible) return { kind: 'off' }
  const missing = plan.recipients.filter((r) => r.state === 'missing').map((r) => r.address)
  if (plan.required) {
    return { kind: 'blocked', missing, missingOwnKey: plan.missingOwnKey, required: true }
  }
  return {
    kind: encrypt === true ? 'blocked' : 'plain',
    missing,
    missingOwnKey: plan.missingOwnKey
  }
}

/** Recipients whose key replaced an earlier one recently (composer notice). */
export function changedKeyRecipients(plan: InvokeOutput<'pgp:recipients'> | undefined): string[] {
  if (!plan) return []
  return plan.recipients.filter((r) => r.state === 'key' && r.keyChangedAt).map((r) => r.address)
}
