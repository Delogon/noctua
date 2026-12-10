import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { AccountSummary } from '@shared/types'
import { invoke } from '@renderer/lib/ipc'
import { useAccounts } from '@renderer/queries/accounts'
import { usePaper } from '@renderer/stores/paper'
import { useT } from '@renderer/lib/i18n'
import { AccountCard } from './AccountCard'
import { SheetShell } from './SheetShell'

export function AccountsSheet(): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const accounts = useAccounts()
  const { toastNow } = usePaper()
  const [addForm, setAddForm] = useState<'gmail' | 'microsoft' | 'imap' | null>(null)
  const [accountName, setAccountName] = useState('')
  const [addr, setAddr] = useState('')
  const [host, setHost] = useState('')
  const [imapPort, setImapPort] = useState('993')
  const [smtpHost, setSmtpHost] = useState('')
  const [smtpPort, setSmtpPort] = useState('587')
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [oauthWaiting, setOauthWaiting] = useState<'microsoft' | 'gmail' | null>(null)
  // A login aborted via CANCEL discards its invoke — this marker
  // distinguishes the silent abort from real errors (Design 3b).
  const oauthCanceled = useRef(false)
  // '' = default (90 days list / 183 days search), '0' = everything, else days
  const [syncDays, setSyncDays] = useState('')
  const parsedSyncDays = (): number | undefined => (syncDays === '' ? undefined : Number(syncDays))

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['accounts'] })
  }

  // Gmail and Microsoft sign in in the system browser — no password in the app
  const addOauth = (provider: 'microsoft' | 'gmail'): void => {
    if (!accountName.trim()) {
      toastNow(t('toastAccountNameRequired'))
      return
    }
    oauthCanceled.current = false
    setOauthWaiting(provider)
    const channel = provider === 'microsoft' ? 'accounts:addMicrosoft' : 'accounts:addGoogle'
    void invoke(channel, { accountName: accountName.trim(), syncDays: parsedSyncDays() })
      .then(({ email }) => {
        toastNow(t('toastConnected', { addr: email }))
        setAddForm(null)
        setAccountName('')
        refresh()
      })
      .catch((err) => {
        // Aborted by the user: the vanished waiting row is feedback enough
        if (oauthCanceled.current) return
        toastNow(err instanceof Error ? err.message : String(err))
      })
      .finally(() => setOauthWaiting(null))
  }

  /** CANCEL really ends the OAuth round trip — loopback server included. */
  const cancelOauth = (): void => {
    if (!oauthWaiting) return
    oauthCanceled.current = true
    void invoke('accounts:cancelOAuth', { provider: oauthWaiting }).catch(() => {})
  }

  const connectImapish = (provider: 'gmail' | 'imap'): void => {
    if (!accountName.trim()) {
      toastNow(t('toastAccountNameRequired'))
      return
    }
    if (!addr.includes('@') || !pass || (provider === 'imap' && !host)) {
      toastNow(t('toastImapFields'))
      return
    }
    setBusy(true)
    void invoke('accounts:add', {
      email: addr.trim(),
      accountName: accountName.trim(),
      password: pass,
      provider,
      syncDays: parsedSyncDays(),
      ...(provider === 'imap'
        ? {
            imapHost: host.trim(),
            imapPort: Number(imapPort) || 993,
            // Empty = derived from the IMAP host as before (imap. → smtp.)
            smtpHost: smtpHost.trim() || host.trim().replace(/^imap\./, 'smtp.'),
            smtpPort: Number(smtpPort) || 587
          }
        : {})
    })
      .then(() => {
        toastNow(t('toastConnected', { addr: addr.trim() }))
        setAddForm(null)
        setAccountName('')
        setAddr('')
        setHost('')
        setImapPort('993')
        setSmtpHost('')
        setSmtpPort('587')
        setPass('')
        refresh()
      })
      .catch((err) => toastNow(err instanceof Error ? err.message : String(err)))
      .finally(() => setBusy(false))
  }

  const remove = (a: AccountSummary): void => {
    void invoke('accounts:remove', { accountId: a.id }).then(() => {
      toastNow(t('toastDisconnected', { addr: a.email }))
      refresh()
    })
  }

  return (
    <SheetShell title={t('connectedAddresses')} sub={t('accountsSub')}>
      <div className="flex flex-col gap-2" style={{ marginTop: 16 }}>
        {(accounts.data ?? []).map((a) => (
          <AccountCard key={a.id} account={a} onRemove={() => remove(a)} />
        ))}
      </div>
      <div className="double-rule" style={{ marginTop: 20 }} />
      <div className="mlabel" style={{ color: 'var(--ac)', marginTop: 16 }}>
        {t('addAddress')}
      </div>
      <div className="flex gap-2" style={{ marginTop: 10 }}>
        <button
          type="button"
          onClick={() => setAddForm(addForm === 'gmail' ? null : 'gmail')}
          disabled={oauthWaiting !== null}
          className="btn-bare"
          aria-expanded={addForm === 'gmail'}
          style={{
            font: '500 var(--fs-xs) var(--mono)',
            color: 'var(--paper)',
            background: 'var(--ink)',
            padding: '6px 12px',
            opacity: oauthWaiting ? 0.55 : 1
          }}
        >
          G GOOGLE
        </button>
        <button
          type="button"
          onClick={() => setAddForm(addForm === 'microsoft' ? null : 'microsoft')}
          disabled={oauthWaiting !== null}
          className="btn-bare"
          aria-expanded={addForm === 'microsoft'}
          style={{
            font: '500 var(--fs-xs) var(--mono)',
            color: 'var(--paper)',
            background: 'var(--ink)',
            padding: '6px 12px',
            opacity: oauthWaiting ? 0.55 : 1
          }}
        >
          M MICROSOFT
        </button>
        <button
          type="button"
          onClick={() => setAddForm(addForm === 'imap' ? null : 'imap')}
          disabled={oauthWaiting !== null}
          className="btn-bare"
          aria-expanded={addForm === 'imap'}
          style={{
            font: '500 var(--fs-xs) var(--mono)',
            color: 'var(--ink)',
            border: '1px solid var(--ink)',
            padding: '5px 12px',
            opacity: oauthWaiting ? 0.55 : 1
          }}
        >
          @ IMAP
        </button>
      </div>
      {oauthWaiting && (
        // Waiting for the browser login (Design 3b) — instead of a bare „···"
        <div className="tint-card" style={{ padding: '11px 13px', marginTop: 12 }}>
          <div className="flex items-center gap-3">
            <span
              className="flex flex-none items-center justify-center"
              style={{
                width: 15,
                height: 15,
                boxSizing: 'border-box',
                font: '600 var(--fs-xs) var(--mono)',
                border: '1px solid var(--ink)',
                background: 'var(--sheet)'
              }}
            >
              {oauthWaiting === 'gmail' ? 'G' : 'M'}
            </span>
            <div className="min-w-0 flex-1">
              <div style={{ font: '500 var(--fs-md) var(--serif)' }}>
                {accountName.trim() || (oauthWaiting === 'gmail' ? 'Google Mail' : 'Microsoft')}
              </div>
              <div style={{ font: '400 var(--fs-xs) var(--mono)', marginTop: 3 }}>
                <span style={{ color: 'var(--ac)' }}>{t('waitingForBrowser')}</span>{' '}
                <span style={{ color: 'var(--muted)' }}>{t('waitingForBrowserHint')}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={cancelOauth}
              className="ghost-btn flex-none"
              style={{ padding: '4px 10px' }}
            >
              {t('cancelCaps')}
            </button>
          </div>
        </div>
      )}
      {addForm && !oauthWaiting && (
        <div className="ink-card flex flex-col gap-2" style={{ padding: 14, marginTop: 12 }}>
          <input
            value={accountName}
            onChange={(e) => setAccountName(e.target.value)}
            placeholder={t('accountNamePh')}
            className="paper-input"
            maxLength={40}
            autoFocus
          />
          <select
            value={syncDays}
            onChange={(e) => setSyncDays(e.target.value)}
            className="paper-input"
            aria-label={t('syncRangeLabel')}
          >
            <option value="">{t('syncRangeStd')}</option>
            <option value="30">{t('syncRange30')}</option>
            <option value="90">{t('syncRange90')}</option>
            <option value="365">{t('syncRange365')}</option>
            <option value="0">{t('syncRangeAll')}</option>
          </select>
          {addForm === 'imap' && (
            <>
              <input
                value={addr}
                onChange={(e) => setAddr(e.target.value)}
                placeholder={t('imapAddrPh')}
                className="paper-input"
              />
              <div className="flex gap-2">
                <input
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder={t('imapHostPh')}
                  className="paper-input flex-1"
                />
                <input
                  value={imapPort}
                  onChange={(e) => setImapPort(e.target.value)}
                  placeholder="993"
                  inputMode="numeric"
                  className="paper-input"
                  style={{ width: 70 }}
                />
              </div>
              <div className="flex gap-2">
                <input
                  value={smtpHost}
                  onChange={(e) => setSmtpHost(e.target.value)}
                  placeholder={t('smtpHostOptionalPh')}
                  className="paper-input flex-1"
                />
                <input
                  value={smtpPort}
                  onChange={(e) => setSmtpPort(e.target.value)}
                  placeholder="587"
                  inputMode="numeric"
                  className="paper-input"
                  style={{ width: 70 }}
                />
              </div>
              <div className="flex gap-2">
                <input
                  value={pass}
                  onChange={(e) => setPass(e.target.value)}
                  type="password"
                  placeholder={t('imapPassPh')}
                  className="paper-input flex-1"
                />
              </div>
            </>
          )}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => (addForm === 'imap' ? connectImapish('imap') : addOauth(addForm))}
              disabled={busy}
              className="btn-bare"
              style={{
                font: '500 var(--fs-xs) var(--mono)',
                color: 'var(--paper)',
                background: 'var(--ink)',
                padding: '5px 12px'
              }}
            >
              {busy ? '···' : t('connect')}
            </button>
            <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
              {addForm === 'microsoft'
                ? t('microsoftBrowserNote')
                : addForm === 'gmail'
                  ? t('googleBrowserNote')
                  : t('imapNote')}
            </span>
          </div>
        </div>
      )}
      <div
        style={{
          font: '400 var(--fs-xs)/1.6 var(--serif)',
          fontStyle: 'italic',
          color: 'var(--faint)',
          marginTop: 14
        }}
      >
        {t('accountsFootnote')}
      </div>
    </SheetShell>
  )
}
