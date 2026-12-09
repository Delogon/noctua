import { useEffect, useState } from 'react'
import { invoke, onPush } from '@renderer/lib/ipc'
import { initLanguage, useT } from '@renderer/lib/i18n'

/**
 * Renders the app only while it is unlocked. Locked, the app is unmounted
 * (nothing of the mail stays on screen or in the React tree) and only the
 * lock screen remains; the main process refuses all other IPC meanwhile.
 */
export function AppLockGate({ children }: { children: React.ReactNode }): React.JSX.Element | null {
  const [locked, setLocked] = useState<boolean | null>(null)
  useEffect(() => {
    const off = onPush('appLock:changed', ({ locked: next }) => setLocked(next))
    void invoke('appLock:status', undefined)
      .then((s) => setLocked(s.locked))
      // Older main process without the lock: behave as unlocked
      .catch(() => setLocked(false))
    return off
  }, [])
  if (locked === null) return null
  return locked ? <LockScreen /> : <>{children}</>
}

function LockScreen(): React.JSX.Element {
  const t = useT()
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [touchId, setTouchId] = useState<boolean | null>(null)
  const [password, setPassword] = useState('')

  useEffect(() => {
    void invoke('settings:getMany', { keys: ['ui.language', 'ui.theme'] }).then(({ values }) => {
      initLanguage(values['ui.language'])
      if (values['ui.theme'] === 'dark') setTheme('dark')
    })
  }, [])

  const explain = (result: { error?: string; retryAfter?: number }): string =>
    result.error === 'wait'
      ? t('appLockWait', { n: result.retryAfter ?? 30 })
      : result.error === 'unavailable'
        ? t('appLockNoTouchId')
        : t('appLockFailed')

  const unlockTouchId = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const result = await invoke('appLock:unlock', undefined)
      if (!result.ok) {
        if (result.error === 'unavailable') setTouchId(false)
        setError(explain(result))
      }
    } finally {
      setBusy(false)
    }
  }

  const unlockPassword = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy || !password) return
    setBusy(true)
    setError(null)
    try {
      const result = await invoke('appLock:unlock', { password })
      if (!result.ok) {
        setPassword('')
        setError(result.error === 'failed' ? t('appLockWrongPassword') : explain(result))
      }
    } finally {
      setBusy(false)
    }
  }

  // Ask Touch ID right away where it exists (a timer, so StrictMode's
  // double mount asks once); otherwise the password field takes focus.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    void invoke('appLock:status', undefined).then((s) => {
      setTouchId(s.available)
      if (s.available) timer = setTimeout(() => void unlockTouchId(), 0)
    })
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on mount
  }, [])

  return (
    <div className="app-lock" data-theme={theme}>
      <div className="app-lock__card">
        <div className="app-lock__title">{t('appLockTitle')}</div>
        <div className="app-lock__note">
          {t(touchId ? 'appLockScreenNote' : 'appLockScreenNotePassword')}
        </div>
        {touchId && (
          <button
            type="button"
            className="app-lock__button"
            onClick={() => void unlockTouchId()}
            disabled={busy}
            autoFocus
          >
            {t('appLockUnlock')}
          </button>
        )}
        {touchId !== null && (
          <form className="app-lock__password" onSubmit={(e) => void unlockPassword(e)}>
            <label className="app-lock__label" htmlFor="app-lock-password">
              {t(touchId ? 'appLockOrPassword' : 'appLockPassword')}
            </label>
            <div className="app-lock__row">
              <input
                id="app-lock-password"
                type="password"
                className="app-lock__input"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy}
                autoFocus={!touchId}
              />
              <button
                type="submit"
                className={
                  touchId ? 'app-lock__button app-lock__button--quiet' : 'app-lock__button'
                }
                disabled={busy || !password}
              >
                {t('appLockOpen')}
              </button>
            </div>
          </form>
        )}
        {error && (
          <div className="app-lock__error" role="alert">
            {error}
          </div>
        )}
      </div>
    </div>
  )
}
