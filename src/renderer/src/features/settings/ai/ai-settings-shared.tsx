import { useQueryClient } from '@tanstack/react-query'
import { invoke } from '@renderer/lib/ipc'
import { useT } from '@renderer/lib/i18n'
import { toast } from '@renderer/stores/toast'
import { useLocalOnly } from '@renderer/queries/intel'
import { errText } from './ai-settings-util'

/** „LOKAL"/„EXTERN" tag on the profile. */
export function LocalTag({ isLocal }: { isLocal: boolean }): React.JSX.Element {
  const t = useT()
  return (
    <span
      className="flex-none"
      style={{
        font: '500 var(--fs-xs) var(--mono)',
        letterSpacing: 0,
        padding: '1px 5px',
        border: `1px solid ${isLocal ? 'var(--ac)' : 'var(--hairline)'}`,
        color: isLocal ? 'var(--ac)' : 'var(--muted)'
      }}
    >
      {isLocal ? t('profileLocal') : t('profileExternal')}
    </span>
  )
}

/** „ORGANISATION" tag on a profile provided by the organization. */
export function ManagedTag(): React.JSX.Element {
  const t = useT()
  return (
    <span
      className="flex-none"
      title={t('profileManagedNote')}
      style={{
        font: '500 var(--fs-xs) var(--mono)',
        letterSpacing: 0,
        padding: '1px 5px',
        border: '1px solid var(--ink)',
        color: 'var(--ink)'
      }}
    >
      {t('profileManaged')}
    </span>
  )
}

export function LocalOnlyCard(): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const localOnly = useLocalOnly()
  const on = localOnly.data === true

  const toggle = (): void => {
    void invoke('privacy:setLocalOnly', { localOnly: !on })
      .then(({ localOnly: next }) => {
        toast.info(next ? t('toastLocalOnlyOn') : t('toastLocalOnlyOff'))
        // affects AI assignment, model lists, remote images and search
        void queryClient.invalidateQueries({ queryKey: ['privacy'] })
        void queryClient.invalidateQueries({ queryKey: ['ai'] })
        void queryClient.invalidateQueries({ queryKey: ['thread'] })
        void queryClient.invalidateQueries({ queryKey: ['search'] })
      })
      .catch((err) => toast.info(errText(err)))
  }

  return (
    <>
      <div className="mlabel" style={{ color: 'var(--ac)' }}>
        {t('localOnlyHead')}
      </div>
      <button
        type="button"
        className="reply-scope-toggle"
        onClick={toggle}
        aria-pressed={on}
        style={{ marginTop: 10 }}
      >
        <span className="reply-scope-toggle__label">{t('localOnlyLabel')}</span>
        <span className="reply-scope-toggle__track" aria-hidden="true">
          <span className="reply-scope-toggle__knob" />
        </span>
      </button>
      <div className="mmeta" style={{ marginTop: 8 }}>
        {t('localOnlyNote')}
      </div>
    </>
  )
}
