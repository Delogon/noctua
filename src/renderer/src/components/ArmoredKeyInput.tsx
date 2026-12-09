import { useState } from 'react'
import { useT } from '@renderer/lib/i18n'

const fieldFont = '400 var(--fs-xs) var(--mono)'

/**
 * Paste an armored OpenPGP key or pick a key file, then submit. Used by
 * Settings → Encryption and by the composer's "add key" panel.
 */
export function ArmoredKeyInput({
  withPassphrase = false,
  autoFocus = false,
  busy = false,
  onSubmit,
  onCancel
}: {
  withPassphrase?: boolean
  autoFocus?: boolean
  busy?: boolean
  onSubmit: (armored: string, passphrase: string) => void
  onCancel?: () => void
}): React.JSX.Element {
  const t = useT()
  const [armored, setArmored] = useState('')
  const [passphrase, setPassphrase] = useState('')
  return (
    <div className="armored-key-input">
      <textarea
        aria-label={t('pgpPasteLabel')}
        placeholder={t('pgpPastePlaceholder')}
        value={armored}
        onChange={(e) => setArmored(e.target.value)}
        rows={4}
        spellCheck={false}
        autoFocus={autoFocus}
        style={{ font: fieldFont, padding: 6, border: '1px solid var(--hairline)' }}
      />
      <input
        type="file"
        accept=".asc,.gpg,.pgp,.key,text/plain"
        aria-label={t('pgpFileLabel')}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file && file.size < 1_000_000) void file.text().then(setArmored)
        }}
        style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}
      />
      {withPassphrase && (
        <input
          type="password"
          autoComplete="off"
          placeholder={t('pgpPassphrasePlaceholder')}
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          style={{ font: fieldFont, padding: 4, border: '1px solid var(--hairline)' }}
        />
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button
          type="button"
          className="btn-bare armored-key-input__link"
          disabled={busy || !armored.trim()}
          onClick={() => onSubmit(armored, passphrase)}
        >
          {t('pgpImportSubmit')}
        </button>
        {onCancel && (
          <button
            type="button"
            className="btn-bare armored-key-input__link"
            style={{ color: 'var(--muted)' }}
            onClick={onCancel}
          >
            {t('cancel')}
          </button>
        )}
      </div>
    </div>
  )
}
