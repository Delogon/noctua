import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { invoke } from '@renderer/lib/ipc'
import { useT } from '@renderer/lib/i18n'
import { PrivacyToggle } from './PrivacyToggle'
import { UpdatesSection } from './UpdatesSection'
import { SheetShell } from './SheetShell'

/**
 * Privacy settings (Design 3b): remote images are BLOCKED by default until
 * the user allows them — phrased as protection, the default matches the
 * privacy promise. Only an explicit '1' loads automatically; saved decisions
 * of existing users stay untouched. Plus the lock-screen protection for
 * notifications (vuln-0015).
 */
function RemoteImagesPrivacy(): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const [blocked, setBlocked] = useState(true)
  const [hideNotify, setHideNotify] = useState(true)
  const [verifiedOnly, setVerifiedOnly] = useState(true)
  const [stripTracking, setStripTracking] = useState(true)
  useEffect(() => {
    void invoke('settings:get', { key: 'mail.remoteImagesVerifiedOnly' }).then((r) =>
      setVerifiedOnly(r.value !== '0')
    )
    void invoke('settings:get', { key: 'privacy.stripLinkTracking' }).then((r) =>
      setStripTracking(r.value !== '0')
    )
    void invoke('settings:get', { key: 'mail.remoteImagesDefault' }).then((r) =>
      setBlocked(r.value !== '1')
    )
    void invoke('settings:get', { key: 'notifications.hideContent' }).then((r) =>
      setHideNotify(r.value !== '0')
    )
  }, [])
  const toggle = (): void => {
    const next = !blocked
    setBlocked(next)
    void invoke('settings:set', { key: 'mail.remoteImagesDefault', value: next ? '0' : '1' }).then(
      () => {
        void queryClient.invalidateQueries({ queryKey: ['thread'] })
      }
    )
  }
  const toggleVerified = (): void => {
    const next = !verifiedOnly
    setVerifiedOnly(next)
    void invoke('settings:set', {
      key: 'mail.remoteImagesVerifiedOnly',
      value: next ? '1' : '0'
    }).then(() => {
      void queryClient.invalidateQueries({ queryKey: ['thread'] })
    })
  }
  const toggleTracking = (): void => {
    const next = !stripTracking
    setStripTracking(next)
    void invoke('settings:set', { key: 'privacy.stripLinkTracking', value: next ? '1' : '0' })
  }
  const toggleNotify = (): void => {
    const next = !hideNotify
    setHideNotify(next)
    void invoke('settings:set', { key: 'notifications.hideContent', value: next ? '1' : '0' })
  }
  return (
    <div style={{ marginTop: 16 }}>
      <div className="mlabel" style={{ color: 'var(--muted)' }}>
        {t('privacyHead')}
      </div>
      <PrivacyToggle
        on={blocked}
        onToggle={toggle}
        label={t('imagesBlockToggle')}
        note={t('imagesBlockNote')}
      />
      <PrivacyToggle
        on={verifiedOnly}
        onToggle={toggleVerified}
        label={t('imagesVerifiedToggle')}
        note={t('imagesVerifiedNote')}
      />
      <PrivacyToggle
        on={stripTracking}
        onToggle={toggleTracking}
        label={t('linkTrackingToggle')}
        note={t('linkTrackingNote')}
      />
      <PrivacyToggle
        on={hideNotify}
        onToggle={toggleNotify}
        label={t('notifyHideToggle')}
        note={t('notifyHideNote')}
      />
    </div>
  )
}

const APP_LOCK_MINUTES = [0, 1, 5, 15, 60] as const

/** App lock with Touch ID: off by default, only offered where Touch ID works. */
function AppLockSettings(): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const status = useQuery({
    queryKey: ['app-lock'],
    queryFn: () => invoke('appLock:status', undefined)
  })
  const [error, setError] = useState<string | null>(null)
  // Switching on (or changing the password) opens a small password form
  const [setting, setSetting] = useState(false)
  const [first, setFirst] = useState('')
  const [second, setSecond] = useState('')
  const configure = (
    opts: { enabled?: boolean; minutes?: number; password?: string },
    done?: () => void
  ): void => {
    setError(null)
    void invoke('appLock:configure', opts).then((r) => {
      if (!r.ok) setError(t(r.error === 'password' ? 'appLockPasswordShort' : 'appLockFailed'))
      else done?.()
      void queryClient.invalidateQueries({ queryKey: ['app-lock'] })
    })
  }
  const s = status.data
  if (!s) return <></>
  const on = s.enabled
  const savePassword = (event: React.FormEvent): void => {
    event.preventDefault()
    if (first.length < 6) return setError(t('appLockPasswordShort'))
    if (first !== second) return setError(t('appLockPasswordMismatch'))
    configure({ ...(on ? {} : { enabled: true }), password: first }, () => {
      setSetting(false)
      setFirst('')
      setSecond('')
    })
  }
  const fieldStyle: React.CSSProperties = {
    font: '400 var(--fs-xs) var(--mono)',
    padding: '5px 8px',
    border: '1px solid var(--hair)',
    background: 'var(--paper)',
    color: 'var(--ink)',
    width: 180
  }
  return (
    <div>
      <PrivacyToggle
        on={on}
        onToggle={() => {
          setError(null)
          if (on) configure({ enabled: false })
          else setSetting((v) => !v)
        }}
        label={t(s.available ? 'appLockToggle' : 'appLockTogglePassword')}
        note={t('appLockNote')}
      />
      {setting && (
        <form
          onSubmit={savePassword}
          className="flex flex-wrap items-center gap-2"
          style={{ margin: '8px 0 0 34px' }}
        >
          <div
            style={{
              width: '100%',
              font: '400 var(--fs-xs)/1.5 var(--mono)',
              color: 'var(--muted)'
            }}
          >
            {t(s.available ? 'appLockPasswordWhy' : 'appLockPasswordWhyNoTouch')}
          </div>
          <input
            type="password"
            autoComplete="new-password"
            aria-label={t('appLockPasswordNew')}
            placeholder={t('appLockPasswordNew')}
            value={first}
            onChange={(e) => setFirst(e.target.value)}
            style={fieldStyle}
            autoFocus
          />
          <input
            type="password"
            autoComplete="new-password"
            aria-label={t('appLockPasswordRepeat')}
            placeholder={t('appLockPasswordRepeat')}
            value={second}
            onChange={(e) => setSecond(e.target.value)}
            style={fieldStyle}
          />
          <button
            type="submit"
            className="btn-bare"
            style={{
              font: '500 var(--fs-xs) var(--mono)',
              color: 'var(--ink)',
              textDecoration: 'underline'
            }}
          >
            {t(on ? 'appLockPasswordSave' : 'appLockTurnOn')}
          </button>
          <button
            type="button"
            className="btn-bare"
            onClick={() => {
              setSetting(false)
              setError(null)
            }}
            style={{ font: '500 var(--fs-xs) var(--mono)', color: 'var(--muted)' }}
          >
            {t('cancel')}
          </button>
        </form>
      )}
      {on && (
        <div className="flex flex-wrap items-center gap-2" style={{ margin: '6px 0 0 34px' }}>
          <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--muted)' }}>
            {t('appLockAfter')}
          </span>
          {APP_LOCK_MINUTES.map((m) => (
            <button
              key={m}
              type="button"
              className="btn-bare"
              aria-pressed={s.minutes === m}
              onClick={() => configure({ minutes: m })}
              style={{
                font: '500 var(--fs-xs) var(--mono)',
                color: s.minutes === m ? 'var(--ink)' : 'var(--muted)',
                textDecoration: s.minutes === m ? 'underline' : 'none'
              }}
            >
              {m === 0 ? t('appLockOnlyAway') : t('appLockMinutes', { n: m })}
            </button>
          ))}
          {!setting && (
            <button
              type="button"
              className="btn-bare"
              onClick={() => setSetting(true)}
              style={{ font: '500 var(--fs-xs) var(--mono)', color: 'var(--muted)', marginLeft: 8 }}
            >
              {t(s.hasPassword ? 'appLockPasswordChange' : 'appLockPasswordSet')}
            </button>
          )}
        </div>
      )}
      {error && (
        <div
          role="alert"
          style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--ac)', marginTop: 4 }}
        >
          {error}
        </div>
      )}
    </div>
  )
}

/**
 * Spam & phishing: warnings always run (local rules, possibly decision model);
 * mail is moved automatically only after explicitly switching it on.
 */
function SecuritySettings(): React.JSX.Element {
  const t = useT()
  const [autoJunk, setAutoJunk] = useState(false)
  useEffect(() => {
    void invoke('settings:get', { key: 'security.autoJunk' }).then((r) =>
      setAutoJunk(r.value === '1')
    )
  }, [])
  const toggle = (): void => {
    const next = !autoJunk
    setAutoJunk(next)
    void invoke('settings:set', { key: 'security.autoJunk', value: next ? '1' : '0' })
  }
  return (
    <div style={{ marginTop: 16 }}>
      <div className="mlabel" style={{ color: 'var(--muted)' }}>
        {t('securityHead')}
      </div>
      <PrivacyToggle
        on={autoJunk}
        onToggle={toggle}
        label={t('securityAutoJunkToggle')}
        note={t('securityAutoJunkNote')}
      />
      <AppLockSettings />
    </div>
  )
}

/** Settings › Privacy & security: remote images, link tracking, spam and phishing, app lock. */
export function PrivacySheet(): React.JSX.Element {
  const t = useT()
  return (
    <SheetShell title={t('setPrivacy')} sub={t('privacySheetSub')}>
      <RemoteImagesPrivacy />
      <SecuritySettings />
      <UpdatesSection />
    </SheetShell>
  )
}
