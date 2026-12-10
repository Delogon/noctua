import { useEffect, useState } from 'react'
import { invoke } from '@renderer/lib/ipc'
import { useT } from '@renderer/lib/i18n'
import { useAppVersion } from '@renderer/queries/app'
import { useLocalOnly } from '@renderer/queries/intel'
import { cleanIpcError } from '@renderer/features/paper/account-states'
import { describeUpdateCheck } from '@renderer/features/updates/update-notices'
import { PrivacyToggle } from '@renderer/features/settings/PrivacyToggle'

const BTN_GHOST: React.CSSProperties = {
  font: '500 var(--fs-xs) var(--mono)',
  color: 'var(--ink)',
  border: '1px solid var(--hairline)',
  padding: '6px 14px'
}

/**
 * Settings › Privacy & security › Updates: automatic checks (updates.autoCheck,
 * default on, '0' = off) with a plain note on what the check sends, the
 * installed version and "Check now". Local only overrides the switch.
 */
export function UpdatesSection(): React.JSX.Element {
  const t = useT()
  const version = useAppVersion().data?.app
  const localOnly = useLocalOnly().data === true
  const [auto, setAuto] = useState(true)
  const [checking, setChecking] = useState(false)
  const [status, setStatus] = useState<string | null>(null)

  useEffect(() => {
    void invoke('settings:get', { key: 'updates.autoCheck' }).then((r) => setAuto(r.value !== '0'))
  }, [])

  const toggle = (): void => {
    const next = !auto
    setAuto(next)
    void invoke('settings:set', { key: 'updates.autoCheck', value: next ? '1' : '0' })
  }

  const checkNow = (): void => {
    setChecking(true)
    setStatus(null)
    void invoke('updates:checkNow', undefined)
      .then((r) => setStatus(describeUpdateCheck(r)))
      .catch((err: unknown) =>
        setStatus(cleanIpcError(err instanceof Error ? err.message : String(err)))
      )
      .finally(() => setChecking(false))
  }

  return (
    <div style={{ marginTop: 16 }}>
      <div className="mlabel" style={{ color: 'var(--muted)' }}>
        {t('updatesHead')}
      </div>
      <PrivacyToggle
        on={auto && !localOnly}
        // Local only wins; the switch keeps its value for when it is off again
        onToggle={localOnly ? () => {} : toggle}
        label={t('updatesAutoToggle')}
        note={localOnly ? t('updatesAutoLocalOnly') : t('updatesAutoNote')}
      />
      <div className="mmeta" style={{ marginTop: 8, maxWidth: 720 }}>
        {t('updatesPrivacyNote')}
      </div>
      <div className="flex flex-wrap items-center gap-2.5" style={{ marginTop: 10 }}>
        <button
          type="button"
          className="btn-bare"
          disabled={checking}
          onClick={checkNow}
          style={BTN_GHOST}
        >
          {checking ? '···' : t('updateCheckBtn')}
        </button>
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--muted)' }}>
          {status ?? (version ? t('updatesInstalled', { v: version }) : '')}
        </span>
      </div>
    </div>
  )
}
