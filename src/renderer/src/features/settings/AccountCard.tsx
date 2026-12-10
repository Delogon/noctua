import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { contrastOn, PASTEL_COLORS, type AccountSummary } from '@shared/types'
import { invoke } from '@renderer/lib/ipc'
import { usePaper } from '@renderer/stores/paper'
import { rowTime, useI18n, useT } from '@renderer/lib/i18n'
import {
  confirmAfter,
  DISCONNECT_CONFIRM_WINDOW_MS,
  syncErrorLine,
  type ConfirmEvent
} from '@renderer/features/paper/account-states'

function glyphStyle(color: string): React.CSSProperties {
  return {
    width: 15,
    height: 15,
    flex: 'none',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxSizing: 'border-box',
    font: '600 var(--fs-xs) var(--mono)',
    background: color,
    color: contrastOn(color),
    border: '1px solid color-mix(in oklab, ' + color + ' 60%, var(--ink))'
  }
}

const PROVIDER_GLYPH: Record<string, string> = {
  gmail: 'G',
  microsoft: 'M',
  imap: '@',
  proton: 'P'
}

/**
 * Renew credentials: for password/Bridge accounts an inline field (the
 * server login is verified before saving), for Google/Microsoft the browser
 * login again. Highlighted in the error state, otherwise subtle.
 */
function CredentialsRow({
  account,
  failed
}: {
  account: AccountSummary
  failed: boolean
}): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const { toastNow } = usePaper()
  const oauth = account.credentialType === 'oauth-google' || account.credentialType === 'oauth-ms'
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const done = (toast: string): void => {
    setBusy(false)
    setOpen(false)
    setPassword('')
    toastNow(toast)
    void queryClient.invalidateQueries({ queryKey: ['accounts'] })
  }
  const fail = (err: unknown): void => {
    setBusy(false)
    setError(err instanceof Error ? err.message : String(err))
  }

  const savePassword = (): void => {
    if (!password || busy) return
    setBusy(true)
    setError(null)
    invoke('accounts:updatePassword', { accountId: account.id, password })
      .then(() => done(t('toastCredUpdated')))
      .catch(fail)
  }
  const signInAgain = (): void => {
    if (busy) return
    setBusy(true)
    setError(null)
    invoke('accounts:reauthorize', { accountId: account.id })
      .then(() => done(t('toastReauthorized')))
      .catch(fail)
  }

  const buttonStyle: React.CSSProperties = {
    font: '500 var(--fs-xs) var(--mono)',
    letterSpacing: 0,
    border: failed ? '1px solid var(--ink)' : '1px solid var(--rule, var(--faint))',
    color: failed ? 'var(--ink)' : 'var(--muted)',
    padding: '4px 10px'
  }

  return (
    <div style={{ marginTop: 8 }}>
      {oauth ? (
        <div className="flex items-baseline gap-2">
          <button
            type="button"
            className="btn-bare"
            style={buttonStyle}
            disabled={busy}
            onClick={signInAgain}
          >
            {busy ? t('waitingForBrowser') : t('credSignInAgain')}
          </button>
          {busy && (
            <button
              type="button"
              className="ghost-btn"
              onClick={() => {
                void invoke('accounts:cancelOAuth', {
                  provider: account.credentialType === 'oauth-ms' ? 'microsoft' : 'gmail'
                }).catch(() => {})
              }}
            >
              {t('credCancel')}
            </button>
          )}
        </div>
      ) : open ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            savePassword()
          }}
        >
          <input
            type="password"
            autoFocus
            autoComplete="off"
            maxLength={1000}
            value={password}
            placeholder={t('credNewPassword')}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setOpen(false)
                setPassword('')
                setError(null)
              }
            }}
            className="paper-input"
            style={{ flex: 1, padding: '3px 8px', font: '500 var(--fs-xs) var(--mono)' }}
          />
          <button
            type="submit"
            className="btn-bare"
            style={buttonStyle}
            disabled={busy || !password}
          >
            {busy ? t('credChecking') : t('credSave')}
          </button>
        </form>
      ) : (
        <button
          type="button"
          className="btn-bare"
          style={buttonStyle}
          onClick={() => setOpen(true)}
        >
          {t('credReenter')}
        </button>
      )}
      {error && (
        <div
          style={{
            font: '400 var(--fs-sm) var(--serif)',
            fontStyle: 'italic',
            color: 'var(--ac)',
            marginTop: 4
          }}
        >
          {error}
        </div>
      )}
    </div>
  )
}

/**
 * Right side of an account card: status/RETRY plus disconnect with
 * second-click confirmation — the first click arms YES, DISCONNECT / KEEP;
 * Esc, blur or 5 s without a decision disarm it again (Design 3b).
 */
function AccountRowActions({
  account,
  failed,
  onRemove
}: {
  account: AccountSummary
  failed: boolean
  onRemove: () => void
}): React.JSX.Element {
  const t = useT()
  const [armed, setArmed] = useState(false)
  const yesRef = useRef<HTMLButtonElement | null>(null)
  const disarm = (event: ConfirmEvent): void => setArmed(confirmAfter(event))

  // 5 s window: without a decision the confirmation falls back on its own
  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => setArmed(confirmAfter('timeout')), DISCONNECT_CONFIRM_WINDOW_MS)
    return () => clearTimeout(timer)
  }, [armed])

  // Focus on YES — so Esc and blur apply naturally
  useEffect(() => {
    if (armed) yesRef.current?.focus()
  }, [armed])

  const retry = (): void => {
    // RETRY wakes exactly this account — refreshNow also cancels the backoff
    void invoke('sync:trigger', { accountId: account.id }).catch(() => {})
  }

  if (armed) {
    return (
      <div
        className="flex flex-none items-center gap-3"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            disarm('esc')
          }
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) disarm('blur')
        }}
      >
        <span
          style={{
            font: '400 var(--fs-sm) var(--serif)',
            fontStyle: 'italic',
            color: 'var(--secondary)'
          }}
        >
          {t('disconnectHint')}
        </span>
        <button
          ref={yesRef}
          type="button"
          onClick={() => {
            disarm('confirm')
            onRemove()
          }}
          className="btn-bare"
          style={{
            font: '500 var(--fs-xs) var(--mono)',
            letterSpacing: 0,
            border: '1px solid var(--ac)',
            color: 'var(--ac)',
            padding: '5px 10px'
          }}
        >
          {t('disconnectYes')}
        </button>
        <button
          type="button"
          onClick={() => disarm('keep')}
          className="btn-bare"
          style={{
            font: '500 var(--fs-xs) var(--mono)',
            letterSpacing: 0,
            color: 'var(--paper)',
            background: 'var(--ink)',
            padding: '6px 12px'
          }}
        >
          {t('disconnectKeep')}
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-none items-center gap-3">
      {failed ? (
        <>
          <span style={{ font: '500 var(--fs-xs) var(--mono)', color: 'var(--ac)' }}>
            {t(account.syncState === 'needs-reauth' ? 'syncNeedsReauth' : 'syncFailed')}
          </span>
          <button
            type="button"
            onClick={retry}
            className="btn-bare"
            style={{
              font: '500 var(--fs-xs) var(--mono)',
              letterSpacing: 0,
              border: '1px solid var(--ink)',
              color: 'var(--ink)',
              padding: '4px 10px'
            }}
          >
            {t('obRetry')}
          </button>
        </>
      ) : (
        <span
          style={{
            font: '500 var(--fs-xs) var(--mono)',
            color:
              account.syncState === 'syncing' || account.syncState === 'connecting'
                ? 'var(--ac)'
                : 'var(--ink)'
          }}
        >
          {account.syncState === 'syncing' || account.syncState === 'connecting'
            ? t('indexing')
            : t('synced')}
        </span>
      )}
      <button
        type="button"
        onClick={() => setArmed(confirmAfter('arm'))}
        className="ghost-btn"
        style={{ color: 'var(--faint)' }}
      >
        {t('disconnect')}
      </button>
    </div>
  )
}

/** Change the sync range of an existing account — the syncer restarts afterwards. */
function SyncRangeRow({ account }: { account: AccountSummary }): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const { toastNow } = usePaper()
  const value = account.syncDays === null ? '' : String(account.syncDays)
  const known = ['', '30', '90', '365', '0'].includes(value)

  const change = (raw: string): void => {
    const syncDays = raw === '' ? null : Number(raw)
    void invoke('accounts:update', { accountId: account.id, syncDays })
      .then(() => {
        toastNow(t('toastSyncRange'))
        void queryClient.invalidateQueries({ queryKey: ['accounts'] })
      })
      .catch((err) => toastNow(err instanceof Error ? err.message : String(err)))
  }

  return (
    <label className="flex items-baseline gap-2" style={{ marginTop: 8 }}>
      <span className="mlabel flex-none" style={{ color: 'var(--muted)' }}>
        {t('syncRangeLabel')}
      </span>
      <select
        value={value}
        onChange={(e) => change(e.target.value)}
        className="paper-input"
        style={{ width: 'auto', padding: '3px 8px', font: '500 var(--fs-xs) var(--mono)' }}
      >
        {!known && <option value={value}>{t('syncRangeDays', { n: value })}</option>}
        <option value="">{t('syncRangeStd')}</option>
        <option value="30">{t('syncRange30')}</option>
        <option value="90">{t('syncRange90')}</option>
        <option value="365">{t('syncRange365')}</option>
        <option value="0">{t('syncRangeAll')}</option>
      </select>
    </label>
  )
}

function AccountNameEditor({ account }: { account: AccountSummary }): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const { toastNow } = usePaper()
  const initialName = account.accountName ?? ''
  const [value, setValue] = useState(initialName)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const latestValue = useRef(initialName)
  const savedValue = useRef(initialName)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveQueue = useRef<Promise<void>>(Promise.resolve())
  const mounted = useRef(true)

  const persist = (rawName: string): void => {
    const accountName = rawName.trim()
    if (!accountName || accountName === savedValue.current) return
    if (mounted.current) setSaveState('saving')
    saveQueue.current = saveQueue.current.then(async () => {
      try {
        const result = await invoke('accounts:update', { accountId: account.id, accountName })
        const confirmedName = result.accountName ?? accountName
        savedValue.current = confirmedName
        queryClient.setQueryData<{ accounts: AccountSummary[] }>(['accounts'], (current) =>
          current
            ? {
                accounts: current.accounts.map((item) =>
                  item.id === account.id ? { ...item, accountName: confirmedName } : item
                )
              }
            : current
        )
        if (mounted.current && latestValue.current.trim() === accountName) {
          setSaveState('saved')
        }
      } catch (error) {
        if (mounted.current) {
          setValue(savedValue.current)
          latestValue.current = savedValue.current
          setSaveState('idle')
          toastNow(error instanceof Error ? error.message : String(error))
        }
      }
    })
  }

  const scheduleSave = (nextValue: string): void => {
    latestValue.current = nextValue
    setValue(nextValue)
    setSaveState('saving')
    if (saveTimer.current) clearTimeout(saveTimer.current)
    if (!nextValue.trim()) return
    saveTimer.current = setTimeout(() => persist(latestValue.current), 220)
  }

  const flushSave = (): void => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    const accountName = latestValue.current.trim()
    if (!accountName) {
      setValue(savedValue.current)
      latestValue.current = savedValue.current
      setSaveState('idle')
      toastNow(t('toastAccountNameRequired'))
      return
    }
    persist(accountName)
  }

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (saveTimer.current) clearTimeout(saveTimer.current)
      const accountName = latestValue.current.trim()
      if (accountName && accountName !== savedValue.current) {
        void saveQueue.current.then(() =>
          invoke('accounts:update', { accountId: account.id, accountName }).then(() => undefined)
        )
      }
    }
  }, [account.id])

  return (
    <div className="flex min-w-0 items-baseline gap-2">
      <input
        value={value}
        onChange={(event) => scheduleSave(event.target.value)}
        onBlur={flushSave}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') {
            if (saveTimer.current) clearTimeout(saveTimer.current)
            setValue(savedValue.current)
            latestValue.current = savedValue.current
            setSaveState('idle')
            event.currentTarget.blur()
          }
          event.stopPropagation()
        }}
        aria-label={t('accountName')}
        title={t('accountNameEditHint')}
        maxLength={40}
        className="min-w-0 flex-1"
        style={{
          border: 'none',
          borderBottom: '1px solid var(--hairline-light)',
          outline: 'none',
          background: 'transparent',
          font: '500 var(--fs-md) var(--serif)',
          color: 'var(--ink)',
          padding: '0 0 2px'
        }}
      />
      {saveState !== 'idle' && (
        <span
          className="flex-none"
          style={{
            font: '400 var(--fs-xs) var(--mono)',
            color: saveState === 'saved' ? 'var(--ac)' : 'var(--faint)'
          }}
        >
          {saveState === 'saved' ? t('accountNameSaved') : t('accountNameSaving')}
        </span>
      )}
    </div>
  )
}

/** Pastel color choice per account — colors the badges in list and glyphs. */
function ColorRow({ account }: { account: AccountSummary }): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const pick = (color: string): void => {
    void invoke('accounts:update', { accountId: account.id, color }).then(() => {
      void queryClient.invalidateQueries({ queryKey: ['accounts'] })
    })
  }
  return (
    <div className="flex items-center gap-1.5" style={{ marginTop: 9, paddingLeft: 27 }}>
      <span
        style={{
          font: '500 var(--fs-xs) var(--mono)',
          letterSpacing: 0,
          color: 'var(--faint)',
          marginRight: 4
        }}
      >
        {t('accountColor')}
      </span>
      {PASTEL_COLORS.map((c) => {
        const active = account.color.toLowerCase() === c.toLowerCase()
        return (
          <span
            key={c}
            onClick={() => pick(c)}
            title={c}
            className="cursor-pointer"
            style={{
              width: 14,
              height: 14,
              background: c,
              boxSizing: 'border-box',
              border: active ? '2px solid var(--ink)' : '1px solid var(--hairline)'
            }}
          />
        )
      })}
    </div>
  )
}

/**
 * An account card in the accounts sheet. In the error state the SAVED error
 * text is shown inline under the address („IMAP: connection refused (993) —
 * seit 11:42") — an accent word alone is no diagnosis (Design 3b).
 */
export function AccountCard({
  account: a,
  onRemove
}: {
  account: AccountSummary
  onRemove: () => void
}): React.JSX.Element {
  const t = useT()
  const lang = useI18n((s) => s.lang)
  const failed = a.syncState === 'error' || a.syncState === 'needs-reauth'
  const errLine = failed
    ? (syncErrorLine(
        a.lastError,
        a.errorSince ? t('sinceTime', { time: rowTime(lang, a.errorSince) }) : null
      ) ?? t(a.syncState === 'needs-reauth' ? 'syncNeedsReauthHint' : 'errorState'))
    : null
  return (
    <div className="tint-card" style={{ padding: '11px 13px' }}>
      <div className="flex items-center gap-3">
        <span style={glyphStyle(a.color)}>{PROVIDER_GLYPH[a.provider] ?? '@'}</span>
        <div className="min-w-0 flex-1">
          <AccountNameEditor account={a} />
          <div
            className="truncate"
            style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--muted)', marginTop: 2 }}
          >
            {a.email}
          </div>
          <div
            style={{
              font: '400 var(--fs-xs) var(--serif)',
              fontStyle: 'italic',
              color: 'var(--secondary)',
              marginTop: 2
            }}
          >
            {a.provider} · {t('mailCount', { n: a.messageCount.toLocaleString('de-DE') })}
          </div>
          {errLine && (
            <div
              style={{
                font: '400 var(--fs-sm) var(--serif)',
                fontStyle: 'italic',
                color: 'var(--secondary)',
                marginTop: 3
              }}
            >
              {errLine}
            </div>
          )}
        </div>
        <AccountRowActions account={a} failed={failed} onRemove={onRemove} />
      </div>
      <ColorRow account={a} />
      <SyncRangeRow account={a} />
      <CredentialsRow account={a} failed={failed} />
    </div>
  )
}
