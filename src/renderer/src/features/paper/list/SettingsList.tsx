import { useAccounts } from '@renderer/queries/accounts'
import { SETTINGS_ORDER, usePaper, type SettingsSection } from '@renderer/stores/paper'
import { useT } from '@renderer/lib/i18n'
import { useOrKeyStatus, useModels } from '@renderer/queries/intel'
import { Header } from './ListChrome'
import { nextSelectionIndex, usePaperMove } from './list-helpers'

export function SettingsList(): React.JSX.Element {
  const t = useT()
  const setSel = usePaper((s) => s.setSel)
  const setSetSel = usePaper((s) => s.setSetSel)
  const accounts = useAccounts()
  const orStatus = useOrKeyStatus()
  const models = useModels()

  usePaperMove((dir) => {
    const st = usePaper.getState()
    if (st.view !== 'settings') return
    const cur = SETTINGS_ORDER.indexOf(st.setSel)
    const idx = nextSelectionIndex(cur, dir, SETTINGS_ORDER.length)
    if (idx >= 0) st.setSetSel(SETTINGS_ORDER[idx])
  })

  // Local models (e.g. „llama3.1:8b") have no „provider/" prefix
  const short = (id: string | undefined): string => (id ? (id.split('/').pop() ?? id) : '—')
  const rows: Array<{ id: SettingsSection; name: string; sub: string }> = [
    {
      id: 'accounts',
      name: t('setAccounts'),
      sub: t('setAccountsSub', { n: accounts.data?.length ?? 0 })
    },
    { id: 'calendars', name: t('setCalendars'), sub: t('setCalendarsSub') },
    { id: 'privacy', name: t('setPrivacy'), sub: t('setPrivacySub') },
    { id: 'encryption', name: t('setEncryption'), sub: t('setEncryptionSub') },
    { id: 'appearance', name: t('setAppearance'), sub: t('setAppearanceSub') },
    { id: 'style', name: t('setStyle'), sub: t('setStyleSub') },
    { id: 'sig', name: t('setSig'), sub: t('setSigSub') },
    {
      id: 'intel',
      name: t('setIntel'),
      // Ready = the drafting provider works (OpenRouter key OR e.g. Ollama)
      sub: orStatus.data?.ready
        ? t('setIntelSub', {
            scan: short(models.data?.scanModel),
            write: short(models.data?.writeModel)
          })
        : t('setIntelSubNoKey')
    },
    { id: 'tech', name: t('setTech'), sub: t('setTechSub') }
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header left={t('settingsHead')} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {rows.map((r) => (
          <div
            key={r.id}
            className="list-row"
            style={{ padding: '11px 18px' }}
            data-selected={setSel === r.id}
            onClick={() => setSetSel(r.id)}
          >
            <div style={{ font: '600 var(--fs-md) var(--serif)' }}>{r.name}</div>
            <div
              className="truncate"
              style={{
                font: '400 var(--fs-sm) var(--serif)',
                fontStyle: 'italic',
                color: 'var(--secondary)',
                marginTop: 2
              }}
            >
              ↳ {r.sub}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
