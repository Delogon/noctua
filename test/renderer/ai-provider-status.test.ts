import { describe, expect, it } from 'vitest'
import { relearnFailureKey } from '@renderer/features/paper/account-states'
import { owlAskState } from '@renderer/features/owl/owl-ask'

// The renderer follows the configured drafting provider: a missing
// OpenRouter key is only shown as the reason when drafting runs on OpenRouter.

describe('relearnFailureKey (RETRAIN failure line)', () => {
  it('maps every main reason to its own line', () => {
    expect(relearnFailureKey('no-sent')).toBe('voiceNoSent')
    expect(relearnFailureKey('no-key')).toBe('voiceBlockedNoKey')
    expect(relearnFailureKey('local-only')).toBe('voiceBlockedLocalOnly')
    expect(relearnFailureKey('no-model')).toBe('voiceBlockedNoModel')
    expect(relearnFailureKey('no-profile')).toBe('voiceBlockedNoProfile')
  })
})

describe('owlAskState (question row of the owl)', () => {
  it('awake when drafting works, e.g. on Ollama without an OpenRouter key', () => {
    expect(owlAskState({ ready: true, block: null })).toEqual({
      asleep: false,
      noteKey: 'owlAskNote'
    })
  })

  it('awake while the status is still loading', () => {
    expect(owlAskState(undefined).asleep).toBe(false)
  })

  it('asleep with the matching reason when drafting is blocked', () => {
    expect(owlAskState({ ready: false, block: 'no-key' })).toEqual({
      asleep: true,
      noteKey: 'owlAskDisabled'
    })
    expect(owlAskState({ ready: false, block: 'local-only' }).noteKey).toBe('owlAskLocalOnly')
    expect(owlAskState({ ready: false, block: 'no-model' }).noteKey).toBe('owlAskNoModel')
    expect(owlAskState({ ready: false, block: 'no-profile' }).noteKey).toBe('owlAskNoModel')
  })
})
