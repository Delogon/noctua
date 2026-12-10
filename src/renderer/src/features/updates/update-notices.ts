import type { InvokeOutput } from '@shared/ipc-contract'
import { invoke, onPush } from '@renderer/lib/ipc'
import { t } from '@renderer/lib/i18n'
import { toast, type ToastAction } from '@renderer/stores/toast'
import { cleanIpcError } from '@renderer/features/paper/account-states'

// Update notices as one persistent info toast (Design 1c): a later notice
// (repeated 6-hourly check, download finished) replaces the earlier one
// instead of stacking.
let noticeId: number | null = null

function showNotice(text: string, action?: ToastAction): void {
  if (noticeId !== null) toast.dismiss(noticeId)
  noticeId = toast.info(text, { dismiss: true, ...(action ? { action } : {}) })
}

/** Listens for update pushes from main; returns the unsubscribe. */
export function installUpdateNotices(): () => void {
  const offAvailable = onPush('updates:available', ({ latest, url }) =>
    showNotice(t('updateAvailable', { v: latest }), {
      label: t('updateDownload'),
      run: () => void invoke('app:openExternal', { url })
    })
  )
  const offReady = onPush('updates:ready', ({ version }) =>
    showNotice(t('updateReady', { v: version }), {
      label: t('updateRestart'),
      run: () => void invoke('updates:install', undefined)
    })
  )
  return () => {
    offAvailable()
    offReady()
  }
}

/** One line for the result of a check (settings card, menu item). */
export function describeUpdateCheck(result: InvokeOutput<'updates:checkNow'>): string {
  const v = result.latest ?? ''
  if (result.install === 'downloading') return t('updateDownloading', { v })
  if (result.install === 'ready') return t('updateReady', { v })
  if (result.updateAvailable) return t('updateAvailable', { v })
  return result.note ?? t('updateUpToDate')
}

/**
 * App menu "Check for Updates…": always answers. An available or downloaded
 * update brings its own toast (with Download / Restart); everything else
 * (up to date, downloading, off, error) is told here.
 */
export function checkForUpdatesFromMenu(): void {
  void invoke('updates:checkNow', undefined)
    .then((result) => {
      const ownToast =
        result.install === 'ready' || (result.updateAvailable && result.install === 'none')
      if (!ownToast) showNotice(describeUpdateCheck(result))
    })
    .catch((err: unknown) =>
      showNotice(cleanIpcError(err instanceof Error ? err.message : String(err)))
    )
}
