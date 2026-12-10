import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invoke } from '@renderer/lib/ipc'
import { useT } from '@renderer/lib/i18n'
import { toast } from '@renderer/stores/toast'
import {
  useAppleFm,
  useDecisionModels,
  useEmbeddingStatus,
  useLocalOnly,
  useProfileModels,
  useProfiles,
  useTaskAssignments,
  type AiProfile,
  type AiTaskName
} from '@renderer/queries/intel'
import { BTN_GHOST, BTN_PRIMARY, errText, type ModelTestView } from './ai-settings-util'

/**
 * Profile selection for a task. With Local only, external profiles are grayed
 * out; for triage, Apple On-Device is added as an extra choice.
 */
export function TaskProviderPicker({ task }: { task: AiTaskName }): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const profiles = useProfiles()
  const assignments = useTaskAssignments()
  const localOnly = useLocalOnly().data === true
  const appleFm = useAppleFm()
  const current = assignments.data?.[task]
  const appleAvailable = appleFm.data?.state === 'available'
  const showApple =
    (task === 'triage' || task === 'stt') &&
    appleFm.data !== undefined &&
    appleFm.data.state !== 'device-unsupported'

  const change = (profileId: string): void => {
    if (!current || profileId === current.profileId) return
    // The model belongs to the profile: reset on change (OpenRouter → default)
    void invoke('ai:tasks:set', { task, profileId, model: '' })
      .then(() => {
        const name =
          profileId === 'apple'
            ? t('fmProviderApple')
            : (profiles.data?.find((p) => p.id === profileId)?.name ?? profileId)
        toast.info(t('toastTaskProfile', { name }))
        void queryClient.invalidateQueries({ queryKey: ['ai'] })
      })
      .catch((err) => toast.info(errText(err)))
  }

  const blockedNote = {
    'local-only': t('taskBlockedLocalOnly'),
    'no-key': t('taskBlockedNoKey'),
    'no-model': t('taskBlockedNoModel'),
    'no-profile': t('taskBlockedNoProfile')
  }

  return (
    <div style={{ marginTop: 10 }}>
      <div className="flex items-baseline gap-2">
        <span className="mlabel flex-none" style={{ color: 'var(--muted)' }}>
          {t('taskProvider')}
        </span>
        <select
          value={current?.profileId ?? ''}
          onChange={(e) => change(e.target.value)}
          className="paper-input"
          style={{ width: 'auto', padding: '3px 8px', font: '500 var(--fs-xs) var(--mono)' }}
        >
          {(profiles.data ?? []).map((p) => (
            <option key={p.id} value={p.id} disabled={localOnly && !p.isLocal}>
              {p.name} · {p.isLocal ? t('profileLocal') : t('profileExternal')}
            </option>
          ))}
          {showApple && (
            <option value="apple" disabled={!appleAvailable}>
              {task === 'stt' ? t('sttProviderApple') : t('fmProviderApple')}
            </option>
          )}
        </select>
      </div>
      {current?.blocked && (
        <div className="mmeta" style={{ marginTop: 6, color: 'var(--ac)' }}>
          {blockedNote[current.blocked]}
        </div>
      )}
    </div>
  )
}

/**
 * Model choice for custom (non-OpenRouter) profiles: list from GET /models
 * with free-text fallback. With Local only, Main doesn't fetch external lists
 * automatically — then there is an explicit „Liste laden" button.
 */
export function ProfileModelPicker({
  task,
  profile,
  current,
  onPick
}: {
  task: AiTaskName
  profile: AiProfile
  current: string
  onPick: (id: string) => void
}): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const list = useProfileModels(profile.id)
  const [text, setText] = useState('')
  const [testing, setTesting] = useState(false)
  const [rawResult, setResult] = useState<{
    test: ModelTestView
    forModel: string
  } | null>(null)
  // The test result only applies to the tested model
  const result = rawResult?.forModel === `${profile.id}/${current}` ? rawResult.test : null

  const loadManually = (): void => {
    void invoke('ai:profileModels', { profileId: profile.id, manual: true, kind: 'chat' })
      .then((data) => queryClient.setQueryData(['ai', 'profileModels', profile.id], data))
      .catch((err) => toast.info(errText(err)))
  }
  const ids = list.data?.models.map((m) => m.id) ?? []
  const options = current && !ids.includes(current) ? [current, ...ids] : ids

  const runTest = (): void => {
    if (!current || testing) return
    setTesting(true)
    setResult(null)
    void invoke('ai:testModel', { profileId: profile.id, model: current })
      .then((r) => setResult({ test: r, forModel: `${profile.id}/${current}` }))
      .catch((err) =>
        setResult({
          test: {
            ok: false,
            detail: errText(err),
            reason: 'request-failed',
            excerpt: '',
            finishReason: null,
            reasoningChars: 0,
            attempts: 0,
            hint: null
          },
          forModel: `${profile.id}/${current}`
        })
      )
      .finally(() => setTesting(false))
  }

  return (
    <div className="flex flex-col gap-2" style={{ marginTop: 10 }}>
      <div className="mmeta">{t('modelsFrom', { name: profile.name })}</div>
      {list.data?.skipped ? (
        <div className="flex items-center gap-2">
          <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
            {t('modelListSkipped')}
          </span>
          <button
            type="button"
            className="btn-bare flex-none"
            style={BTN_GHOST}
            onClick={loadManually}
          >
            {t('modelListLoad')}
          </button>
        </div>
      ) : list.isError ? (
        <div style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--muted)' }}>
          ✗ {errText(list.error)}
        </div>
      ) : (
        options.length > 0 && (
          <select
            value={current}
            onChange={(e) => onPick(e.target.value)}
            className="paper-input"
            style={{ font: '500 var(--fs-xs) var(--mono)' }}
          >
            {!current && <option value="">{t('modelPick')}</option>}
            {options.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        )
      )}
      {list.isLoading && (
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>…</span>
      )}
      <div className="flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && text.trim()) {
              onPick(text.trim())
              setText('')
            }
            e.stopPropagation()
          }}
          placeholder={t('modelFreeText')}
          className="paper-input flex-1"
        />
        <button
          type="button"
          className="btn-bare flex-none"
          disabled={!text.trim()}
          onClick={() => {
            onPick(text.trim())
            setText('')
          }}
          style={text.trim() ? BTN_PRIMARY : { ...BTN_GHOST, color: 'var(--faint)' }}
        >
          {t('customModelApply')}
        </button>
      </div>
      {/* The test sends a sample mail through the scanner prompt — unsuitable for dictation */}
      {task !== 'stt' && current && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn-bare flex-none"
              disabled={testing}
              onClick={runTest}
              style={BTN_GHOST}
            >
              {testing ? '···' : t('customModelTest')}
            </button>
            {result && (
              <span
                style={{
                  font: '400 var(--fs-xs) var(--mono)',
                  color: result.ok ? 'var(--ac)' : 'var(--muted)'
                }}
              >
                {result.ok
                  ? t('customModelOkShort')
                  : `✗ ${result.detail ?? t('customModelFailed')}`}
              </span>
            )}
          </div>
          {/* A failing model must be debuggable: what it answered, and why that is unusable */}
          {result && !result.ok && (
            <div className="flex flex-col gap-1" style={{ maxWidth: '46em' }}>
              {result.hint && (
                <div style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--muted)' }}>
                  {t('customModelHint')}: {result.hint}
                </div>
              )}
              {(result.attempts > 0 || result.finishReason) && (
                <div style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
                  {t('customModelMeta', {
                    n: result.attempts,
                    finish: result.finishReason ?? '–',
                    reasoning: result.reasoningChars
                  })}
                </div>
              )}
              {result.excerpt ? (
                <>
                  <div className="mmeta">{t('customModelAnswer')}</div>
                  <pre
                    style={{
                      font: '400 var(--fs-xs) var(--mono)',
                      color: 'var(--ink)',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      margin: 0,
                      padding: '6px 8px',
                      background: 'var(--card-tint)',
                      borderLeft: '2px solid var(--hairline)'
                    }}
                  >
                    {result.excerpt}
                  </pre>
                </>
              ) : (
                <div style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
                  {t('customModelNoAnswer')}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Decision model (clef-flash, nimble …): optional, local profiles only.
 * Its own card instead of TaskProviderPicker — no OpenRouter, „Aus" as a
 * state, only models with the `decision` capability.
 */
export function DecisionCard(): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const profiles = useProfiles()
  const assignments = useTaskAssignments()
  const localOnly = useLocalOnly().data === true
  const current = assignments.data?.decision
  const candidates = (profiles.data ?? []).filter((p) => p.preset !== 'openrouter')
  const profile = candidates.find((p) => p.id === current?.profileId) ?? null
  const models = useDecisionModels(profile?.id ?? null)
  const [text, setText] = useState('')
  const [testing, setTesting] = useState(false)
  const [test, setTest] = useState<{
    forModel: string
    ok: boolean
    latencyMs: number
    detail: string | null
    answers: Array<{ name: string; text: string }>
  } | null>(null)
  const activeTest = test && test.forModel === `${profile?.id}/${current?.model}` ? test : null

  const assign = (profileId: string, model: string): void => {
    void invoke('ai:tasks:set', { task: 'decision', profileId, model })
      .then(() => {
        toast.info(model ? t('toastDecisionModel', { model }) : t('toastDecisionOff'))
        void queryClient.invalidateQueries({ queryKey: ['ai'] })
      })
      .catch((err) => toast.info(errText(err)))
  }

  const changeProfile = async (profileId: string): Promise<void> => {
    if (!profileId) return assign('', '')
    // Preselection: clef-flash, otherwise the server's first decision model
    let model = ''
    try {
      const list = await invoke('ai:profileModels', { profileId, manual: false, kind: 'decision' })
      model = (list.models.find((m) => m.id.startsWith('clef-flash')) ?? list.models[0])?.id ?? ''
    } catch {
      // without a list the model choice stays empty – free text is possible
    }
    assign(profileId, model)
  }

  const runTest = (): void => {
    if (!profile || !current?.model || testing) return
    setTesting(true)
    const forModel = `${profile.id}/${current.model}`
    void invoke('ai:decisions:test', { profileId: profile.id, model: current.model })
      .then((r) => setTest({ ...r, forModel }))
      .catch((err) =>
        setTest({ forModel, ok: false, latencyMs: 0, detail: errText(err), answers: [] })
      )
      .finally(() => setTesting(false))
  }

  const ids = models.data?.models.map((m) => m.id) ?? []
  const options = current?.model && !ids.includes(current.model) ? [current.model, ...ids] : ids
  const answer = (name: string): string =>
    activeTest?.answers.find((a) => a.name === name)?.text ?? '–'

  return (
    <>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="mlabel" style={{ color: 'var(--ac)' }}>
          {t('modelDecision')}
        </span>
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
          {t('modelDecisionSub')}
        </span>
      </div>
      <div className="mmeta" style={{ marginTop: 6 }}>
        {t('decisionExplain')}
      </div>
      <div className="mmeta" style={{ marginTop: 4, color: 'var(--faint)' }}>
        {t('decisionUses')}
      </div>
      <div className="flex items-baseline gap-2" style={{ marginTop: 10 }}>
        <span className="mlabel flex-none" style={{ color: 'var(--muted)' }}>
          {t('taskProvider')}
        </span>
        <select
          value={profile?.id ?? ''}
          onChange={(e) => void changeProfile(e.target.value)}
          className="paper-input"
          data-decision-profile
          style={{ width: 'auto', padding: '3px 8px', font: '500 var(--fs-xs) var(--mono)' }}
        >
          <option value="">{t('decisionOff')}</option>
          {candidates.map((p) => (
            <option key={p.id} value={p.id} disabled={localOnly && !p.isLocal}>
              {p.name} · {p.isLocal ? t('profileLocal') : t('profileExternal')}
            </option>
          ))}
        </select>
      </div>
      {profile && current?.blocked === 'local-only' && (
        <div className="mmeta" style={{ marginTop: 6, color: 'var(--ac)' }}>
          {t('taskBlockedLocalOnly')}
        </div>
      )}
      {profile && (
        <div className="flex flex-col gap-2" style={{ marginTop: 10 }}>
          {options.length > 0 ? (
            <select
              value={current?.model ?? ''}
              onChange={(e) => assign(profile.id, e.target.value)}
              className="paper-input"
              data-decision-model
              style={{ font: '500 var(--fs-xs) var(--mono)' }}
            >
              {!current?.model && <option value="">{t('modelPick')}</option>}
              {options.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          ) : (
            !models.isLoading && (
              <div style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--muted)' }}>
                {models.isError ? `✗ ${errText(models.error)}` : t('decisionNoModels')}
              </div>
            )
          )}
          <div style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
            {t('decisionModelHint')}
          </div>
          <div className="flex gap-2">
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && text.trim()) {
                  assign(profile.id, text.trim())
                  setText('')
                }
                e.stopPropagation()
              }}
              placeholder={t('modelFreeText')}
              className="paper-input flex-1"
            />
            <button
              type="button"
              className="btn-bare flex-none"
              disabled={!text.trim()}
              onClick={() => {
                assign(profile.id, text.trim())
                setText('')
              }}
              style={text.trim() ? BTN_PRIMARY : { ...BTN_GHOST, color: 'var(--faint)' }}
            >
              {t('customModelApply')}
            </button>
          </div>
          {current?.model && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn-bare flex-none"
                disabled={testing}
                onClick={runTest}
                data-decision-test-btn
                style={BTN_GHOST}
              >
                {testing ? '···' : t('decisionTest')}
              </button>
              {activeTest && (
                <span
                  data-decision-test
                  style={{
                    font: '400 var(--fs-xs) var(--mono)',
                    color: activeTest.ok ? 'var(--ac)' : 'var(--muted)'
                  }}
                >
                  {activeTest.ok
                    ? t('decisionTestOk', {
                        ms: activeTest.latencyMs.toLocaleString('de-DE'),
                        invoice: answer('invoice'),
                        urgency: answer('urgency')
                      })
                    : `✗ ${activeTest.detail ?? t('customModelFailed')}`}
                </span>
              )}
            </div>
          )}
          {profile.isLocal && (
            <div style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
              {t('decisionLocalNote')}
            </div>
          )}
        </div>
      )}
    </>
  )
}

export function OnDemandCard(): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const localOnly = useLocalOnly().data === true
  const embedding = useEmbeddingStatus()
  const [downloading, setDownloading] = useState(false)

  const download = (): void => {
    setDownloading(true)
    void invoke('embeddings:downloadModel', undefined)
      .then(() => toast.info(t('toastEmbedReady')))
      .catch((err) => toast.info(errText(err)))
      .finally(() => {
        setDownloading(false)
        void queryClient.invalidateQueries({ queryKey: ['ai', 'embeddings'] })
        void queryClient.invalidateQueries({ queryKey: ['search'] })
      })
  }

  const status = embedding.data
  const loading = downloading || status?.state === 'loading'
  const stateLine = !status
    ? '…'
    : status.cached && status.state !== 'error'
      ? t('embedReady', { n: status.indexed, total: status.eligible })
      : status.state === 'error'
        ? `✗ ${status.error ?? ''}`
        : localOnly
          ? t('embedMissingLocal')
          : t('embedMissing')

  return (
    <>
      <div className="mlabel" style={{ color: 'var(--ac)' }}>
        {t('onDemandHead')}
      </div>
      <div className="mmeta" style={{ marginTop: 6 }}>
        {localOnly ? t('onDemandNoteLocal') : t('onDemandNote')}
      </div>

      <div className="flex flex-wrap items-center gap-2.5" style={{ marginTop: 10 }}>
        <span className="mlabel flex-none" style={{ color: 'var(--muted)' }}>
          {t('embedHead')}
        </span>
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--muted)' }}>
          {stateLine}
        </span>
        {status && !status.cached && (
          <button
            type="button"
            className="btn-bare"
            disabled={loading}
            onClick={download}
            style={localOnly ? BTN_PRIMARY : BTN_GHOST}
          >
            {loading ? t('embedDownloading') : t('embedDownload')}
          </button>
        )}
      </div>
    </>
  )
}
