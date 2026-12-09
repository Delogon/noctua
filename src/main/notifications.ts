import { app, Notification, BrowserWindow } from 'electron'
import { appLock } from './app-lock'
import type Database from 'better-sqlite3-multiple-ciphers'
import type { PushChannel, PushPayload } from '@shared/ipc-contract'
import icon from '../../resources/icon.png?asset'
import { getSetting } from './db'

type PushFn = <C extends PushChannel>(channel: C, payload: PushPayload<C>) => void

const FRESH_WINDOW_MS = 30 * 60_000

let db: Database.Database | null = null
let push: PushFn = () => {}

export function initNotifications(database: Database.Database, pushFn: PushFn): void {
  db = database
  push = pushFn
}

function enabled(): boolean {
  return (getSetting('notifications.enabled') ?? '1') === '1'
}

/**
 * Lock-screen protection: only "New email" instead of sender, subject,
 * summary (vuln-0015). Privacy by default — only an explicit '0' shows content.
 */
function hideContent(): boolean {
  // A locked app never shows sender or subject, whatever the setting says
  if (appLock.isLocked()) return true
  return getSetting('notifications.hideContent') !== '0'
}

function minPriority(): number {
  const n = Number(getSetting('notifications.minPriority') ?? '4')
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), 5) : 4
}

/**
 * Smart Notifications: only fresh, unread mails whose AI priority reaches the
 * threshold (default P4). P5 with sound, P4 silent. Click focuses the
 * window and opens the thread. Backfilled old mail stays silent.
 */
export function maybeNotify(messageId: number): void {
  if (!db || !enabled() || !Notification.isSupported()) return
  const row = db
    .prepare(
      `SELECT m.thread_key, m.subject, m.from_name, m.from_addr, m.date, m.seen,
              a.priority, a.summary
       FROM messages m
       JOIN ai_annotations a ON a.message_id = m.id
       JOIN folders f ON f.id = m.folder_id
       WHERE m.id = ? AND f.special_use = '\\Inbox'`
    )
    .get(messageId) as
    | {
        thread_key: string
        subject: string | null
        from_name: string | null
        from_addr: string | null
        date: number | null
        seen: number
        priority: number
        summary: string | null
      }
    | undefined
  if (!row) return
  if (row.seen === 1) return
  if (row.priority < minPriority()) return
  if (!row.date || Date.now() - row.date > FRESH_WINDOW_MS) return

  const hidden = hideContent()
  const newMail = getSetting('ui.language') === 'en' ? 'New email' : 'Neue E-Mail'
  const notification = new Notification({
    title: hidden ? 'Noctua' : (row.from_name ?? row.from_addr ?? newMail),
    subtitle: hidden ? undefined : (row.subject ?? undefined),
    body: hidden ? newMail : (row.summary ?? row.subject ?? ''),
    silent: row.priority < 5,
    // macOS uses the Noctua.app icon; Windows/Linux need it explicitly.
    ...(process.platform === 'darwin' ? {} : { icon })
  })
  notification.on('click', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
    push('app:openThread', { threadKey: row.thread_key })
  })
  notification.show()
}

/** Dock badge = number of important unread threads (not all unread ones). */
export function updateBadge(): void {
  if (!db || process.platform !== 'darwin') return
  const row = db
    .prepare(
      `SELECT count(DISTINCT m.thread_key) AS n
       FROM messages m
       JOIN ai_annotations a ON a.message_id = m.id
       JOIN folders f ON f.id = m.folder_id
       WHERE f.special_use = '\\Inbox' AND m.seen = 0
         AND coalesce(a.user_override_category, a.category) NOT IN ('promotions', 'newsletter')
         AND a.priority >= ?`
    )
    .get(minPriority()) as { n: number }
  app.setBadgeCount(row.n)
}

/**
 * Calendar reminder (VALARM) as a macOS notification. Click focuses the
 * window and tells the renderer which event was meant.
 */
export function notifyCalendarReminder(notice: {
  objectId: number
  recurrenceId: string | null
  title: string
  body: string
}): void {
  if (!Notification.isSupported()) return
  const notification = new Notification({
    title: notice.title,
    body: notice.body,
    ...(process.platform === 'darwin' ? {} : { icon })
  })
  notification.on('click', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
    push('calendar:openEvent', { objectId: notice.objectId, recurrenceId: notice.recurrenceId })
  })
  notification.show()
}
