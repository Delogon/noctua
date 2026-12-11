import { useEffect, useRef, useState } from 'react'
import { invoke } from '@renderer/lib/ipc'
import { useT } from '@renderer/lib/i18n'
import { usePaper } from '@renderer/stores/paper'
import { priorityTickTone } from '@renderer/features/paper/priority'

/** 5a: rank tick at the start of the row — rank 5 accent (rings), rank 4 ink. */
export function PriorityTick({
  aiPriority
}: {
  aiPriority: number | null
}): React.JSX.Element | null {
  const t = useT()
  const tone = priorityTickTone(aiPriority)
  if (!tone) return null
  const label = tone === 'accent' ? t('prioAria5') : t('prioAria4')
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      style={{
        width: 3,
        height: 13,
        background: tone === 'accent' ? 'var(--ac)' : 'var(--ink)',
        flex: 'none',
        alignSelf: 'center'
      }}
    />
  )
}

export function Header({
  left,
  right
}: {
  left: string
  right?: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className="mlabel flex flex-none items-center border-b border-hairline"
      style={{ padding: '9px 18px 7px', color: 'var(--muted)' }}
    >
      <span className="flex-1">{left}</span>
      {right && <div className="flex-none">{right}</div>}
    </div>
  )
}

export function Empty({ line, sub }: { line: string; sub: string }): React.JSX.Element {
  return (
    <div style={{ padding: '48px 24px', textAlign: 'center' }}>
      <div
        style={{
          font: '400 var(--fs-lg) var(--serif)',
          fontStyle: 'italic',
          color: 'var(--secondary)'
        }}
      >
        {line}
      </div>
      <div className="mmeta" style={{ color: 'var(--faint)', marginTop: 8 }}>
        {sub}
      </div>
    </div>
  )
}

/**
 * Manual refresh: syncs all accounts with the server immediately. The INBOX
 * arrives live via IDLE anyway — the button exists mainly for folders on the
 * 10-minute poll (spam!). The spin is click feedback; new mails arrive
 * asynchronously via messages:changed.
 */
export function RefreshButton(): React.JSX.Element {
  const t = useT()
  const [spinning, setSpinning] = useState(false)
  const timerRef = useRef<number>(undefined)
  useEffect(() => () => window.clearTimeout(timerRef.current), [])

  const refresh = (): void => {
    void invoke('sync:trigger', undefined).catch(() => {})
    setSpinning(true)
    window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setSpinning(false), 2500)
  }

  return (
    <button
      type="button"
      className="mailbox-refresh"
      data-spinning={spinning}
      onClick={refresh}
      title={t('refreshTitle')}
      aria-label={t('refreshTitle')}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M13.65 8a5.65 5.65 0 1 1-1.66-4" />
        <path d="M13.99 1.35v2.9h-2.9" />
      </svg>
    </button>
  )
}

/** Toggle of the folder view (setting mail.showFolders) next to the refresh. */
export function FoldersToggle(): React.JSX.Element {
  const t = useT()
  const showFolders = usePaper((s) => s.showFolders)
  const setShowFolders = usePaper((s) => s.setShowFolders)
  return (
    <button
      type="button"
      className="mailbox-refresh"
      aria-pressed={showFolders}
      data-active={showFolders}
      onClick={() => setShowFolders(!showFolders)}
      title={t('foldersToggleAria')}
      aria-label={t('foldersToggleAria')}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M1.75 3.25h4.5l1.5 1.5h6.5v8h-12.5z" />
      </svg>
    </button>
  )
}

/** Interval-driven loading dots (the theme disables CSS keyframes). */
export function SendingDots(): React.JSX.Element {
  const [dots, setDots] = useState('…')
  useEffect(() => {
    const iv = setInterval(() => setDots((d) => (d.length >= 3 ? '.' : d + '.')), 320)
    return () => clearInterval(iv)
  }, [])
  return <>{dots}</>
}
