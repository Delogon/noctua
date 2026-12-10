import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TEXT_SCALE, applyStartupFrameSettings, usePaper } from '@renderer/stores/paper'

/** Text size setting: ⌘+/⌘−/⌘0 step through the sizes, persisted as ui.textSize. */

const invokeMock = vi.fn().mockResolvedValue({ ok: true })
// Stubbed before every test: the config's unstubGlobals undoes stubs after each one
const windowStub = { noctua: { invoke: invokeMock, on: vi.fn() } }
beforeEach(() => {
  vi.stubGlobal('window', windowStub)
})

describe('text size', () => {
  beforeEach(() => {
    invokeMock.mockClear()
    usePaper.setState({ textSize: 'default' })
  })

  it('steps up, clamps at the largest size and resets', () => {
    const { stepTextSize } = usePaper.getState()
    stepTextSize(1)
    expect(usePaper.getState().textSize).toBe('large')
    stepTextSize(1)
    stepTextSize(1)
    expect(usePaper.getState().textSize).toBe('larger')
    stepTextSize(0)
    expect(usePaper.getState().textSize).toBe('default')
    stepTextSize(-1)
    expect(usePaper.getState().textSize).toBe('default')
  })

  it('persists a change and skips no-op steps', () => {
    usePaper.getState().stepTextSize(1)
    expect(invokeMock).toHaveBeenCalledWith('settings:set', { key: 'ui.textSize', value: 'large' })
    invokeMock.mockClear()
    usePaper.getState().stepTextSize(-1)
    usePaper.getState().stepTextSize(-1)
    expect(invokeMock).toHaveBeenCalledTimes(1)
  })

  it('restores the saved size at startup and ignores unknown values', () => {
    applyStartupFrameSettings({ 'ui.textSize': 'larger' })
    expect(usePaper.getState().textSize).toBe('larger')
    usePaper.setState({ textSize: 'default' })
    applyStartupFrameSettings({ 'ui.textSize': 'huge' })
    expect(usePaper.getState().textSize).toBe('default')
  })

  it('never scales text below the default sizes', () => {
    expect(Math.min(...Object.values(TEXT_SCALE))).toBe(1)
  })
})
