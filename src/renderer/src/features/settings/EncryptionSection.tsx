import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { invoke } from '@renderer/lib/ipc'
import { useT } from '@renderer/lib/i18n'
import { useAccounts } from '@renderer/queries/accounts'
import { cleanIpcError } from '@renderer/features/paper/account-states'
import { shortFingerprint } from '@renderer/features/paper/encryption-status'
import type { InvokeOutput } from '@shared/ipc-contract'

/**
 * Settings → Encryption (OpenPGP). Per account: create or import a key,
 * save a backup (with a recovery code), export the public key. Below: keys
 * of contacts (learned from Autocrypt or imported) and who may read
 * encrypted mail with AI. Private keys never reach the renderer except when
 * the user pastes one to import it.
 */

type OwnKey = InvokeOutput<'pgp:keys'>['own'][number]

const linkStyle: React.CSSProperties = {
  font: '500 10.5px var(--mono)',
  color: 'var(--ink)',
  textDecoration: 'underline'
}
const noteStyle: React.CSSProperties = { font: '400 9.5px var(--mono)', color: 'var(--faint)' }

export function EncryptionSection(): React.JSX.Element {
  const t = useT()
  const accounts = useAccounts()
  const keys = useQuery({ queryKey: ['pgp-keys'], queryFn: () => invoke('pgp:keys', undefined) })
  const [error, setError] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['pgp-keys'] })
    void queryClient.invalidateQueries({ queryKey: ['thread'] })
  }
  const run = (action: () => Promise<unknown>): void => {
    setError(null)
    action()
      .then(refresh)
      .catch((e: unknown) => setError(cleanIpcError(e instanceof Error ? e.message : String(e))))
  }

  return (
    <div style={{ marginTop: 16 }} data-settings-section="encryption">
      <div className="mlabel" style={{ color: 'var(--muted)' }}>
        {t('pgpHead')}
      </div>
      <div style={{ ...noteStyle, marginTop: 4 }}>{t('pgpIntro')}</div>
      {(accounts.data ?? []).map((account) => (
        <AccountKeyRow
          key={account.id}
          accountId={account.id}
          email={account.email}
          keys={(keys.data?.own ?? []).filter((k) => k.accountId === account.id)}
          run={run}
        />
      ))}
      <PeerKeys peers={keys.data?.peers ?? []} run={run} />
      <AiPolicyRow />
      {error && (
        <div role="alert" style={{ ...noteStyle, color: 'var(--ac)', marginTop: 8 }}>
          {error}
        </div>
      )}
    </div>
  )
}

function AccountKeyRow({
  accountId,
  email,
  keys,
  run
}: {
  accountId: number
  email: string
  keys: OwnKey[]
  run: (action: () => Promise<unknown>) => void
}): React.JSX.Element {
  const t = useT()
  const [importing, setImporting] = useState(false)
  const [recovery, setRecovery] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  // Expiry is judged once per mount; a key does not expire while the sheet is open
  const [now] = useState(() => Date.now())
  const key = keys[0]

  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ font: '500 11px var(--mono)', color: 'var(--ink)' }}>{email}</div>
      {key ? (
        <>
          <div style={noteStyle}>
            {t('pgpKeyLine', { fpr: shortFingerprint(key.fingerprint) })}
            {' · '}
            {key.backedUpAt ? t('pgpBackedUp') : t('pgpNoBackup')}
            {key.expiresAt !== null && key.expiresAt > now && (
              <> · {t('pgpExpiresOn', { date: new Date(key.expiresAt).toLocaleDateString() })}</>
            )}
          </div>
          {key.expiresAt !== null && key.expiresAt <= now && (
            <div
              role="alert"
              data-key-expired
              style={{
                marginTop: 6,
                padding: '6px 10px',
                borderLeft: '3px solid var(--ac)',
                background: 'var(--card-tint)'
              }}
            >
              <div style={{ font: '600 11px var(--mono)', color: 'var(--ink)' }}>
                {t('pgpExpired', { date: new Date(key.expiresAt).toLocaleDateString() })}
              </div>
              <div style={noteStyle}>{t('pgpExpiredNote')}</div>
              <button
                type="button"
                className="btn-bare"
                style={{ ...linkStyle, marginTop: 4 }}
                onClick={() => run(() => invoke('pgp:extend', { fingerprint: key.fingerprint }))}
              >
                {t('pgpExtend')}
              </button>
            </div>
          )}
          <div className="flex items-center gap-3" style={{ marginTop: 4 }}>
            <button
              type="button"
              className="btn-bare"
              style={linkStyle}
              onClick={() =>
                run(async () => {
                  const r = await invoke('pgp:exportBackup', { fingerprint: key.fingerprint })
                  if (r.recoveryCode) setRecovery(r.recoveryCode)
                })
              }
            >
              {t('pgpBackup')}
            </button>
            <button
              type="button"
              className="btn-bare"
              style={linkStyle}
              onClick={() =>
                run(() => invoke('pgp:exportPublic', { fingerprint: key.fingerprint }))
              }
            >
              {t('pgpExportPublic')}
            </button>
            {confirmDelete === key.fingerprint ? (
              <button
                type="button"
                className="btn-bare"
                style={{ ...linkStyle, color: 'var(--ac)' }}
                onClick={() =>
                  run(async () => {
                    await invoke('pgp:deleteOwn', { fingerprint: key.fingerprint })
                    setConfirmDelete(null)
                  })
                }
              >
                {t('pgpDeleteConfirm')}
              </button>
            ) : (
              <button
                type="button"
                className="btn-bare"
                style={linkStyle}
                onClick={() => setConfirmDelete(key.fingerprint)}
              >
                {t('pgpDelete')}
              </button>
            )}
          </div>
          {recovery && (
            <div
              role="status"
              style={{
                marginTop: 6,
                padding: '8px 10px',
                border: '1px solid var(--hairline)',
                background: 'var(--card-tint)'
              }}
            >
              <div style={noteStyle}>{t('pgpRecoveryNote')}</div>
              <div
                data-recovery-code
                style={{ font: '600 13px var(--mono)', color: 'var(--ink)', marginTop: 4 }}
              >
                {recovery}
              </div>
              <button
                type="button"
                className="btn-bare"
                style={{ ...linkStyle, marginTop: 4 }}
                onClick={() => setRecovery(null)}
              >
                {t('pgpRecoveryDone')}
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="flex items-center gap-3" style={{ marginTop: 4 }}>
          <button
            type="button"
            className="btn-bare"
            style={linkStyle}
            onClick={() => run(() => invoke('pgp:generate', { accountId }))}
          >
            {t('pgpGenerate')}
          </button>
          <button
            type="button"
            className="btn-bare"
            style={linkStyle}
            onClick={() => setImporting((v) => !v)}
          >
            {t('pgpImportOwn')}
          </button>
          <span style={noteStyle}>{t('pgpNoKey')}</span>
        </div>
      )}
      {importing && !key && (
        <ArmoredInput
          withPassphrase
          onSubmit={(armored, passphrase) =>
            run(async () => {
              await invoke('pgp:importOwn', {
                accountId,
                armored,
                passphrase: passphrase || undefined
              })
              setImporting(false)
            })
          }
        />
      )}
    </div>
  )
}

function PeerKeys({
  peers,
  run
}: {
  peers: InvokeOutput<'pgp:keys'>['peers']
  run: (action: () => Promise<unknown>) => void
}): React.JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [importing, setImporting] = useState(false)
  return (
    <div style={{ marginTop: 14 }}>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="btn-bare"
          style={linkStyle}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {t('pgpPeerKeys', { n: peers.length })}
        </button>
        <button
          type="button"
          className="btn-bare"
          style={linkStyle}
          onClick={() => setImporting((v) => !v)}
        >
          {t('pgpImportPeer')}
        </button>
      </div>
      {open && (
        <ul style={{ margin: '4px 0 0', paddingLeft: 0, listStyle: 'none' }}>
          {peers.map((p) => (
            <li key={`${p.address}:${p.fingerprint}`} style={noteStyle}>
              {p.address} · {shortFingerprint(p.fingerprint)} ·{' '}
              {t(p.source === 'autocrypt' ? 'pgpSourceAutocrypt' : 'pgpSourceManual')}
            </li>
          ))}
        </ul>
      )}
      {importing && (
        <ArmoredInput
          onSubmit={(armored) =>
            run(async () => {
              await invoke('pgp:importPeer', { armored })
              setImporting(false)
              setOpen(true)
            })
          }
        />
      )}
    </div>
  )
}

/** Paste a key or pick an .asc file; optional passphrase for private keys. */
function ArmoredInput({
  withPassphrase = false,
  onSubmit
}: {
  withPassphrase?: boolean
  onSubmit: (armored: string, passphrase: string) => void
}): React.JSX.Element {
  const t = useT()
  const [armored, setArmored] = useState('')
  const [passphrase, setPassphrase] = useState('')
  return (
    <div style={{ marginTop: 6, display: 'grid', gap: 4, maxWidth: 520 }}>
      <textarea
        aria-label={t('pgpPasteLabel')}
        placeholder={t('pgpPastePlaceholder')}
        value={armored}
        onChange={(e) => setArmored(e.target.value)}
        rows={4}
        spellCheck={false}
        style={{ font: '400 10px var(--mono)', padding: 6, border: '1px solid var(--hairline)' }}
      />
      <input
        type="file"
        accept=".asc,.gpg,.pgp,.key,text/plain"
        aria-label={t('pgpFileLabel')}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file && file.size < 1_000_000) void file.text().then(setArmored)
        }}
        style={noteStyle}
      />
      {withPassphrase && (
        <input
          type="password"
          autoComplete="off"
          placeholder={t('pgpPassphrasePlaceholder')}
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          style={{ font: '400 10px var(--mono)', padding: 4, border: '1px solid var(--hairline)' }}
        />
      )}
      <button
        type="button"
        className="btn-bare"
        style={{ ...linkStyle, justifySelf: 'start' }}
        disabled={!armored.trim()}
        onClick={() => onSubmit(armored, passphrase)}
      >
        {t('pgpImportSubmit')}
      </button>
    </div>
  )
}

const POLICIES = ['local', 'off', 'all'] as const
const POLICY_LABEL = {
  local: 'pgpAiLocal',
  off: 'pgpAiOff',
  all: 'pgpAiAll'
} as const

function AiPolicyRow(): React.JSX.Element {
  const t = useT()
  const [policy, setPolicy] = useState<(typeof POLICIES)[number]>('local')
  useEffect(() => {
    void invoke('settings:get', { key: 'pgp.aiPolicy' }).then((r) =>
      setPolicy(r.value === 'all' || r.value === 'off' ? r.value : 'local')
    )
  }, [])
  const choose = (next: (typeof POLICIES)[number]): void => {
    setPolicy(next)
    void invoke('settings:set', { key: 'pgp.aiPolicy', value: next })
  }
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ font: '400 10px var(--mono)', color: 'var(--ink)' }}>{t('pgpAiHead')}</div>
      <div className="flex items-center gap-3" role="radiogroup" style={{ marginTop: 4 }}>
        {POLICIES.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={policy === p}
            className="btn-bare"
            style={{
              ...linkStyle,
              textDecoration: policy === p ? 'none' : 'underline',
              fontWeight: policy === p ? 700 : 500
            }}
            onClick={() => choose(p)}
          >
            {t(POLICY_LABEL[p])}
          </button>
        ))}
      </div>
      <div style={{ ...noteStyle, marginTop: 3 }}>{t('pgpAiNote')}</div>
    </div>
  )
}
