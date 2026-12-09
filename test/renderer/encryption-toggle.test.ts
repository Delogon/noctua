import { describe, expect, it } from 'vitest'
import {
  changedKeyRecipients,
  encryptionToggleState
} from '@renderer/features/composer/encryption-toggle'

const plan = (
  over: Partial<{
    possible: boolean
    encrypt: boolean
    missingOwnKey: boolean
    postQuantum: boolean
    required: boolean
  }> = {}
): Parameters<typeof encryptionToggleState>[0] => ({
  possible: false,
  encrypt: false,
  missingOwnKey: false,
  postQuantum: false,
  required: false,
  method: null,
  recipients: [
    { address: 'anna@example.org', state: 'key', keyChangedAt: null },
    { address: 'bert@example.net', state: 'missing', keyChangedAt: null }
  ],
  ...over
})

describe('composer encryption line', () => {
  it('shows nothing only before the first answer', () => {
    expect(encryptionToggleState(undefined, undefined)).toBeNull()
    expect(encryptionToggleState(undefined, true)).toBeNull()
  })
  it('says plainly when the email goes out unencrypted, and why', () => {
    expect(encryptionToggleState(plan(), undefined)).toEqual({
      kind: 'plain',
      missing: ['bert@example.net'],
      missingOwnKey: false
    })
    expect(encryptionToggleState(plan({ missingOwnKey: true }), false)).toEqual({
      kind: 'plain',
      missing: ['bert@example.net'],
      missingOwnKey: true
    })
  })
  it('shows encrypted, or off-but-possible', () => {
    expect(encryptionToggleState(plan({ possible: true, encrypt: true }), undefined)).toEqual({
      kind: 'encrypted',
      postQuantum: false
    })
    expect(
      encryptionToggleState(plan({ possible: true, encrypt: true, postQuantum: true }), undefined)
    ).toEqual({ kind: 'encrypted', postQuantum: true })
    expect(encryptionToggleState(plan({ possible: true }), false)).toEqual({ kind: 'off' })
  })
  it('names who is missing a key when encryption was asked for', () => {
    expect(encryptionToggleState(plan(), true)).toEqual({
      kind: 'blocked',
      missing: ['bert@example.net'],
      missingOwnKey: false
    })
  })
  it('names recipients whose key changed recently', () => {
    expect(changedKeyRecipients(undefined)).toEqual([])
    expect(changedKeyRecipients(plan())).toEqual([])
    const changed = plan({ possible: true, encrypt: true })
    changed.recipients[0].keyChangedAt = 1_700_000_000_000
    expect(changedKeyRecipients(changed)).toEqual(['anna@example.org'])
  })
  it('offers no plain sending when the organization requires encryption', () => {
    expect(encryptionToggleState(plan({ required: true }), undefined)).toEqual({
      kind: 'blocked',
      missing: ['bert@example.net'],
      missingOwnKey: false,
      required: true
    })
    expect(
      encryptionToggleState(plan({ possible: true, encrypt: true, required: true }), false)
    ).toEqual({ kind: 'encrypted', postQuantum: false, required: true })
  })
})
