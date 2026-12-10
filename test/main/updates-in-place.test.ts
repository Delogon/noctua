import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import { setSetting } from '@main/db'
import { setLocalOnly } from '@main/privacy'
import { __setOrgConfigForTest } from '@main/org-config'
import { checkForUpdates, startUpdateChecks, stopUpdateChecks } from '@main/updates'
import { canInstallInPlace, checkInPlace } from '@main/auto-update'
import { isRendererSettingWritable } from '@shared/settings-keys'
import { closeTestDb, createTestDb } from '../helpers/db'

// electron-updater only runs in a packaged macOS app; here its seam is mocked.
vi.mock('@main/auto-update', () => ({
  canInstallInPlace: vi.fn(() => false),
  checkInPlace: vi.fn(),
  installDownloadedUpdate: vi.fn(() => false)
}))

let db: Database.Database
beforeEach(() => {
  db = createTestDb()
  __setOrgConfigForTest(null)
})
afterEach(() => {
  stopUpdateChecks()
  closeTestDb(db)
  vi.mocked(canInstallInPlace).mockReturnValue(false)
  vi.mocked(checkInPlace).mockReset()
  vi.unstubAllGlobals()
})

describe('Automatic update checks switch (updates.autoCheck)', () => {
  it('is a renderer-writable boolean setting', () => {
    expect(isRendererSettingWritable('updates.autoCheck')).toBe(true)
  })

  it("'0': automatic checks stay offline, a manual check still goes out", async () => {
    const fetchMock = vi.fn(async () => Response.json({ tag_name: 'v99.0.0' }))
    vi.stubGlobal('fetch', fetchMock)
    setSetting('updates.autoCheck', '0')
    const auto = await checkForUpdates()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(auto).toMatchObject({ updateAvailable: false, install: 'none' })
    expect(auto.note).toMatch(/Automatische Update-Prüfung ist aus/)
    const manual = await checkForUpdates({ manual: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(manual.updateAvailable).toBe(true)
  })

  it('Local only wins over the switch being on', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    setSetting('updates.autoCheck', '1')
    setLocalOnly(true)
    expect((await checkForUpdates()).note).toMatch(/Nur lokal/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('In-place install (packaged macOS build, GitHub feed)', () => {
  beforeEach(() => vi.mocked(canInstallInPlace).mockReturnValue(true))

  it('uses electron-updater instead of the releases API and reports the download', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const push = vi.fn()
    vi.mocked(checkInPlace).mockImplementation(async (_repo, handlers) => {
      handlers.onReady('9.0.0')
      return { version: '9.0.0', ready: false }
    })
    startUpdateChecks(push)
    const result = await checkForUpdates({ manual: true })
    expect(checkInPlace).toHaveBeenCalledWith('Schereo/noctua', expect.anything())
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result).toMatchObject({ updateAvailable: true, latest: '9.0.0', install: 'downloading' })
    expect(push).toHaveBeenCalledWith('updates:ready', { version: '9.0.0' })
  })

  it('a failed download falls back to the release page notice', async () => {
    const push = vi.fn()
    vi.mocked(checkInPlace).mockImplementation(async (_repo, handlers) => {
      handlers.onFailed('9.0.0')
      return { version: '9.0.0', ready: false }
    })
    startUpdateChecks(push)
    await checkForUpdates({ manual: true })
    expect(push).toHaveBeenCalledWith('updates:available', {
      latest: '9.0.0',
      url: 'https://github.com/Schereo/noctua/releases/latest'
    })
  })

  it('up to date and already downloaded', async () => {
    vi.mocked(checkInPlace).mockResolvedValueOnce(null)
    expect(await checkForUpdates({ manual: true })).toMatchObject({
      updateAvailable: false,
      latest: null,
      install: 'none'
    })
    vi.mocked(checkInPlace).mockResolvedValueOnce({ version: '9.0.0', ready: true })
    expect(await checkForUpdates({ manual: true })).toMatchObject({ install: 'ready' })
  })

  it('a URL feed keeps the notice + link (no in-place install)', async () => {
    __setOrgConfigForTest({ updates: { mode: 'url', url: 'https://u.test/latest.json' } })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ version: '9.0.0', url: 'https://u.test/dl' }))
    )
    expect(await checkForUpdates({ manual: true })).toMatchObject({
      updateAvailable: true,
      install: 'none'
    })
    expect(checkInPlace).not.toHaveBeenCalled()
  })
})
