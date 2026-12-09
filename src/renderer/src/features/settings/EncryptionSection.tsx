import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { invoke } from '@renderer/lib/ipc'
import { useT } from '@renderer/lib/i18n'
import { ArmoredKeyInput } from '@renderer/components/ArmoredKeyInput'
import { useOrgInfo } from '@renderer/queries/intel'
import { useAccounts } from '@renderer/queries/accounts'
import { cleanIpcError } from '@renderer/features/paper/account-states'
import { shortFingerprint } from '@renderer/features/paper/encryption-status'
import type { InvokeOutput } from '@shared/ipc-contract'
import type { StringKey } from '@renderer/i18n/strings'

/**
 * Settings → Encryption (OpenPGP). Per account: create or import a key,
 * save a backup (with a recovery code), export the public key. Below: keys
 * of contacts (learned from Autocrypt or imported) and who may read
 * encrypted mail with AI. Private keys never reach the renderer except when
 * the user pastes one to import it.
 */

type OwnKey = InvokeOutput<'pgp:keys'>['own'][number]
type PeerSource = InvokeOutput<'pgp:keys'>['peers'][number]['source']

const SOURCE_LABEL: Record<PeerSource, StringKey> = {
  autocrypt: 'pgpSourceAutocrypt',
  manual: 'pgpSourceManual',
  wkd: 'pgpSourceWkd',
  keyserver: 'pgpSourceKeyserver',
  carddav: 'pgpSourceManual'
}

const linkStyle: React.CSSProperties = {
  font: '500 var(--fs-xs) var(--mono)',
  color: 'var(--ink)',
  textDecoration: 'underline'
}
const noteStyle: React.CSSProperties = {
  font: '400 var(--fs-xs) var(--mono)',
  color: 'var(--faint)'
}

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
      <SmimeCertificates run={run} />
      <SendingSettings />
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
      <div style={{ font: '500 var(--fs-xs) var(--mono)', color: 'var(--ink)' }}>{email}</div>
      {key ? (
        <>
          <div style={noteStyle}>
            {t('pgpKeyLine', { fpr: shortFingerprint(key.fingerprint) })}
            {' · '}
            {key.backedUpAt ? t('pgpBackedUp') : t('pgpNoBackup')}
            {key.expiresAt !== null && key.expiresAt > now && (
              <> · {t('pgpExpiresOn', { date: new Date(key.expiresAt).toLocaleDateString() })}</>
            )}
            {key.postQuantum && <> · {t('pgpPqBadge')}</>}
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
              <div style={{ font: '600 var(--fs-xs) var(--mono)', color: 'var(--ink)' }}>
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
            {!key.postQuantum && (
              <button
                type="button"
                className="btn-bare"
                style={linkStyle}
                title={key.origin === 'generated' ? undefined : t('pgpPqAddNote')}
                onClick={() =>
                  run(() => invoke('pgp:addPostQuantum', { fingerprint: key.fingerprint }))
                }
              >
                {t('pgpPqAdd')}
              </button>
            )}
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
                style={{ font: '600 var(--fs-md) var(--mono)', color: 'var(--ink)', marginTop: 4 }}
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
        <ArmoredKeyInput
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
              {p.address} · {shortFingerprint(p.fingerprint)} · {t(SOURCE_LABEL[p.source])}
            </li>
          ))}
        </ul>
      )}
      {importing && (
        <ArmoredKeyInput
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
/** S/MIME: own certificates from a CA, imported as .p12/.pfx (password once). */
function SmimeCertificates({
  run
}: {
  run: (action: () => Promise<unknown>) => void
}): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const certs = useQuery({
    queryKey: ['smime-certs'],
    queryFn: () => invoke('smime:certs', undefined)
  })
  const [importing, setImporting] = useState(false)
  const [file, setFile] = useState<{ name: string; data: string } | null>(null)
  const [password, setPassword] = useState('')
  const reload = (): void => void queryClient.invalidateQueries({ queryKey: ['smime-certs'] })
  const list = certs.data?.certs ?? []
  return (
    <div style={{ marginTop: 14 }}>
      <div className="flex items-center gap-3">
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--ink)' }}>
          {t('smimeCertsHead')}
        </span>
        <button
          type="button"
          className="btn-bare"
          style={linkStyle}
          onClick={() => setImporting((v) => !v)}
        >
          {t('smimeImport')}
        </button>
      </div>
      {list.length === 0 && <div style={{ ...noteStyle, marginTop: 3 }}>{t('smimeNone')}</div>}
      <ul style={{ margin: '4px 0 0', paddingLeft: 0, listStyle: 'none' }}>
        {list.map((c) => (
          <li key={c.fingerprint} className="flex flex-wrap items-center gap-2" style={noteStyle}>
            <span style={{ color: 'var(--ink)' }}>{c.addresses.join(', ') || c.subject}</span>
            <span>
              · {t('smimeIssuer', { issuer: c.issuer.match(/CN=([^,]+)/)?.[1] ?? c.issuer })} ·{' '}
              {t('smimeValidUntil', { date: new Date(c.notAfter).toLocaleDateString() })}
            </span>
            <button
              type="button"
              className="btn-bare"
              style={{ ...linkStyle, fontSize: 'var(--fs-xs)' }}
              onClick={() =>
                run(async () => {
                  await invoke('smime:delete', { fingerprint: c.fingerprint })
                  reload()
                })
              }
            >
              {t('smimeRemove')}
            </button>
          </li>
        ))}
      </ul>
      {importing && (
        <div style={{ marginTop: 6, display: 'grid', gap: 4, maxWidth: 520 }}>
          <input
            type="file"
            accept=".p12,.pfx,application/x-pkcs12"
            aria-label={t('smimeFileLabel')}
            onChange={(e) => {
              const picked = e.target.files?.[0]
              if (!picked || picked.size > 1_000_000) return
              void picked.arrayBuffer().then((buf) => {
                let binary = ''
                for (const byte of new Uint8Array(buf)) binary += String.fromCharCode(byte)
                setFile({ name: picked.name, data: btoa(binary) })
              })
            }}
            style={noteStyle}
          />
          <input
            type="password"
            autoComplete="off"
            placeholder={t('smimePasswordPlaceholder')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            style={{
              font: '400 var(--fs-xs) var(--mono)',
              padding: 4,
              border: '1px solid var(--hairline)'
            }}
          />
          <button
            type="button"
            className="btn-bare"
            style={{ ...linkStyle, justifySelf: 'start' }}
            disabled={!file}
            onClick={() =>
              run(async () => {
                await invoke('smime:importP12', { data: file!.data, password })
                setImporting(false)
                setFile(null)
                setPassword('')
                reload()
              })
            }
          >
            {t('pgpImportSubmit')}
          </button>
          <div style={noteStyle}>{t('smimeImportNote')}</div>
        </div>
      )}
    </div>
  )
}

type ChoiceKey =
  | 'pgp.aiPolicy'
  | 'pgp.encryptDefault'
  | 'pgp.autocrypt'
  | 'pgp.keyLookup'
  | 'pgp.postQuantum'
  | 'smime.sign'

/** One setting as a row of radio links; the first option is the default. */
function ChoiceRow({
  settingKey,
  options,
  head,
  note
}: {
  settingKey: ChoiceKey
  options: ReadonlyArray<{ value: string; label: StringKey }>
  head: StringKey
  note: StringKey
}): React.JSX.Element {
  const t = useT()
  const managed = useOrgInfo().data?.managedSettings.includes(settingKey) ?? false
  const [value, setValue] = useState(options[0].value)
  useEffect(() => {
    void invoke('settings:get', { key: settingKey }).then((r) => {
      if (r.value && options.some((o) => o.value === r.value)) setValue(r.value)
    })
  }, [settingKey, options])
  const choose = (next: string): void => {
    if (managed) return
    setValue(next)
    void invoke('settings:set', { key: settingKey, value: next })
  }
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--ink)' }}>{t(head)}</div>
      <div className="flex flex-wrap items-center gap-3" role="radiogroup" style={{ marginTop: 4 }}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            aria-disabled={managed || undefined}
            disabled={managed && value !== o.value}
            className="btn-bare"
            style={{
              ...linkStyle,
              textDecoration: value === o.value ? 'none' : 'underline',
              fontWeight: value === o.value ? 700 : 500
            }}
            onClick={() => choose(o.value)}
          >
            {t(o.label)}
          </button>
        ))}
      </div>
      <div style={{ ...noteStyle, marginTop: 3 }}>
        {managed ? `${t('pgpManaged')} · ` : ''}
        {t(note)}
      </div>
    </div>
  )
}

const ENCRYPT_OPTIONS = [
  { value: '1', label: 'pgpEncryptAuto' },
  { value: '0', label: 'pgpEncryptAsk' }
] as const
const AUTOCRYPT_OPTIONS = [
  { value: '1', label: 'pgpOn' },
  { value: '0', label: 'pgpOff' }
] as const
const LOOKUP_OPTIONS = [
  { value: 'wkd+keyserver', label: 'pgpLookupAll' },
  { value: 'wkd', label: 'pgpLookupWkd' },
  { value: 'off', label: 'pgpLookupOff' }
] as const
const AI_OPTIONS = [
  { value: 'local', label: 'pgpAiLocal' },
  { value: 'off', label: 'pgpAiOff' },
  { value: 'all', label: 'pgpAiAll' }
] as const

function SendingSettings(): React.JSX.Element {
  return (
    <>
      <ChoiceRow
        settingKey="pgp.encryptDefault"
        options={ENCRYPT_OPTIONS}
        head="pgpEncryptHead"
        note="pgpEncryptNote"
      />
      <ChoiceRow
        settingKey="pgp.autocrypt"
        options={AUTOCRYPT_OPTIONS}
        head="pgpAutocryptHead"
        note="pgpAutocryptNote"
      />
      <ChoiceRow
        settingKey="pgp.postQuantum"
        options={AUTOCRYPT_OPTIONS}
        head="pgpPqHead"
        note="pgpPqNote"
      />
      <ChoiceRow
        settingKey="pgp.keyLookup"
        options={LOOKUP_OPTIONS}
        head="pgpLookupHead"
        note="pgpLookupNote"
      />
      <ChoiceRow
        settingKey="smime.sign"
        options={AUTOCRYPT_OPTIONS}
        head="smimeSignHead"
        note="smimeSignNote"
      />
      <ChoiceRow settingKey="pgp.aiPolicy" options={AI_OPTIONS} head="pgpAiHead" note="pgpAiNote" />
    </>
  )
}
