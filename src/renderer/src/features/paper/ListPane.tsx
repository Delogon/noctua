import { usePaper } from '@renderer/stores/paper'
import { useT } from '@renderer/lib/i18n'
import { OwlConversationsPane } from '@renderer/features/owl/OwlConversationsPane'
import { useOwl } from '@renderer/stores/owl'
import { CalendarSidebar } from '@renderer/features/calendar/CalendarSidebar'
import { InboxList } from './list/InboxList'
import { WaitingList } from './list/WaitingList'
import { TasksList } from './list/TasksList'
import { SettingsList } from './list/SettingsList'

export function ListPane(): React.JSX.Element {
  const t = useT()
  // Scoped subscriptions: this column hosts the mail list, so a full-store
  // subscription would re-render every visible row on any unrelated change.
  const view = usePaper((s) => s.view)
  // Footer hints show only keys that work (setting keyboard.singleKeys, E3)
  const singleKeys = usePaper((s) => s.singleKeys)
  const helpKey = singleKeys ? '?' : '⌘/'

  return (
    <div className="flex min-h-0 w-full min-w-0 flex-col border-r border-ink">
      {(view === 'inbox' || view === 'compose') && <InboxList />}
      {view === 'waiting' && <WaitingList />}
      {view === 'tasks' && <TasksList />}
      {view === 'calendar' && <CalendarSidebar />}
      {view === 'chat' && <OwlConversationsPane />}
      {view === 'settings' && <SettingsList />}
      <div
        className="key-hints flex flex-none flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-ink"
        style={{
          padding: '10px 18px',
          font: '400 var(--fs-xs) var(--mono)',
          color: 'var(--muted)'
        }}
      >
        {view === 'calendar' ? (
          <>
            <span>
              <span style={{ color: 'var(--ink)' }}>d/w/m</span> {t('cvKeyView')}
            </span>
            <span>
              <span style={{ color: 'var(--ink)' }}>t</span> {t('cvKeyToday')}
            </span>
            <span>
              <span style={{ color: 'var(--ink)' }}>n</span> {t('cvKeyNew')}
            </span>
            <span>
              <span style={{ color: 'var(--ink)' }}>?</span> {t('keyKeys')}
            </span>
          </>
        ) : view === 'chat' ? (
          <>
            <span>
              <span style={{ color: 'var(--ink)' }}>j/k</span> {t('keyMove')}
            </span>
            <span>
              <span style={{ color: 'var(--ink)' }}>↵</span> {t('owlKeyOpen')}
            </span>
            <button
              type="button"
              className="owl-key-btn"
              onClick={() => {
                // The column's NEW-QUESTION affordance: clears the sheet, focuses the field
                useOwl.getState().newQuestion()
                useOwl.getState().requestFocus()
              }}
            >
              {singleKeys && <span style={{ color: 'var(--ink)' }}>n</span>} {t('owlKeyNew')}
            </button>
            <span>
              <span style={{ color: 'var(--ink)' }}>{helpKey}</span> {t('keyKeys')}
            </span>
          </>
        ) : view !== 'inbox' && view !== 'compose' ? (
          // Outside the mail views only the keys that work here (audit B7)
          <>
            <span>
              <span style={{ color: 'var(--ink)' }}>j/k</span> {t('keyMove')}
            </span>
            <span>
              <span style={{ color: 'var(--ink)' }}>?</span> {t('keyKeys')}
            </span>
          </>
        ) : (
          <>
            <span>
              <span style={{ color: 'var(--ink)' }}>{singleKeys ? 'j/k' : '↑/↓'}</span>{' '}
              {t('keyMove')}
            </span>
            {singleKeys && (
              <span>
                <span style={{ color: 'var(--ink)' }}>e</span> {t('keyFile')}
              </span>
            )}
            <span>
              <span style={{ color: 'var(--ink)' }}>⌘D</span> {t('keyDictate')}
            </span>
            {singleKeys && (
              <span>
                <span style={{ color: 'var(--ink)' }}>i</span> {t('keyNeedsYou')}
              </span>
            )}
            <span>
              <span style={{ color: 'var(--ink)' }}>{helpKey}</span> {t('keyKeys')}
            </span>
          </>
        )}
      </div>
    </div>
  )
}
