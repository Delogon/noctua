import { powerMonitor, systemPreferences } from 'electron'
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import type { PushChannel, PushPayload } from '@shared/ipc-contract'
import { getDb, getSetting, setSetting } from './db'
import { deleteSecret, getSecret, setSecret } from './auth/secrets'

/**
 * App lock (Touch ID). Off by default. When on, Noctua locks at start, when
 * the Mac's screen locks or it goes to sleep, and after a few minutes without
 * use. While locked the renderer shows only the lock screen and the main
 * process refuses every IPC call except the few the lock screen needs, so a
 * locked window cannot be used to read mail.
 *
 * Touch ID is not always there (lid closed with an external keyboard, a Mac
 * without the sensor, too many failed fingers), so switching the lock on
 * also sets an unlock password. It always works, which rules out a lockout.
 * Only a scrypt hash is kept, in the encrypted secret store.
 */

export const APP_LOCK_KEY = 'security.appLock'
export const APP_LOCK_MINUTES_KEY = 'security.appLockMinutes'
export const APP_LOCK_MINUTE_CHOICES = [0, 1, 5, 15, 60] as const
const DEFAULT_MINUTES = 5
const IDLE_POLL_MS = 30_000

const PASSWORD_SECRET = 'appLock.password'
export const APP_LOCK_PASSWORD_MIN = 6
/** Wrong passwords allowed before each further try has to wait. */
const FREE_ATTEMPTS = 5
const MAX_WAIT_MS = 15 * 60_000
const SCRYPT_LOG_N = 15

type UnlockResult = {
  ok: boolean
  error?: 'unavailable' | 'failed' | 'wait'
  /** error 'wait': seconds until the next password try */
  retryAfter?: number
}

function scryptAsync(
  password: string,
  salt: Buffer,
  logN: number,
  length: number
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(
      password.normalize('NFC'),
      salt,
      length,
      { N: 2 ** logN, maxmem: 64 << 20 },
      (error, derivedKey) => {
        if (error) reject(error)
        else resolve(derivedKey)
      }
    )
  })
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const hash = await scryptAsync(password, salt, SCRYPT_LOG_N, 32)
  return ['scrypt', SCRYPT_LOG_N, salt.toString('base64'), hash.toString('base64')].join(':')
}

async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [scheme, logN, salt, hash] = stored.split(':')
  if (scheme !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64')
  const actual = await scryptAsync(
    password,
    Buffer.from(salt, 'base64'),
    Number(logN),
    expected.length
  )
  return timingSafeEqual(actual, expected)
}

export function hasUnlockPassword(): boolean {
  return getSecret(PASSWORD_SECRET) !== null
}

/** Wait after `failures` wrong passwords: none for the first five, then 30 s doubling. */
export function passwordDelayMs(failures: number): number {
  if (failures < FREE_ATTEMPTS) return 0
  return Math.min(30_000 * 2 ** (failures - FREE_ATTEMPTS), MAX_WAIT_MS)
}

type PushFn = <C extends PushChannel>(channel: C, payload: PushPayload<C>) => void

export function appLockEnabled(): boolean {
  return getSetting(APP_LOCK_KEY) === '1'
}

/** Minutes without use before locking; 0 = only at start, screen lock and sleep. */
export function appLockMinutes(): number {
  const n = Number(getSetting(APP_LOCK_MINUTES_KEY) ?? DEFAULT_MINUTES)
  return (APP_LOCK_MINUTE_CHOICES as readonly number[]).includes(n) ? n : DEFAULT_MINUTES
}

export function touchIdAvailable(): boolean {
  try {
    // macOS only: elsewhere the method does not exist and this throws
    return systemPreferences.canPromptTouchID()
  } catch {
    return false
  }
}

/**
 * Should an idle or backgrounded app lock now? `idleMs` is the longer of the
 * system idle time and how long the window has been in the background.
 */
export function shouldLockAfter(idleMs: number, minutes: number): boolean {
  return minutes > 0 && idleMs >= minutes * 60_000
}

/** IPC the lock screen may use while locked; everything else is refused. */
export function allowedWhileLocked(channel: string, input: unknown): boolean {
  if (channel === 'appLock:status' || channel === 'appLock:unlock') return true
  // Language and theme of the lock screen itself
  if (channel === 'settings:get') {
    const key = (input as { key?: unknown } | null)?.key
    return typeof key === 'string' && key.startsWith('ui.')
  }
  if (channel === 'settings:getMany') {
    const keys = (input as { keys?: unknown } | null)?.keys
    return Array.isArray(keys) && keys.every((k) => typeof k === 'string' && k.startsWith('ui.'))
  }
  return false
}

class AppLock {
  private locked = false
  private push: PushFn = () => {}
  private backgroundSince: number | null = null
  private timer: NodeJS.Timeout | null = null
  private unlocking: Promise<UnlockResult> | null = null
  private failures = 0
  private lastFailure = 0
  private readonly onPowerLock = (): void => this.lock()
  private listenersAttached = false

  init(push: PushFn): void {
    this.dispose()
    this.push = push
    // Locked from the first frame on: the window never shows mail first
    this.locked = appLockEnabled()
    powerMonitor.on('lock-screen', this.onPowerLock)
    powerMonitor.on('suspend', this.onPowerLock)
    this.listenersAttached = true
    this.timer = setInterval(() => this.checkIdle(), IDLE_POLL_MS)
    this.timer.unref?.()
  }

  dispose(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    if (this.listenersAttached) {
      if (typeof powerMonitor.off === 'function') {
        powerMonitor.off('lock-screen', this.onPowerLock)
        powerMonitor.off('suspend', this.onPowerLock)
      }
      this.listenersAttached = false
    }
  }

  isLocked(): boolean {
    return this.locked
  }

  lock(): void {
    if (this.locked || !appLockEnabled()) return
    this.locked = true
    this.push('appLock:changed', { locked: true })
  }

  /** Window focus changes: time in the background counts as idle. */
  windowFocusChanged(focused: boolean): void {
    if (!focused) {
      this.backgroundSince ??= Date.now()
      return
    }
    const since = this.backgroundSince
    this.backgroundSince = null
    if (since !== null && shouldLockAfter(Date.now() - since, appLockMinutes())) this.lock()
  }

  private checkIdle(): void {
    if (this.locked || !appLockEnabled()) return
    let idleMs: number
    try {
      idleMs = powerMonitor.getSystemIdleTime() * 1000
    } catch {
      idleMs = 0
    }
    if (this.backgroundSince !== null) idleMs = Math.max(idleMs, Date.now() - this.backgroundSince)
    if (shouldLockAfter(idleMs, appLockMinutes())) this.lock()
  }

  async unlock(reason: string, password?: string): Promise<UnlockResult> {
    if (!this.locked) return { ok: true }
    // One unlock attempt at a time (Touch ID prompt or async scrypt verification)
    this.unlocking ??= (
      password !== undefined ? this.unlockWithPassword(password) : this.prompt(reason)
    ).finally(() => {
      this.unlocking = null
    })
    return this.unlocking
  }

  private async prompt(reason: string): Promise<UnlockResult> {
    if (!touchIdAvailable()) return { ok: false, error: 'unavailable' }
    try {
      await systemPreferences.promptTouchID(reason)
    } catch {
      return { ok: false, error: 'failed' }
    }
    return this.opened()
  }

  private async unlockWithPassword(password: string): Promise<UnlockResult> {
    const wait = this.lastFailure + passwordDelayMs(this.failures) - Date.now()
    if (wait > 0) return { ok: false, error: 'wait', retryAfter: Math.ceil(wait / 1000) }
    const stored = getSecret(PASSWORD_SECRET)
    if (!stored || !(await passwordMatches(password, stored))) {
      this.failures++
      this.lastFailure = Date.now()
      const next = passwordDelayMs(this.failures)
      return next > 0
        ? { ok: false, error: 'wait', retryAfter: Math.ceil(next / 1000) }
        : { ok: false, error: 'failed' }
    }
    return this.opened()
  }

  private opened(): UnlockResult {
    this.locked = false
    this.backgroundSince = null
    this.failures = 0
    this.lastFailure = 0
    this.push('appLock:changed', { locked: false })
    return { ok: true }
  }

  /**
   * Settings. Switching the lock on needs an unlock password (given now or
   * set before); switching it off forgets the password.
   */
  async configure(opts: { enabled?: boolean; minutes?: number; password?: string }): Promise<{
    ok: boolean
    error?: string
  }> {
    if (opts.password !== undefined && opts.password.length < APP_LOCK_PASSWORD_MIN) {
      return { ok: false, error: 'password' }
    }
    if (opts.enabled === true && opts.password === undefined && !hasUnlockPassword()) {
      return { ok: false, error: 'password' }
    }
    if (
      opts.minutes !== undefined &&
      !(APP_LOCK_MINUTE_CHOICES as readonly number[]).includes(opts.minutes)
    ) {
      return { ok: false, error: 'minutes' }
    }
    const passwordHash =
      opts.password !== undefined && opts.enabled !== false
        ? await hashPassword(opts.password)
        : null
    getDb().transaction(() => {
      if (passwordHash !== null) setSecret(PASSWORD_SECRET, passwordHash)
      if (opts.minutes !== undefined) setSetting(APP_LOCK_MINUTES_KEY, String(opts.minutes))
      if (opts.enabled !== undefined) setSetting(APP_LOCK_KEY, opts.enabled ? '1' : '0')
      if (opts.enabled === false) deleteSecret(PASSWORD_SECRET)
    })()
    return { ok: true }
  }

  status(): {
    enabled: boolean
    available: boolean
    hasPassword: boolean
    locked: boolean
    minutes: number
  } {
    return {
      enabled: appLockEnabled(),
      available: touchIdAvailable(),
      hasPassword: hasUnlockPassword(),
      locked: this.locked,
      minutes: appLockMinutes()
    }
  }

  /** Tests only */
  resetForTests(): void {
    this.dispose()
    this.locked = false
    this.backgroundSince = null
    this.unlocking = null
    this.failures = 0
    this.lastFailure = 0
  }
}

export const appLock = new AppLock()
