import { app } from 'electron'
import { autoUpdater } from 'electron-updater'

/**
 * In-place updates through electron-updater, fed by the GitHub releases of the
 * configured repo: the release workflow publishes `latest-mac.yml` and a zip of
 * the signed, notarized app next to the DMG. electron-updater checks the
 * zip's SHA-512 against `latest-mac.yml`; Squirrel.Mac then only installs a
 * bundle signed by the same Developer ID as the running app.
 *
 * Only a packaged macOS build can replace itself; dev builds keep the notice.
 */
export function canInstallInPlace(): boolean {
  return app.isPackaged && process.platform === 'darwin'
}

let feedRepo: string | null = null
let downloading: Promise<void> | null = null
let readyVersion: string | null = null

function configure(repo: string): void {
  if (feedRepo === repo) return
  const [owner, name] = repo.split('/')
  autoUpdater.setFeedURL({ provider: 'github', owner, repo: name })
  // The download starts from checkInPlace, so a check never downloads behind
  // the caller's back (Local only / automatic checks off still apply).
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false
  autoUpdater.logger = null
  feedRepo = repo
}

export type InPlaceCheck = { version: string; ready: boolean } | null

/**
 * Asks the feed for a newer version and, if there is one, downloads it in the
 * background. Resolves as soon as the check is done: null when up to date,
 * otherwise the version and whether it is already downloaded. `onReady` fires
 * once the update is downloaded and verified (right away if it already is),
 * `onFailed` if the download fails.
 */
export async function checkInPlace(
  repo: string,
  handlers: { onReady: (version: string) => void; onFailed: (version: string) => void }
): Promise<InPlaceCheck> {
  configure(repo)
  const result = await autoUpdater.checkForUpdates()
  if (!result?.isUpdateAvailable) return null
  const version = result.updateInfo.version
  if (readyVersion === version) {
    handlers.onReady(version)
    return { version, ready: true }
  }
  if (!downloading) {
    downloading = autoUpdater
      .downloadUpdate()
      .then(
        () => {
          readyVersion = version
          handlers.onReady(version)
        },
        () => handlers.onFailed(version)
      )
      .finally(() => {
        downloading = null
      })
  }
  return { version, ready: false }
}

/** Quits, swaps in the downloaded version and relaunches. No-op without one. */
export function installDownloadedUpdate(): boolean {
  if (!readyVersion) return false
  autoUpdater.quitAndInstall()
  return true
}
