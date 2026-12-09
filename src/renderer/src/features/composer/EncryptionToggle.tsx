import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { invoke } from '@renderer/lib/ipc'
import { useT } from '@renderer/lib/i18n'
import { ArmoredKeyInput } from '@renderer/components/ArmoredKeyInput'
import { cleanIpcError } from '@renderer/features/paper/account-states'
import { changedKeyRecipients, encryptionToggleState } from './encryption-toggle'

/**
 * Composer: a line that always says whether the email will go out end-to-end
 * encrypted, with the one action that fits: encrypt it, add a contact's key,
 * or send it unencrypted after all. No dialogs: adding a key opens a small
 * panel right below.
 */
export function EncryptionToggle({
  accountId,
  recipients,
  encrypt,
  onChange
}: {
  accountId: number | null
  recipients: string[]
  /** undefined = automatic */
  encrypt: boolean | undefined
  onChange: (next: boolean | undefined) => void
}): React.JSX.Element | null {
  const t = useT()
  const queryClient = useQueryClient()
  const sorted = [...new Set(recipients.map((r) => r.trim().toLowerCase()))].filter(Boolean).sort()
  // Typing an address should not fire a lookup per keystroke
  const [settled, setSettled] = useState(sorted)
  const key = sorted.join(',')
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key ? key.split(',') : []), 600)
    return () => clearTimeout(timer)
  }, [key])

  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importNote, setImportNote] = useState<string | null>(null)

  const plan = useQuery({
    queryKey: ['pgp-recipients', accountId, settled.join(','), encrypt ?? null],
    queryFn: () =>
      invoke('pgp:recipients', {
        accountId: accountId!,
        recipients: settled,
        ...(encrypt !== undefined ? { encrypt } : {}),
        lookup: true
      }),
    enabled: accountId !== null && settled.length > 0,
    staleTime: 60_000,
    // Keep showing the last answer while a toggle or new recipient is checked
    placeholderData: (previous) => previous
  })

  const state = encryptionToggleState(plan.data, encrypt)
  const changed = changedKeyRecipients(plan.data)
  const missing = state && (state.kind === 'plain' || state.kind === 'blocked') ? state.missing : []
  const canAddKey =
    !!state &&
    (state.kind === 'plain' || state.kind === 'blocked') &&
    !state.missingOwnKey &&
    missing.length > 0

  if (sorted.length === 0 || accountId === null) return null
  if (!state) {
    return (
      <div className="mail-composer__security" data-encryption="checking" role="status">
        <span className="mail-composer__security-status">{t('pgpComposeChecking')}</span>
      </div>
    )
  }

  const importKey = async (armored: string): Promise<void> => {
    setImporting(true)
    setImportNote(null)
    try {
      const { addresses } = await invoke('pgp:importPeer', { armored })
      const found = addresses.map((a) => a.toLowerCase())
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['pgp-recipients'] }),
        queryClient.invalidateQueries({ queryKey: ['pgp-keys'] })
      ])
      if (!missing.some((m) => found.includes(m))) {
        setImportNote(t('pgpComposeKeyOther', { addrs: addresses.join(', ') || '?' }))
        return
      }
      setAdding(false)
    } catch (error) {
      setImportNote(cleanIpcError(error instanceof Error ? error.message : String(error)))
    } finally {
      setImporting(false)
    }
  }

  const status =
    state.kind === 'encrypted'
      ? t(
          plan.data?.method === 'smime'
            ? 'pgpComposeEncryptedSmime'
            : state.postQuantum
              ? 'pgpComposeEncryptedPq'
              : 'pgpComposeEncrypted'
        )
      : state.kind === 'blocked'
        ? t('pgpComposeBlocked')
        : t('pgpComposePlain')

  const reason =
    state.kind === 'plain' || state.kind === 'blocked'
      ? state.missingOwnKey
        ? t('pgpComposeNoOwnKey')
        : state.missing.length > 0
          ? t('pgpComposeMissing', { addrs: state.missing.join(', ') })
          : null
      : changed.length > 0
        ? t('pgpComposeKeyChanged', { addrs: changed.join(', ') })
        : null

  return (
    <div className="mail-composer__security-wrap">
      <div
        className="mail-composer__security"
        data-encryption={state.kind}
        role="status"
        aria-live="polite"
      >
        <span className="mail-composer__security-status">
          <span aria-hidden="true">{state.kind === 'encrypted' ? '🔒' : '🔓'}</span>
          {status}
        </span>
        {reason && <span className="mail-composer__security-reason">{reason}</span>}
        {(state.kind === 'encrypted' || state.kind === 'blocked') && state.required && (
          <span className="mail-composer__security-reason">{t('pgpComposeRequired')}</span>
        )}
        <span className="mail-composer__security-actions">
          {canAddKey && (
            <button
              type="button"
              className="mail-composer__security-action"
              aria-expanded={adding}
              onClick={() => {
                setImportNote(null)
                setAdding((v) => !v)
              }}
            >
              {t(missing.length > 1 ? 'pgpComposeAddKeys' : 'pgpComposeAddKey')}
            </button>
          )}
          {state.kind === 'off' && (
            <button
              type="button"
              className="mail-composer__security-action"
              title={t('pgpComposeSwitchOn')}
              onClick={() => onChange(true)}
            >
              {t('pgpComposeEncrypt')}
            </button>
          )}
          {(state.kind === 'encrypted' || state.kind === 'blocked') && !state.required && (
            <button
              type="button"
              className="mail-composer__security-action mail-composer__security-action--quiet"
              title={state.kind === 'encrypted' ? t('pgpComposeSwitchOff') : undefined}
              onClick={() => onChange(false)}
            >
              {t('pgpComposeSendPlain')}
            </button>
          )}
        </span>
      </div>
      {adding && canAddKey && (
        <div className="mail-composer__security-panel">
          <div className="mail-composer__security-panel-head">
            {t('pgpComposeAddKeyHead', { addrs: missing.join(', ') })}
          </div>
          <ArmoredKeyInput
            autoFocus
            busy={importing}
            onSubmit={(armored) => void importKey(armored)}
            onCancel={() => setAdding(false)}
          />
          {importNote && (
            <div className="mail-composer__security-panel-note" role="alert">
              {importNote}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
