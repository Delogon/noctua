import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invoke } from '@renderer/lib/ipc'
import { useAccounts } from '@renderer/queries/accounts'
import { usePaper } from '@renderer/stores/paper'
import { useT } from '@renderer/lib/i18n'
import { useStyleMeta, useStyleProfile } from '@renderer/features/paper/useVoiceTag'
import {
  cleanIpcError,
  freshnessOf,
  relearnFailureKey
} from '@renderer/features/paper/account-states'
import type { AccountSummary } from '@shared/types'
import { SheetShell } from './SheetShell'

function VoiceCard({ account }: { account: AccountSummary }): React.JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const profile = useStyleProfile(account.id)
  const meta = useStyleMeta(account.id)
  const { toastNow } = usePaper()
  const [training, setTraining] = useState(false)
  const [pct, setPct] = useState(0)
  // Honestly failed retraining (Design 3e): real error text, no 100 %
  const [failure, setFailure] = useState<string | null>(null)
  const [learn, setLearn] = useState(true)
  const [rules, setRules] = useState('')
  const [rulesFlash, setRulesFlash] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const [previewing, setPreviewing] = useState(false)
  // Instructions: latest state + last saved state — for blur save
  // AND the unmount flush (no lost changes, Design 3e)
  const latestRules = useRef('')
  const savedRules = useRef('')

  useEffect(() => {
    void invoke('settings:get', { key: `ai.style.learn.${account.id}` }).then((r) =>
      setLearn(r.value !== '0')
    )
    void invoke('settings:get', { key: `ai.styleInstructions.${account.id}` }).then((r) => {
      const value = r.value ?? ''
      latestRules.current = value
      savedRules.current = value.trim()
      setRules(value)
    })
  }, [account.id])

  const saveRules = (): void => {
    const value = latestRules.current.trim()
    if (value === savedRules.current) return
    void invoke('settings:set', { key: `ai.styleInstructions.${account.id}`, value }).then(() => {
      savedRules.current = value
      setRulesFlash(true)
      setTimeout(() => setRulesFlash(false), 1800)
    })
  }

  // Unmount flush: switching sheets mid-typing loses nothing (Design 3e)
  useEffect(() => {
    return () => {
      const value = latestRules.current.trim()
      if (value !== savedRules.current) {
        void invoke('settings:set', { key: `ai.styleInstructions.${account.id}`, value })
      }
    }
  }, [account.id])

  useEffect(() => {
    if (!training) return
    const iv = setInterval(() => setPct((p) => Math.min(96, p + 4)), 120)
    return () => clearInterval(iv)
  }, [training])

  const retrain = (): void => {
    if (training) return
    setTraining(true)
    setFailure(null)
    setPct(0)
    void invoke('ai:refreshStyle', { accountId: account.id })
      .then(({ ok, reason }) => {
        if (ok) {
          setPct(100)
          toastNow(t('toastVoiceRefreshed'))
          void queryClient.invalidateQueries({ queryKey: ['styleProfile', account.id] })
          void queryClient.invalidateQueries({ queryKey: ['styleMeta', account.id] })
          setTimeout(() => {
            setTraining(false)
            setPct(0)
          }, 300)
          return
        }
        // ok:false: the drafting task is blocked (for whichever provider it
        // uses) or there is no corpus — freeze the bar, state main's reason
        // inline, offer RETRY. Never silently 100 % (Design 3e / M53).
        setFailure(t(relearnFailureKey(reason)))
        setTraining(false)
      })
      .catch((err) => {
        setFailure(cleanIpcError(err instanceof Error ? err.message : String(err)))
        setTraining(false)
      })
  }

  const runPreview = (): void => {
    if (previewing) return
    setPreviewing(true)
    setPreview(null)
    void invoke('ai:stylePreview', { accountId: account.id })
      .then(({ text }) => setPreview(text))
      .catch((err) => toastNow(err instanceof Error ? err.message : String(err)))
      .finally(() => setPreviewing(false))
  }

  const toggleLearn = (): void => {
    const next = !learn
    setLearn(next)
    void invoke('settings:set', { key: `ai.style.learn.${account.id}`, value: next ? '1' : '0' })
  }

  const traits = [
    ...(profile?.style_notes ?? []),
    profile?.formality ?? null,
    (profile?.languages ?? []).join('/')
  ].filter((x): x is string => !!x && x.length > 0)
  const sample = profile?.closings?.[0] ?? profile?.greetings?.[0] ?? null

  return (
    <div className="ink-card" style={{ padding: '13px 15px' }}>
      <div className="flex items-baseline gap-2">
        <span style={{ font: '500 var(--fs-sm) var(--serif)' }}>{account.accountName}</span>
        <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--muted)' }}>
          {account.email}
        </span>
        <span
          className="ml-auto"
          style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--muted)' }}
        >
          {meta
            ? `${t('replies', { n: meta.replies.toLocaleString('de-DE') })} · ${freshnessLabel(t, meta.updatedAt)}`
            : t('mailCount', { n: account.messageCount.toLocaleString('de-DE') })}
        </span>
      </div>
      <div className="flex flex-wrap gap-[5px]" style={{ marginTop: 9 }}>
        {traits.length > 0 ? (
          traits.slice(0, 5).map((tr, i) => (
            <span
              key={i}
              style={{
                font: '400 var(--fs-xs) var(--mono)',
                color: 'var(--secondary)',
                border: '1px solid var(--hairline)',
                padding: '1px 6px'
              }}
            >
              {tr}
            </span>
          ))
        ) : (
          <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
            {t('noProfileYet')}
          </span>
        )}
      </div>
      {sample && (
        <div
          style={{
            font: '400 var(--fs-sm) var(--serif)',
            fontStyle: 'italic',
            color: 'var(--secondary)',
            marginTop: 9
          }}
        >
          “{sample}”
        </div>
      )}
      {(training || failure !== null) && (
        // On failure the bar freezes — the interval stops with training
        <div style={{ height: 4, background: 'var(--hairline-light)', marginTop: 11 }}>
          <div
            style={{
              height: 4,
              background: 'var(--ac)',
              width: `${pct}%`,
              transition: 'width .12s linear'
            }}
          />
        </div>
      )}
      {failure !== null && (
        <div className="flex items-center gap-2.5" style={{ marginTop: 8 }}>
          <span style={{ font: '500 var(--fs-xs) var(--mono)', color: 'var(--ac)' }}>
            {t('obFailed')} {failure}
          </span>
          <button
            type="button"
            onClick={retrain}
            className="btn-bare ml-auto flex-none"
            style={{
              font: '500 var(--fs-xs) var(--mono)',
              letterSpacing: 0,
              border: '1px solid var(--ink)',
              color: 'var(--ink)',
              padding: '4px 10px'
            }}
          >
            {t('obRetry')}
          </button>
        </div>
      )}
      <div style={{ marginTop: 11 }}>
        <div className="mlabel" style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}>
          {t('voiceRulesLabel')}
        </div>
        <textarea
          value={rules}
          onChange={(e) => {
            latestRules.current = e.target.value
            setRules(e.target.value)
          }}
          onBlur={saveRules}
          onKeyDown={(e) => e.stopPropagation()}
          rows={2}
          placeholder={t('voiceRulesPh')}
          className="paper-input"
          style={{ marginTop: 5, font: '400 var(--fs-xs) var(--mono)', resize: 'vertical' }}
        />
        {rulesFlash && (
          <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--ac)' }}>
            {t('voiceRulesSaved')}
          </span>
        )}
      </div>
      {preview && (
        <div style={{ borderTop: '1px solid var(--hairline-light)', marginTop: 10, paddingTop: 9 }}>
          <div className="mlabel" style={{ fontSize: 'var(--fs-xs)', color: 'var(--ac)' }}>
            {t('previewLabel')}
          </div>
          {preview.split('\n').map((line, i) => (
            <div
              key={i}
              style={{
                font: '400 var(--fs-sm)/1.6 var(--serif)',
                fontStyle: 'italic',
                color: 'var(--secondary)',
                minHeight: 6
              }}
            >
              {line}
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center gap-3" style={{ marginTop: 11 }}>
        <button
          type="button"
          onClick={toggleLearn}
          aria-pressed={learn}
          className="btn-bare flex items-center gap-1.5"
        >
          <span
            className="toggle-track"
            style={{ background: learn ? 'var(--ink)' : 'transparent' }}
          >
            <span
              className="toggle-dot"
              style={{
                background: learn ? 'var(--paper)' : 'var(--ink)',
                marginLeft: learn ? 12 : 0
              }}
            />
          </span>
          <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--muted)' }}>
            {t('learnFromSends')}
          </span>
        </button>
        <button
          type="button"
          onClick={runPreview}
          className="ghost-btn ml-auto"
          style={{ color: 'var(--ac)', borderColor: 'var(--ac)' }}
        >
          {previewing ? t('previewRunning') : t('previewBtn')}
        </button>
        <button
          type="button"
          onClick={retrain}
          className="ghost-btn"
          style={{ color: 'var(--ink)', borderColor: 'var(--ink)' }}
        >
          {training ? t('reading') : t('retrain')}
        </button>
      </div>
    </div>
  )
}

/** Freshness text of the voice card: „updated today / yesterday / {n} days ago". */
function freshnessLabel(t: ReturnType<typeof useT>, updatedAt: number): string {
  const fresh = freshnessOf(updatedAt, Date.now())
  if (fresh.kind === 'today') return t('updatedToday')
  if (fresh.kind === 'yesterday') return t('updatedYesterday')
  return t('updatedDaysAgo', { n: fresh.days })
}

export function StyleSheetView(): React.JSX.Element {
  const t = useT()
  const accounts = useAccounts()
  return (
    <SheetShell title={t('yourStyleHead')} sub={t('styleSub')}>
      <div
        style={{
          font: '400 var(--fs-base)/1.75 var(--serif)',
          color: 'var(--body-text)',
          marginTop: 14,
          maxWidth: 640
        }}
      >
        {t('styleIntro')}
      </div>
      <div className="flex flex-col gap-2.5" style={{ marginTop: 16, maxWidth: 640 }}>
        {(accounts.data ?? []).map((a) => (
          <VoiceCard key={a.id} account={a} />
        ))}
      </div>
      <div
        className="flex items-center gap-2.5"
        style={{
          border: '1px solid var(--hairline)',
          padding: '10px 12px',
          marginTop: 14,
          maxWidth: 640,
          boxSizing: 'border-box'
        }}
      >
        <span className="mlabel flex-none" style={{ color: 'var(--ac)' }}>
          {t('tryIt')}
        </span>
        <span
          style={{
            font: '400 var(--fs-md) var(--serif)',
            fontStyle: 'italic',
            color: 'var(--secondary)'
          }}
        >
          {t('tryItLine')
            .split('{v}')
            .map((part, i) => (
              <span key={i}>
                {i === 1 && <b style={{ fontStyle: 'normal' }}>v</b>}
                {part}
              </span>
            ))}
        </span>
      </div>
      <div
        style={{
          font: '400 var(--fs-xs)/1.6 var(--serif)',
          fontStyle: 'italic',
          color: 'var(--faint)',
          marginTop: 14
        }}
      >
        {t('styleFootnote')}
      </div>
    </SheetShell>
  )
}
