import { useState } from 'react'
import { useT } from '@renderer/lib/i18n'
import { useLocalOnly, useProfiles } from '@renderer/queries/intel'
import { LocalTag, ManagedTag } from './ai-settings-shared'
import { ProfileEditor } from './ProfileEditor'

export function ProvidersCard(): React.JSX.Element {
  const t = useT()
  const profiles = useProfiles()
  const localOnly = useLocalOnly().data === true
  // 'new' = editor for a new profile, otherwise the ID of the one being edited
  const [editing, setEditing] = useState<string | 'new' | null>(null)

  return (
    <>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="mlabel" style={{ color: 'var(--ac)' }}>
          {t('profilesHead')}
        </span>
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
          {t('profilesSub')}
        </span>
      </div>
      <div className="flex flex-col gap-1.5" style={{ marginTop: 10 }}>
        {(profiles.data ?? []).map((p) => {
          const blocked = localOnly && !p.isLocal
          return (
            <div key={p.id}>
              <div
                className="flex items-center gap-2.5"
                style={{
                  padding: '7px 10px',
                  border: '1px solid var(--hairline)',
                  opacity: blocked ? 0.55 : 1
                }}
              >
                <span style={{ font: '500 var(--fs-xs) var(--mono)', color: 'var(--ink)' }}>
                  {p.name}
                </span>
                <LocalTag isLocal={p.isLocal} />
                {p.managed && <ManagedTag />}
                <span
                  className="min-w-0 flex-1 truncate"
                  style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}
                  title={p.baseUrl}
                >
                  {p.baseUrl.replace(/^https?:\/\//, '')} ·{' '}
                  {p.apiStyle === 'responses' ? 'responses' : 'chat'}
                </span>
                {blocked && (
                  <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--muted)' }}>
                    {t('profileBlockedLocalOnly')}
                  </span>
                )}
                <span
                  className="flex-none"
                  style={{
                    font: '400 var(--fs-xs) var(--mono)',
                    color: p.hasKey ? 'var(--ac)' : 'var(--faint)'
                  }}
                  title={p.hasKey ? t('profileKeySaved') : t('profileNoKey')}
                >
                  {p.hasKey ? '✓ KEY' : '— KEY'}
                </span>
                <button
                  type="button"
                  className="text-btn flex-none"
                  onClick={() => setEditing(editing === p.id ? null : p.id)}
                >
                  {t('profileEdit')}
                </button>
              </div>
              {editing === p.id && <ProfileEditor profile={p} onClose={() => setEditing(null)} />}
            </div>
          )
        })}
      </div>
      {editing === 'new' ? (
        <ProfileEditor profile={null} onClose={() => setEditing(null)} />
      ) : (
        <button
          type="button"
          className="text-btn"
          style={{ marginTop: 8, borderBottom: '1px solid var(--hairline)' }}
          onClick={() => setEditing('new')}
        >
          {t('profileAdd')}
        </button>
      )}
    </>
  )
}
