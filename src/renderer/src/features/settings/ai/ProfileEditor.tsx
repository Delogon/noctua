import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invoke } from '@renderer/lib/ipc'
import { useT } from '@renderer/lib/i18n'
import { toast } from '@renderer/stores/toast'
import type { AiProfile } from '@renderer/queries/intel'
import { suggestIsLocal } from '@shared/local-host'
import { BTN_GHOST, BTN_PRIMARY, errText, NEW_DRAFT, type Draft } from './ai-settings-util'

export function ProfileEditor({
  profile,
  onClose
}: {
  profile: AiProfile | null
  onClose: () => void
}): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const builtin = profile?.preset === 'openrouter'
  // Provided by the organization: everything except the key is locked
  const managed = profile?.managed === true
  const [draft, setDraft] = useState<Draft>(
    profile
      ? {
          id: profile.id,
          name: profile.name,
          baseUrl: profile.baseUrl,
          apiStyle: profile.apiStyle,
          isLocal: profile.isLocal,
          localTouched: true,
          key: ''
        }
      : NEW_DRAFT
  )
  const [saved, setSaved] = useState<AiProfile | null>(profile)
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [test, setTest] = useState<{
    ok: boolean
    latencyMs: number
    modelCount: number
    detail: string | null
  } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const patch = (next: Partial<Draft>): void => {
    setDraft((d) => ({ ...d, ...next }))
    setTest(null)
  }
  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['ai'] })
  }

  const save = async (): Promise<AiProfile | null> => {
    setBusy(true)
    setError(null)
    try {
      let result: AiProfile
      if (draft.id) {
        result = (
          await invoke('ai:profiles:update', {
            id: draft.id,
            name: draft.name,
            ...(builtin || managed
              ? {}
              : { baseUrl: draft.baseUrl, apiStyle: draft.apiStyle, isLocal: draft.isLocal })
          })
        ).profile
      } else {
        result = (
          await invoke('ai:profiles:create', {
            name: draft.name,
            baseUrl: draft.baseUrl,
            apiStyle: draft.apiStyle,
            isLocal: draft.isLocal
          })
        ).profile
      }
      if (draft.key.trim()) {
        await invoke('ai:profiles:setKey', { id: result.id, key: draft.key.trim() })
        result = { ...result, hasKey: true }
      }
      setSaved(result)
      setDraft((d) => ({ ...d, id: result.id, key: '', localTouched: true }))
      refresh()
      toast.info(t('toastProfileSaved', { name: result.name }))
      return result
    } catch (err) {
      setError(errText(err))
      return null
    } finally {
      setBusy(false)
    }
  }

  const runTest = async (): Promise<void> => {
    // The test runs against the saved profile — save unsaved changes first
    const target = await save()
    if (!target) return
    setTesting(true)
    setTest(null)
    try {
      setTest(await invoke('ai:profiles:test', { id: target.id }))
      // The profile's model list may be different now
      void queryClient.invalidateQueries({ queryKey: ['ai', 'profileModels', target.id] })
    } catch (err) {
      setTest({ ok: false, latencyMs: 0, modelCount: 0, detail: errText(err) })
    } finally {
      setTesting(false)
    }
  }

  const clearKey = (): void => {
    if (!saved) return
    void invoke('ai:profiles:clearKey', { id: saved.id }).then(() => {
      setSaved({ ...saved, hasKey: false })
      refresh()
    })
  }

  const remove = (): void => {
    if (!saved || builtin || managed) return
    void invoke('ai:profiles:delete', { id: saved.id })
      .then(() => {
        refresh()
        onClose()
      })
      .catch((err) => setError(errText(err)))
  }

  const field: React.CSSProperties = { display: 'grid', gap: 4 }
  return (
    <div
      className="flex flex-col gap-2.5"
      style={{ border: '1px dashed var(--hairline)', padding: 12, marginTop: 10 }}
    >
      {managed && (
        <div style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--muted)' }}>
          {t('profileManagedNote')}
        </div>
      )}
      <label style={field}>
        <span className="mlabel" style={{ color: 'var(--muted)' }}>
          {t('profileName')}
        </span>
        <input
          value={draft.name}
          disabled={managed}
          onChange={(e) => patch({ name: e.target.value })}
          onKeyDown={(e) => e.stopPropagation()}
          maxLength={60}
          placeholder="Ollama"
          className="paper-input"
        />
      </label>
      <label style={field}>
        <span className="mlabel" style={{ color: 'var(--muted)' }}>
          {t('profileUrl')}
        </span>
        <input
          value={draft.baseUrl}
          disabled={builtin || managed}
          onChange={(e) => {
            const baseUrl = e.target.value
            patch({
              baseUrl,
              // Suggestion for the local flag as long as the user hasn't set it themselves
              ...(draft.localTouched ? {} : { isLocal: suggestIsLocal(baseUrl) })
            })
          }}
          onKeyDown={(e) => e.stopPropagation()}
          placeholder="http://localhost:11434/v1"
          className="paper-input"
        />
      </label>
      <label style={field}>
        <span className="mlabel" style={{ color: 'var(--muted)' }}>
          {t('profileStyle')}
        </span>
        <select
          value={draft.apiStyle}
          disabled={builtin || managed}
          onChange={(e) => patch({ apiStyle: e.target.value as 'chat' | 'responses' })}
          className="paper-input"
          style={{ width: 'auto', alignSelf: 'start' }}
        >
          <option value="chat">{t('profileStyleChat')}</option>
          <option value="responses">{t('profileStyleResponses')}</option>
        </select>
      </label>
      <label style={field}>
        <span className="mlabel" style={{ color: 'var(--muted)' }}>
          {t('profileKey')}
        </span>
        <div className="flex items-center gap-2">
          <input
            value={draft.key}
            onChange={(e) => patch({ key: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
            type="password"
            autoComplete="off"
            placeholder={saved?.hasKey ? t('profileKeySaved') : t('profileKeyPh')}
            className="paper-input flex-1"
          />
          {saved?.hasKey && !builtin && (
            <button type="button" className="text-btn flex-none" onClick={clearKey}>
              {t('profileKeyRemove')}
            </button>
          )}
        </div>
      </label>
      {!builtin && !managed && (
        <label
          className="flex cursor-pointer items-start gap-2"
          style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--ink)' }}
        >
          <input
            type="checkbox"
            checked={draft.isLocal}
            onChange={(e) => patch({ isLocal: e.target.checked, localTouched: true })}
            style={{ marginTop: 2 }}
          />
          <span style={{ display: 'grid', gap: 2 }}>
            <strong style={{ font: '500 var(--fs-xs) var(--mono)' }}>{t('profileIsLocal')}</strong>
            <span style={{ color: 'var(--faint)', font: '400 var(--fs-xs) var(--mono)' }}>
              {t('profileIsLocalNote')}
            </span>
          </span>
        </label>
      )}
      {error && (
        <div style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--muted)' }}>✗ {error}</div>
      )}
      {test && (
        <div
          style={{
            font: '400 var(--fs-xs) var(--mono)',
            color: test.ok ? 'var(--ac)' : 'var(--muted)'
          }}
        >
          {test.ok
            ? t('profileTestOk', { n: test.modelCount, ms: test.latencyMs.toLocaleString('de-DE') })
            : `✗ ${test.detail ?? t('customModelFailed')}`}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn-bare"
          disabled={busy || !draft.name.trim() || !draft.baseUrl.trim()}
          onClick={() => void save()}
          style={BTN_PRIMARY}
        >
          {t('save')}
        </button>
        <button
          type="button"
          className="btn-bare"
          disabled={busy || testing || !draft.name.trim() || !draft.baseUrl.trim()}
          onClick={() => void runTest()}
          style={BTN_GHOST}
        >
          {testing ? '···' : t('profileTest')}
        </button>
        <button type="button" className="text-btn" onClick={onClose}>
          {saved ? t('profileClose') : t('cancel')}
        </button>
        {saved && !builtin && !managed && (
          <button type="button" className="text-btn ml-auto" onClick={remove}>
            {t('profileDelete')}
          </button>
        )}
      </div>
    </div>
  )
}
