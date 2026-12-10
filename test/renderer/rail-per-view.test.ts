import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyStartupFrameSettings, railOpen, usePaper } from '@renderer/stores/paper'

/** Owl rail per view (audit B3): open in the inbox by default, closed elsewhere, remembered per view. */

const invokeMock = vi.fn().mockResolvedValue({ ok: true })
// Stubbed before every test: the config's unstubGlobals undoes stubs after each one
const windowStub = { noctua: { invoke: invokeMock, on: vi.fn() } }
beforeEach(() => {
  vi.stubGlobal('window', windowStub)
})

describe('owl rail per view', () => {
  beforeEach(() => {
    invokeMock.mockClear()
    usePaper.setState({ view: 'inbox', showRail: true, railByView: {} })
  })

  it('is open while reading and writing mail, closed elsewhere by default', () => {
    expect(railOpen(usePaper.getState())).toBe(true)
    usePaper.setState({ view: 'compose' })
    expect(railOpen(usePaper.getState())).toBe(true)
    for (const view of ['settings', 'tasks', 'waiting', 'calendar', 'chat'] as const) {
      usePaper.setState({ view })
      expect(railOpen(usePaper.getState())).toBe(false)
    }
  })

  it('remembers a toggle for that view only', () => {
    usePaper.setState({ view: 'tasks' })
    usePaper.getState().toggleRail()
    expect(railOpen(usePaper.getState())).toBe(true)
    expect(invokeMock).toHaveBeenCalledWith('settings:set', {
      key: 'ui.railByView',
      value: JSON.stringify({ tasks: true })
    })
    usePaper.setState({ view: 'settings' })
    expect(railOpen(usePaper.getState())).toBe(false)
    usePaper.setState({ view: 'inbox' })
    expect(railOpen(usePaper.getState())).toBe(true)
  })

  it('keeps ui.showRail for the inbox', () => {
    usePaper.getState().toggleRail()
    expect(usePaper.getState().showRail).toBe(false)
    expect(invokeMock).toHaveBeenCalledWith('settings:set', { key: 'ui.showRail', value: '0' })
  })

  it('restores saved views at startup and ignores broken values', () => {
    applyStartupFrameSettings({ 'ui.railByView': '{"settings":true,"tasks":"yes","bogus":true}' })
    expect(usePaper.getState().railByView).toEqual({ settings: true })
    usePaper.setState({ railByView: {} })
    applyStartupFrameSettings({ 'ui.railByView': '{nope' })
    expect(usePaper.getState().railByView).toEqual({})
  })
})
