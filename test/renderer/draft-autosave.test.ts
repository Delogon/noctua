import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposer } from '@renderer/stores/composer'
import { initDraftAutosave, removeDraft } from '@renderer/features/paper/draft-autosave'

/**
 * Autosave listens centrally on the composer store: typing is saved
 * debounced, a thread switch saves immediately, send/delete must not
 * revive the draft.
 */

const invokeMock = vi.fn().mockResolvedValue({ ok: true })
// Stubbed before every test: the config's unstubGlobals undoes stubs after each one
const windowStub = { noctua: { invoke: invokeMock, on: vi.fn() } }
beforeEach(() => {
  vi.stubGlobal('window', windowStub)
})

function saveCalls(): unknown[][] {
  return invokeMock.mock.calls.filter(([channel]) => channel === 'drafts:save')
}

function deleteCalls(): unknown[][] {
  return invokeMock.mock.calls.filter(([channel]) => channel === 'drafts:delete')
}

describe('draft-autosave', () => {
  let unsubscribe: () => void

  beforeEach(() => {
    vi.useFakeTimers()
    invokeMock.mockClear()
    useComposer.getState().resetComp()
    invokeMock.mockClear()
    unsubscribe = initDraftAutosave(() => {})
  })

  afterEach(() => {
    unsubscribe()
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('sichert Tippen entprellt als Entwurf', () => {
    useComposer.getState().setComp({ threadKey: 't1', text: 'Hallo Alice', mode: 'ready' })
    expect(saveCalls()).toHaveLength(0)

    vi.advanceTimersByTime(700)
    expect(saveCalls()).toEqual([
      ['drafts:save', { threadKey: 't1', text: 'Hallo Alice', html: '' }]
    ])
  })

  it('bündelt schnelles Tippen zu einer Speicherung mit dem letzten Stand', () => {
    useComposer.getState().setComp({ threadKey: 't1', text: 'Ha', mode: 'ready' })
    vi.advanceTimersByTime(300)
    useComposer.getState().setComp({ text: 'Hallo' })
    vi.advanceTimersByTime(700)

    expect(saveCalls()).toEqual([['drafts:save', { threadKey: 't1', text: 'Hallo', html: '' }]])
  })

  it('sichert beim Threadwechsel sofort, ohne auf die Entprellung zu warten', () => {
    useComposer.getState().setComp({ threadKey: 't1', text: 'Hallo Alice', mode: 'ready' })
    useComposer.getState().resetComp()

    expect(saveCalls()).toEqual([
      ['drafts:save', { threadKey: 't1', text: 'Hallo Alice', html: '' }]
    ])
  })

  it('belebt den Entwurf nach Senden oder Löschen nicht wieder', () => {
    useComposer.getState().setComp({ threadKey: 't1', text: 'Hallo Alice', mode: 'ready' })
    useComposer.getState().setComp({ mode: 'sending' })
    useComposer.getState().resetComp()
    removeDraft('t1')
    vi.advanceTimersByTime(1000)

    expect(saveCalls()).toHaveLength(0)
    expect(deleteCalls()).toEqual([['drafts:delete', { threadKey: 't1' }]])
  })

  it('löscht den gespeicherten Entwurf, wenn der Text bewusst geleert wird', () => {
    useComposer.getState().setComp({ threadKey: 't1', text: 'Hallo Alice', mode: 'ready' })
    vi.advanceTimersByTime(700)
    useComposer.getState().setComp({ text: '', html: '' })

    expect(deleteCalls()).toEqual([['drafts:delete', { threadKey: 't1' }]])
    vi.advanceTimersByTime(1000)
    expect(saveCalls()).toHaveLength(1)
  })

  it('does not fire drafts:save when removeDraft precedes resetComp on discard', () => {
    useComposer.getState().setComp({ threadKey: 't1', text: 'Hallo Alice', mode: 'ready' })
    removeDraft('t1')
    useComposer.getState().resetComp()
    vi.advanceTimersByTime(1000)

    expect(saveCalls()).toHaveLength(0)
    expect(deleteCalls()).toEqual([['drafts:delete', { threadKey: 't1' }]])
  })
})
