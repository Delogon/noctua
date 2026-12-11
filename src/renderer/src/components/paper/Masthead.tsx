import { railOpen, usePaper } from '@renderer/stores/paper'
import { useOwl } from '@renderer/stores/owl'
import { useI18n, useT, mastheadDate } from '@renderer/lib/i18n'
import { useMboxCounts } from '@renderer/queries/threads'
import { useFollowups } from '@renderer/queries/followups'
import { useTasks } from '@renderer/queries/tasks'
import { useLocalOnly } from '@renderer/queries/intel'
import { ThemeToggle } from './ThemeToggle'

function NavItem({
  label,
  count,
  kbd,
  active,
  onClick
}: {
  label: string
  count?: number
  kbd: string
  active: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className="masthead-nav-item"
      data-active={active}
      aria-current={active ? 'page' : undefined}
    >
      {label}
      {count !== undefined ? ` ${count}` : ''}
      <kbd>{kbd}</kbd>
    </button>
  )
}

function PanelIcon({
  side,
  active,
  onClick,
  label
}: {
  side: 'left' | 'right'
  active: boolean
  onClick: () => void
  label: string
}): React.JSX.Element {
  const fillX = side === 'left' ? 2.5 : 10.5
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className="masthead-panel-toggle"
      data-active={active}
    >
      <svg width="17" height="14" viewBox="0 0 17 14" aria-hidden="true">
        <rect
          x="1"
          y="1"
          width="15"
          height="12"
          fill="none"
          stroke="var(--ink)"
          strokeWidth="1.4"
        />
        <rect x={fillX} y="2.5" width="4" height="9" fill="var(--ink)" />
      </svg>
    </button>
  )
}

export function Masthead(): React.JSX.Element {
  const t = useT()
  const lang = useI18n((s) => s.lang)
  const view = usePaper((s) => s.view)
  const setView = usePaper((s) => s.setView)
  const setSetSel = usePaper((s) => s.setSetSel)
  const showList = usePaper((s) => s.showList)
  const toggleList = usePaper((s) => s.toggleList)
  const toggleRail = usePaper((s) => s.toggleRail)
  const showRail = usePaper(railOpen)
  const localOnly = useLocalOnly().data === true
  const counts = useMboxCounts(null)
  const followups = useFollowups()
  const tasks = useTasks('open')

  return (
    <header
      className="titlebar-drag flex flex-none items-center gap-4 border-b border-ink"
      style={{ padding: '16px 26px 12px 96px' }}
    >
      <h1
        style={{
          margin: 0,
          font: '500 var(--fs-2xl) var(--serif)',
          fontStyle: 'italic',
          letterSpacing: 0
        }}
      >
        Noctua
      </h1>
      <div className="mmeta" style={{ letterSpacing: 0 }}>
        {mastheadDate(lang)}
      </div>
      {/* "Local only" is on: clearly visible, click leads to the toggle */}
      {localOnly && (
        <button
          type="button"
          className="titlebar-no-drag localonly-badge"
          title={t('localOnlyBadgeTip')}
          onClick={() => {
            setSetSel('intel')
            setView('settings')
          }}
        >
          <span aria-hidden="true" className="localonly-badge__dot" />
          {t('localOnlyBadge')}
        </button>
      )}
      <nav
        className="titlebar-no-drag ml-auto flex items-center gap-3.5"
        aria-label={t('classicAppsAria')}
        style={{ font: '400 var(--fs-md) var(--serif)' }}
      >
        <NavItem
          label={t('mastheadSearch')}
          kbd="/"
          active={view === 'chat'}
          onClick={() => {
            // SEARCH is the only entry point to the Owl view (Tim's decision:
            // no separate OWL item, no ⌘5) — focus the field directly
            setView('chat')
            useOwl.getState().requestFocus()
          }}
        />
        {/* Quiet pointer entry for the composer (Design 3f) — the same
            action as ⌘N in the filing menu, no button box of its own */}
        <NavItem
          label={t('navCompose')}
          kbd="⌘N"
          active={view === 'compose'}
          onClick={() => setView('compose')}
        />
        <NavItem
          label={t('navInbox')}
          count={counts.data?.inbox ?? 0}
          kbd="⌘1"
          active={view === 'inbox'}
          onClick={() => setView('inbox')}
        />
        <NavItem
          label={t('navWaiting')}
          count={followups.data?.length ?? 0}
          kbd="⌘2"
          active={view === 'waiting'}
          onClick={() => setView('waiting')}
        />
        <NavItem
          label={t('navTasks')}
          count={tasks.data?.tasks.length ?? 0}
          kbd="⌘3"
          active={view === 'tasks'}
          onClick={() => setView('tasks')}
        />
        <NavItem
          label={t('navCalendar')}
          kbd="⌘4"
          active={view === 'calendar'}
          onClick={() => setView('calendar')}
        />
        <NavItem
          label={t('navSettings')}
          kbd="⌘,"
          active={view === 'settings'}
          onClick={() => setView('settings')}
        />
        <span className="flex items-center gap-2" style={{ marginLeft: 2 }}>
          <PanelIcon
            side="left"
            active={showList}
            onClick={toggleList}
            label={t('toggleListLabel')}
          />
          <PanelIcon
            side="right"
            active={showRail}
            onClick={toggleRail}
            label={t('toggleRailLabel')}
          />
          <ThemeToggle className="masthead-theme-toggle" />
        </span>
      </nav>
    </header>
  )
}
