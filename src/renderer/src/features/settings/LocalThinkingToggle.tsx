import { useEffect, useState } from 'react'
import { invoke } from '@renderer/lib/ipc'
import { useT } from '@renderer/lib/i18n'

/**
 * Settings → Intelligence: may local models think while writing reply drafts
 * (`ai.localThinking` = 'writing', default 'off')?
 *
 * Measured on a 9B local model: with thinking the reply is noticeably better,
 * but a draft takes 50–90 s instead of 0.3 s and needs ~8k tokens. Hence off by
 * default and only for local providers.
 */
export function LocalThinkingToggle(): React.JSX.Element {
  const t = useT()
  const [on, setOn] = useState(false)
  useEffect(() => {
    void invoke('settings:get', { key: 'ai.localThinking' }).then((r) =>
      setOn(r.value === 'writing')
    )
  }, [])
  const toggle = (): void => {
    const next = !on
    setOn(next)
    void invoke('settings:set', { key: 'ai.localThinking', value: next ? 'writing' : 'off' })
  }
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="mlabel" style={{ color: 'var(--ac)' }}>
          {t('localThinkingHead')}
        </span>
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
          {t('localThinkingSub')}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-3" style={{ marginTop: 12 }}>
        <span onClick={toggle} className="flex cursor-pointer items-center gap-1.5">
          <span className="toggle-track" style={{ background: on ? 'var(--ink)' : 'transparent' }}>
            <span
              className="toggle-dot"
              style={{ background: on ? 'var(--paper)' : 'var(--ink)', marginLeft: on ? 12 : 0 }}
            />
          </span>
          <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--ink)' }}>
            {t('localThinkingToggle')}
          </span>
        </span>
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
          {on ? t('localThinkingNoteOn') : t('localThinkingNoteOff')}
        </span>
      </div>
    </>
  )
}
