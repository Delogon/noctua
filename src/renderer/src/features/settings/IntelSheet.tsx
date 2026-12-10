import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invoke } from '@renderer/lib/ipc'
import { useAccounts } from '@renderer/queries/accounts'
import {
  useOrKeyStatus,
  useProfileModels,
  useProfiles,
  useTaskAssignments,
  type AiTaskName
} from '@renderer/queries/intel'
import { usePaper } from '@renderer/stores/paper'
import { useT } from '@renderer/lib/i18n'
import { OwlGlyph } from '@renderer/components/paper/OwlGlyph'
import {
  DecisionCard,
  LocalOnlyCard,
  OnDemandCard,
  ProfileModelPicker,
  ProvidersCard,
  TaskProviderPicker
} from './AiProvidersSection'
import { DraftCalendarToggle } from './DraftCalendarToggle'
import { LocalThinkingToggle } from './LocalThinkingToggle'
import { RulesSection } from './RulesSection'
import { SheetShell } from './SheetShell'

/**
 * Custom OpenRouter model (M86): type freely, test with a sample mail,
 * adopt only after the test passes. The contract checks the model ID
 * format; here only a friendly pre-check.
 */
function CustomModelRow({ onPick }: { onPick: (id: string) => void }): React.JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [id, setId] = useState('')
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<{
    ok: boolean
    latencyMs: number
    costUsd: number | null
    detail: string | null
  } | null>(null)

  const valid = /^[\w.:-]+\/[\w.:-]+$/.test(id.trim())
  const runTest = (): void => {
    if (!valid || testing) return
    setTesting(true)
    setResult(null)
    void invoke('ai:testModel', { profileId: 'openrouter', model: id.trim() })
      .then(setResult)
      .catch((err) =>
        setResult({
          ok: false,
          latencyMs: 0,
          costUsd: null,
          detail: err instanceof Error ? err.message : String(err)
        })
      )
      .finally(() => setTesting(false))
  }

  if (!open) {
    return (
      <button
        type="button"
        className="text-btn self-start"
        style={{ marginTop: 2, borderBottom: '1px solid var(--hairline)' }}
        onClick={() => setOpen(true)}
      >
        {t('customModelToggle')}
      </button>
    )
  }
  return (
    <div
      className="flex flex-col gap-2"
      style={{ border: '1px dashed var(--hairline)', padding: 10 }}
    >
      <div
        style={{
          font: '400 var(--fs-xs)/1.5 var(--serif)',
          fontStyle: 'italic',
          color: 'var(--secondary)'
        }}
      >
        {t('customModelNote')}
      </div>
      <div className="flex gap-2">
        <input
          value={id}
          onChange={(e) => {
            setId(e.target.value)
            setResult(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') runTest()
            e.stopPropagation()
          }}
          placeholder={t('customModelPh')}
          className="paper-input flex-1"
        />
        <button
          type="button"
          className="btn-bare flex-none"
          onClick={runTest}
          disabled={!valid || testing}
          style={{
            font: '500 var(--fs-xs) var(--mono)',
            padding: '6px 12px',
            ...(valid && !testing
              ? { color: 'var(--paper)', background: 'var(--ink)' }
              : { color: 'var(--faint)', border: '1px solid var(--hairline)' })
          }}
        >
          {testing ? '···' : t('customModelTest')}
        </button>
      </div>
      {result && (
        <div
          className="flex items-center gap-2.5"
          style={{
            font: '400 var(--fs-xs) var(--mono)',
            color: result.ok ? 'var(--ac)' : 'var(--muted)'
          }}
        >
          <span className="min-w-0 flex-1">
            {result.ok
              ? t('customModelOk', {
                  ms: result.latencyMs.toLocaleString('de-DE'),
                  cost: result.costUsd != null ? `$${result.costUsd.toFixed(4)}` : '?'
                })
              : `✗ ${result.detail ?? t('customModelFailed')}`}
          </span>
          {result.ok && (
            <button
              type="button"
              className="btn-bare flex-none"
              onClick={() => onPick(id.trim())}
              style={{
                font: '500 var(--fs-xs) var(--mono)',
                color: 'var(--paper)',
                background: 'var(--ink)',
                padding: '4px 10px'
              }}
            >
              {t('customModelApply')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function ModelList({
  kind,
  current,
  onPick
}: {
  kind: 'scan' | 'write' | 'stt'
  current: string
  onPick: (id: string) => void
}): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const catalog = useProfileModels('openrouter')
  const catalogModels = catalog.data?.models
  const rows = useMemo(() => {
    // Drop niche variants (image/video/realtime, special SKUs)
    const NICHE = /(image|video|realtime|tts|transcribe|search|-fast|computer-use)/
    const models =
      kind === 'stt'
        ? (catalogModels ?? []).filter((m) => m.audioIn && !/(image|video|realtime)/.test(m.id))
        : (catalogModels ?? []).filter(
            (m) =>
              !m.audioIn &&
              !/audio/.test(m.id) &&
              !NICHE.test(m.id) &&
              (kind === 'scan' || (m.promptPerM <= 25 && m.context >= 100_000))
          )
    const byProvider = new Map<string, typeof models>()
    for (const m of models) {
      const prov = m.id.split('/')[0]
      byProvider.set(prov, [...(byProvider.get(prov) ?? []), m])
    }
    let pick: typeof models = []
    if (kind === 'stt') {
      // cheapest audio models, max 2 per provider
      const perProv = new Map<string, number>()
      pick = [...models]
        .sort((a, b) => a.promptPerM - b.promptPerM)
        .filter((m) => {
          const prov = m.id.split('/')[0]
          const n = perProv.get(prov) ?? 0
          if (n >= 2) return false
          perProv.set(prov, n + 1)
          return true
        })
        .slice(0, 5)
    } else if (kind === 'scan') {
      // cheapest per provider, then the 4 cheapest globally
      for (const list of byProvider.values()) {
        pick.push([...list].sort((a, b) => a.promptPerM - b.promptPerM)[0])
      }
      pick = pick.sort((a, b) => a.promptPerM - b.promptPerM).slice(0, 4)
    } else {
      // flagship per provider (most expensive), the 4 strongest
      for (const list of byProvider.values()) {
        pick.push([...list].sort((a, b) => b.promptPerM - a.promptPerM)[0])
      }
      pick = pick.sort((a, b) => b.promptPerM - a.promptPerM).slice(0, 4)
    }
    // always offer the current model
    if (current && !pick.some((m) => m.id === current)) {
      const cur = models.find((m) => m.id === current)
      pick = [
        ...(cur
          ? [cur]
          : [{ id: current, promptPerM: 0, completionPerM: 0, context: 0, audioIn: false }]),
        ...pick
      ].slice(0, 5)
    }
    return pick
  }, [catalogModels, kind, current])

  return (
    <div className="flex flex-col gap-1.5" style={{ marginTop: 10 }}>
      {rows.map((m) => {
        const seld = m.id === current
        return (
          <div
            key={m.id}
            onClick={() => onPick(m.id)}
            className="flex cursor-pointer items-center gap-2.5"
            style={{
              padding: '7px 10px',
              border: `1px solid ${seld ? 'var(--ink)' : 'var(--hairline)'}`,
              background: seld ? 'var(--sheet)' : 'transparent'
            }}
          >
            <span
              className="flex flex-none items-center justify-center"
              style={{ width: 11, height: 11, border: '1.5px solid var(--ink)' }}
            >
              {seld && <span style={{ width: 5, height: 5, background: 'var(--ink)' }} />}
            </span>
            <span style={{ font: '500 var(--fs-xs) var(--mono)', color: 'var(--ink)' }}>
              {m.id}
            </span>
            <span
              className="flex-1"
              style={{
                font: '400 var(--fs-xs) var(--serif)',
                fontStyle: 'italic',
                color: 'var(--secondary)'
              }}
            >
              {m.context > 0 ? `${Math.round(m.context / 1000)}k context` : ''}
            </span>
            {m.promptPerM > 0 && (
              <span
                className="flex-none"
                style={{
                  font: '400 var(--fs-xs) var(--mono)',
                  color: 'var(--muted)',
                  border: '1px solid var(--hairline)',
                  padding: '0 5px'
                }}
              >
                ${m.promptPerM}/M
              </span>
            )}
          </div>
        )
      })}
      {catalog.isLoading && (
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>…</span>
      )}
      {/* Local only: the catalog never loads automatically — only on click */}
      {catalog.data?.skipped && (
        <div className="flex items-center gap-2">
          <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
            {t('modelListSkipped')}
          </span>
          <button
            type="button"
            className="text-btn"
            style={{ borderBottom: '1px solid var(--hairline)' }}
            onClick={() =>
              void invoke('ai:profileModels', {
                profileId: 'openrouter',
                manual: true,
                kind: 'chat'
              }).then((data) =>
                queryClient.setQueryData(['ai', 'profileModels', 'openrouter'], data)
              )
            }
          >
            {t('modelListLoad')}
          </button>
        </div>
      )}
      {kind !== 'stt' && <CustomModelRow onPick={onPick} />}
    </div>
  )
}

/** ZDR switch (M86): requests only to providers without prompt retention. */
function ZdrCard(): React.JSX.Element {
  const t = useT()
  const [on, setOn] = useState(true)
  useEffect(() => {
    void invoke('settings:get', { key: 'ai.zdrOnly' }).then((r) => setOn(r.value !== '0'))
  }, [])
  const toggle = (): void => {
    const next = !on
    setOn(next)
    void invoke('settings:set', { key: 'ai.zdrOnly', value: next ? '1' : '0' })
  }
  return (
    <>
      <div className="mlabel" style={{ color: 'var(--ac)' }}>
        {t('zdrHead')}
      </div>
      {/* Reuses the track look of the rules/reply-scope toggle */}
      <button
        type="button"
        className="reply-scope-toggle"
        onClick={toggle}
        aria-pressed={on}
        style={{ marginTop: 10 }}
      >
        <span className="reply-scope-toggle__label">{t('zdrLabel')}</span>
        <span className="reply-scope-toggle__track" aria-hidden="true">
          <span className="reply-scope-toggle__knob" />
        </span>
      </button>
      <div className="mmeta" style={{ marginTop: 8 }}>
        {t('zdrNote')}
      </div>
    </>
  )
}

// Window of the follow-up radar (design graphic 09: „Fenster 3–21 Tage")
const FOLLOWUP_MIN_DAYS = 3
const FOLLOWUP_MAX_DAYS = 21

/**
 * Threshold of the follow-up radar (followup.waitDays): after how many days
 * of silence a sent mail shows up under WARTET. The backend always read the
 * setting — here it finally gets its door.
 */
function FollowupRadarCard(): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const [days, setDays] = useState(3)

  useEffect(() => {
    void invoke('settings:get', { key: 'followup.waitDays' }).then((r) => {
      const parsed = Number(r.value ?? '3')
      if (Number.isFinite(parsed)) {
        setDays(Math.min(FOLLOWUP_MAX_DAYS, Math.max(FOLLOWUP_MIN_DAYS, Math.round(parsed))))
      }
    })
  }, [])

  const apply = (next: number): void => {
    const clamped = Math.min(FOLLOWUP_MAX_DAYS, Math.max(FOLLOWUP_MIN_DAYS, next))
    setDays(clamped)
    void invoke('settings:set', { key: 'followup.waitDays', value: String(clamped) }).then(() => {
      // The WARTET list uses the new threshold on the next radar scan
      void queryClient.invalidateQueries({ queryKey: ['followups'] })
    })
  }

  return (
    <>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="mlabel" style={{ color: 'var(--ac)' }}>
          {t('followupRadarHead')}
        </span>
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
          {t('followupRadarSub')}
        </span>
      </div>
      <div className="flex items-center gap-3" style={{ marginTop: 10 }}>
        <button
          type="button"
          className="followup-step"
          onClick={() => apply(days - 1)}
          disabled={days <= FOLLOWUP_MIN_DAYS}
          aria-label={t('followupFewer')}
        >
          −
        </button>
        <span style={{ font: '500 var(--fs-sm) var(--mono)', minWidth: 74, textAlign: 'center' }}>
          {t('followupDays', { n: days })}
        </span>
        <button
          type="button"
          className="followup-step"
          onClick={() => apply(days + 1)}
          disabled={days >= FOLLOWUP_MAX_DAYS}
          aria-label={t('followupMore')}
        >
          +
        </button>
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
          {t('followupWindowNote')}
        </span>
      </div>
    </>
  )
}

/**
 * Controls whether the owl creates found tasks automatically (tasks.autoCreate)
 * or only suggests them in the mail — then adopted via T.
 */
function TasksAutoCard(): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const [on, setOn] = useState(true)
  useEffect(() => {
    void invoke('settings:get', { key: 'tasks.autoCreate' }).then((r) => setOn(r.value !== '0'))
  }, [])
  const toggle = (): void => {
    const next = !on
    setOn(next)
    void invoke('settings:set', { key: 'tasks.autoCreate', value: next ? '1' : '0' }).then(() => {
      void queryClient.invalidateQueries({ queryKey: ['threads'] })
      void queryClient.invalidateQueries({ queryKey: ['tasks'] })
    })
  }
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="mlabel" style={{ color: 'var(--ac)' }}>
          {t('tasksAutoHead')}
        </span>
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
          {t('tasksAutoSub')}
        </span>
      </div>
      <div className="flex items-center gap-3" style={{ marginTop: 12 }}>
        <span onClick={toggle} className="flex cursor-pointer items-center gap-1.5">
          <span className="toggle-track" style={{ background: on ? 'var(--ink)' : 'transparent' }}>
            <span
              className="toggle-dot"
              style={{ background: on ? 'var(--paper)' : 'var(--ink)', marginLeft: on ? 12 : 0 }}
            />
          </span>
          <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--ink)' }}>
            {t('tasksAutoToggle')}
          </span>
        </span>
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
          {on ? t('tasksAutoNoteOn') : t('tasksAutoNoteOff')}
        </span>
      </div>
    </>
  )
}

export function IntelSheet(): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const { toastNow } = usePaper()
  const orStatus = useOrKeyStatus()
  const accounts = useAccounts()
  const [key, setKey] = useState('')

  // Auto-resume (Design 1b): if training was skipped during onboarding,
  // a key saved later catches it up — for every account without a
  // style profile. If a run fails, the profile stays empty and the VoiceCard
  // keeps offering RETRAIN — nothing is silently marked as done.
  const resumeStyleTraining = async (): Promise<void> => {
    for (const a of accounts.data ?? []) {
      const r = await invoke('settings:get', { key: `ai.styleProfile.${a.id}` })
      if (r.value) continue
      void invoke('ai:refreshStyle', { accountId: a.id })
        .then(({ ok }) => {
          if (ok) void queryClient.invalidateQueries({ queryKey: ['styleProfile', a.id] })
        })
        .catch(() => {})
    }
  }

  const saveKey = (): void => {
    const k = key.trim()
    if (!k.startsWith('sk-or-') || k.length <= 14) {
      toastNow(t('toastKeyInvalid'))
      return
    }
    void invoke('secrets:set', { key: 'openrouter.apiKey', value: k }).then(() => {
      setKey('')
      toastNow(t('toastKeySaved'))
      void queryClient.invalidateQueries({ queryKey: ['ai'] })
      void resumeStyleTraining()
    })
  }

  const profiles = useProfiles()
  const assignments = useTaskAssignments()

  // Choose a task's model: the profile stays, only the model changes
  const TASK_OF = { scan: 'triage', write: 'draft', stt: 'stt' } as const
  const pick = (kind: 'scan' | 'write' | 'stt') => (id: string) => {
    const task = TASK_OF[kind]
    const profileId = assignments.data?.[task].profileId ?? 'openrouter'
    void invoke('ai:tasks:set', { task, profileId, model: id }).then(() => {
      const model = id.split('/')[1] ?? id
      toastNow(
        kind === 'scan'
          ? t('toastScanModel', { model })
          : kind === 'write'
            ? t('toastWriteModel', { model })
            : t('toastSttModel', { model })
      )
      void queryClient.invalidateQueries({ queryKey: ['ai'] })
    })
  }

  /** Model choice per profile: OpenRouter curated, custom profiles from /models. */
  const renderModels = (kind: 'scan' | 'write' | 'stt'): React.JSX.Element | null => {
    const task: AiTaskName = TASK_OF[kind]
    const a = assignments.data?.[task]
    if (!a) return null
    if (a.profileId === 'apple') {
      return (
        <div className="mmeta" style={{ marginTop: 8 }}>
          {kind === 'stt' ? t('taskAppleNote') : t('fmCloudDimmed')}
        </div>
      )
    }
    const profile = profiles.data?.find((p) => p.id === a.profileId)
    if (!profile) return null
    if (profile.preset === 'openrouter') {
      return <ModelList kind={kind} current={a.model} onPick={pick(kind)} />
    }
    return (
      <ProfileModelPicker task={task} profile={profile} current={a.model} onPick={pick(kind)} />
    )
  }

  return (
    <SheetShell title={t('intelligence')} sub={t('intelSub')}>
      <div className="ink-card" style={{ padding: 14, marginTop: 16 }}>
        <div className="mlabel" style={{ color: 'var(--ac)' }}>
          {t('orKeyHead')}
        </div>
        <div className="flex gap-2" style={{ marginTop: 10 }}>
          <input
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') saveKey()
              e.stopPropagation()
            }}
            type="password"
            placeholder="sk-or-v1-…"
            className="paper-input flex-1"
          />
          <span
            onClick={saveKey}
            className="cursor-pointer"
            style={{
              font: '500 var(--fs-xs) var(--mono)',
              color: 'var(--paper)',
              background: 'var(--ink)',
              padding: '6px 14px'
            }}
          >
            {t('save')}
          </span>
        </div>
        <div
          className="mmeta"
          style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 6 }}
        >
          {/* Without a key the owl sleeps — it wakes up on save */}
          <OwlGlyph
            pose={orStatus.data?.hasKey ? 'awake' : 'asleep'}
            size={15}
            color="var(--muted)"
          />
          {orStatus.data?.hasKey ? t('orSaved') : t('orNoKey')}
        </div>
      </div>

      <div className="ink-card" style={{ padding: 14, marginTop: 12 }}>
        <ZdrCard />
      </div>

      <div className="ink-card" style={{ padding: 14, marginTop: 12 }}>
        <LocalOnlyCard />
      </div>

      <div className="ink-card" style={{ padding: 14, marginTop: 12 }}>
        <ProvidersCard />
      </div>

      <div className="ink-card" style={{ padding: 14, marginTop: 12 }}>
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="mlabel" style={{ color: 'var(--ac)' }}>
            {t('modelScan')}
          </span>
          <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
            {t('modelScanSub')}
          </span>
        </div>
        <TaskProviderPicker task="triage" />
        {renderModels('scan')}
      </div>

      <div className="ink-card" style={{ padding: 14, marginTop: 12 }}>
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="mlabel" style={{ color: 'var(--ac)' }}>
            {t('modelWrite')}
          </span>
          <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
            {t('modelWriteSub')}
          </span>
        </div>
        <TaskProviderPicker task="draft" />
        {renderModels('write')}
      </div>

      <div className="ink-card" style={{ padding: 14, marginTop: 12 }}>
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="mlabel" style={{ color: 'var(--ac)' }}>
            {t('modelStt')}
          </span>
          <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
            {t('modelSttSub')}
          </span>
        </div>
        <TaskProviderPicker task="stt" />
        {renderModels('stt')}
      </div>

      <div className="ink-card" style={{ padding: 14, marginTop: 12 }}>
        <DecisionCard />
      </div>

      <div className="ink-card" style={{ padding: 14, marginTop: 12 }}>
        <OnDemandCard />
      </div>

      <div className="ink-card" style={{ padding: 14, marginTop: 12 }}>
        <TasksAutoCard />
      </div>

      <div className="ink-card" style={{ padding: 14, marginTop: 12 }}>
        <DraftCalendarToggle />
      </div>

      <div className="ink-card" style={{ padding: 14, marginTop: 12 }}>
        <LocalThinkingToggle />
      </div>

      <div className="ink-card" style={{ padding: 14, marginTop: 12 }}>
        <FollowupRadarCard />
      </div>

      <div className="ink-card" style={{ padding: 14, marginTop: 12 }}>
        <RulesSection />
      </div>

      <div
        style={{
          font: '400 var(--fs-xs)/1.6 var(--serif)',
          fontStyle: 'italic',
          color: 'var(--faint)',
          marginTop: 14
        }}
      >
        {t('intelFootnote')}
      </div>
    </SheetShell>
  )
}
