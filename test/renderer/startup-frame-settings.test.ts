import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePaper } from '@renderer/stores/paper'
import {
  STARTUP_FRAME_SETTING_KEYS,
  applyStartupFrameSettings,
  loadStartupFrameSettings
} from '@renderer/stores/paper'
import { applyStartupLanguage, useI18n } from '@renderer/lib/i18n'
import {
  reportStartupInboxUsable,
  resetStartupInboxUsableForTests
} from '@renderer/lib/startup-signal'

/**
 * Startup slice regressions:
 * - the frame preferences are read in ONE `settings:getMany` (no per-key storm),
 * - they are applied in one store update and missing values keep the defaults
 *   (layout, panes, theme, language, onboarding untouched),
 * - the "inbox usable" signal is functional and strictly one-shot.
 */

const invokeMock = vi.fn().mockResolvedValue({ ok: true })
// Stubbed before every test: the config's unstubGlobals undoes stubs after each one
const windowStub = {
  noctua: { invoke: invokeMock, on: vi.fn() }
}
beforeEach(() => {
  vi.stubGlobal('window', windowStub)
})

const DEFAULT_STATE = (): Record<string, unknown> => ({
  layout: usePaper.getState().layout,
  theme: usePaper.getState().theme,
  showList: usePaper.getState().showList,
  showRail: usePaper.getState().showRail,
  showFolders: usePaper.getState().showFolders,
  showFolderPane: usePaper.getState().showFolderPane,
  paneWidths: usePaper.getState().paneWidths
})

describe('Startup-Frame-Einstellungen', () => {
  beforeEach(() => {
    invokeMock.mockClear()
    invokeMock.mockResolvedValue({ ok: true })
    usePaper.setState({
      layout: 'letterpress',
      theme: 'light',
      showList: true,
      showRail: true,
      showFolders: false,
      showFolderPane: true
    })
    useI18n.setState({ lang: 'de' })
    resetStartupInboxUsableForTests()
  })

  it('liest Sprache und Frame-Einstellungen mit genau einem settings:getMany', async () => {
    invokeMock.mockResolvedValue({
      values: { 'ui.layout': 'classic', 'ui.theme': 'dark', 'ui.language': 'en' }
    })

    const values = await loadStartupFrameSettings(['noctua.onboarded'])

    expect(invokeMock).toHaveBeenCalledTimes(1)
    const [channel, input] = invokeMock.mock.calls[0]
    expect(channel).toBe('settings:getMany')
    expect(input.keys).toEqual([...STARTUP_FRAME_SETTING_KEYS, 'noctua.onboarded'])
    expect(values['ui.layout']).toBe('classic')
    expect(usePaper.getState().layout).toBe('classic')
    expect(usePaper.getState().theme).toBe('dark')
  })

  it('wendet alle gespeicherten Werte in einem einzigen Update an', () => {
    const before = DEFAULT_STATE()
    let updates = 0
    const unsubscribe = usePaper.subscribe(() => {
      updates += 1
    })

    applyStartupFrameSettings({
      'ui.showList': '0',
      'ui.showRail': '0',
      'ui.layout': 'classic',
      'mail.showFolders': '1',
      'ui.theme': 'dark',
      'ui.showFolderPane': '0',
      'ui.paneWidths': JSON.stringify({ list: 460 })
    })
    unsubscribe()

    const after = usePaper.getState()
    expect(updates).toBe(1)
    expect(after.showList).toBe(false)
    expect(after.showRail).toBe(false)
    expect(after.layout).toBe('classic')
    expect(after.showFolders).toBe(true)
    expect(after.theme).toBe('dark')
    expect(after.showFolderPane).toBe(false)
    expect(after.paneWidths.list).toBe(460)
    expect(before.layout).toBe('letterpress')
  })

  it('lässt Defaults unverändert, wenn nichts gespeichert ist (neue/aktualisierte DB)', () => {
    const before = DEFAULT_STATE()
    applyStartupFrameSettings({
      'ui.showList': null,
      'ui.showRail': null,
      'ui.layout': null,
      'mail.showFolders': null,
      'ui.theme': null,
      'ui.showFolderPane': null,
      'ui.paneWidths': null
    })
    expect(DEFAULT_STATE()).toEqual(before)
  })

  it('behält die Standardbreiten bei kaputtem ui.paneWidths', () => {
    const before = usePaper.getState().paneWidths
    applyStartupFrameSettings({ 'ui.paneWidths': '{kein json' })
    expect(usePaper.getState().paneWidths).toEqual(before)
  })

  it('meldet Lesefehler ohne die Oberfläche zu blockieren', async () => {
    invokeMock.mockRejectedValueOnce(new Error('IPC weg'))
    const values = await loadStartupFrameSettings()
    expect(values).toEqual({})
    expect(usePaper.getState().layout).toBe('letterpress')
  })

  it('übernimmt nur bekannte Sprachwerte und behält sonst den Default', () => {
    expect(applyStartupLanguage('en')).toBe(true)
    expect(useI18n.getState().lang).toBe('en')
    expect(applyStartupLanguage('fr')).toBe(false)
    expect(useI18n.getState().lang).toBe('en')
    expect(applyStartupLanguage(null)).toBe(false)
    expect(useI18n.getState().lang).toBe('en')
  })
})

describe('Startup-Signal "Posteingang nutzbar"', () => {
  beforeEach(() => {
    invokeMock.mockClear()
    invokeMock.mockResolvedValue({ accepted: true })
    resetStartupInboxUsableForTests()
  })

  it('meldet genau einmal, unabhängig von weiteren Aufrufen', () => {
    reportStartupInboxUsable('rows')
    reportStartupInboxUsable('rows')
    reportStartupInboxUsable('onboarding')
    expect(invokeMock).toHaveBeenCalledTimes(1)
    expect(invokeMock.mock.calls[0]).toEqual(['startup:inboxUsable', { reason: 'rows' }])
  })

  it('läuft auch bei abgelehnter Meldung nicht in einen Fehler', async () => {
    invokeMock.mockRejectedValueOnce(new Error('main weg'))
    expect(() => reportStartupInboxUsable('empty')).not.toThrow()
    await Promise.resolve()
    expect(invokeMock).toHaveBeenCalledTimes(1)
  })
})
