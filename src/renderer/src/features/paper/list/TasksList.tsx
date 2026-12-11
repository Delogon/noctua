import { useEffect, useRef, useState } from 'react'
import { TaskSyncGlyph } from '@renderer/features/paper/TaskSyncGlyph'
import { useTasks } from '@renderer/queries/tasks'
import { usePaper } from '@renderer/stores/paper'
import { useT } from '@renderer/lib/i18n'
import { invoke } from '@renderer/lib/ipc'
import { usePopoverPlacement } from '@renderer/lib/popover-placement'
import {
  taskIdAfterCompletion,
  taskIdAfterVisibilityChange,
  visibleTaskRows
} from '@renderer/features/paper/task-navigation'
import { Empty, Header } from './ListChrome'
import { nextSelectionIndex, usePaperMove, useScrollToSelected } from './list-helpers'

function TaskStatusFilter({
  openCount,
  completedCount,
  showOpen,
  showCompleted,
  onShowOpenChange,
  onShowCompletedChange
}: {
  openCount: number
  completedCount: number
  showOpen: boolean
  showCompleted: boolean
  onShowOpenChange: (show: boolean) => void
  onShowCompletedChange: (show: boolean) => void
}): React.JSX.Element {
  const t = useT()
  const [popoverOpen, setPopoverOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = usePopoverPlacement(popoverOpen)
  const stateLabel =
    showOpen && showCompleted
      ? t('tasksFilterAll')
      : showOpen
        ? t('tasksFilterOpen')
        : showCompleted
          ? t('tasksFilterCompleted')
          : t('tasksFilterNone')

  useEffect(() => {
    if (!popoverOpen) return

    const closeOutside = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setPopoverOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      setPopoverOpen(false)
      triggerRef.current?.focus()
    }

    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [popoverOpen])

  return (
    <div ref={rootRef} className="list-filter-control">
      <span className="list-filter-label">{t('tasksFilterStatus')}</span>
      <span className="list-filter-value">{stateLabel}</span>
      <button
        ref={triggerRef}
        type="button"
        className="list-filter-trigger"
        data-active={!(showOpen && showCompleted)}
        data-open={popoverOpen}
        aria-label={t('tasksFilterAria', { state: stateLabel })}
        aria-haspopup="dialog"
        aria-expanded={popoverOpen}
        aria-controls="task-status-filter-popover"
        onClick={() => setPopoverOpen((open) => !open)}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 3h12L9.5 8.1v3.6l-3 1.3V8.1L2 3Z" />
        </svg>
      </button>

      {popoverOpen && (
        <div
          ref={popoverRef}
          popover="manual"
          id="task-status-filter-popover"
          className="list-filter-popover"
          role="dialog"
          aria-label={t('tasksFilterAria', { state: stateLabel })}
        >
          <fieldset>
            <legend>{t('tasksFilterStatus')}</legend>
            <label className="list-filter-option" htmlFor="task-filter-open">
              <input
                id="task-filter-open"
                type="checkbox"
                checked={showOpen}
                disabled={openCount === 0 && !showOpen}
                onChange={(event) => onShowOpenChange(event.target.checked)}
              />
              <span className="list-filter-check" aria-hidden="true" />
              <span>{t('tasksFilterOpen')}</span>
              <span className="list-filter-count">{openCount}</span>
            </label>
            <label className="list-filter-option" htmlFor="task-filter-completed">
              <input
                id="task-filter-completed"
                type="checkbox"
                checked={showCompleted}
                disabled={completedCount === 0 && !showCompleted}
                onChange={(event) => onShowCompletedChange(event.target.checked)}
              />
              <span className="list-filter-check" aria-hidden="true" />
              <span>{t('tasksFilterCompleted')}</span>
              <span className="list-filter-count">{completedCount}</span>
            </label>
          </fieldset>
          <div className="list-filter-hint">{t('tasksSub')}</div>
        </div>
      )}
    </div>
  )
}

export function TasksList(): React.JSX.Element {
  const t = useT()
  const openTasks = useTasks('open')
  const doneTasks = useTasks('done')
  const selTaskId = usePaper((s) => s.selTaskId)
  const setSelTaskId = usePaper((s) => s.setSelTaskId)
  const showOpenTasks = usePaper((s) => s.showOpenTasks)
  const setShowOpenTasks = usePaper((s) => s.setShowOpenTasks)
  const showCompletedTasks = usePaper((s) => s.showCompletedTasks)
  const setShowCompletedTasks = usePaper((s) => s.setShowCompletedTasks)
  const toastNow = usePaper((s) => s.toastNow)
  const openRows = openTasks.data?.tasks ?? []
  const completedRows = doneTasks.data?.tasks ?? []
  const completedCount = completedRows.filter((task) => task.status === 'done').length
  const visibility = { open: showOpenTasks, done: showCompletedTasks }
  const all = visibleTaskRows(openRows, completedRows, visibility)
  const sel = all.find((x) => x.id === selTaskId) ?? all[0]
  const listRef = useScrollToSelected(selTaskId)

  usePaperMove((dir) => {
    const st = usePaper.getState()
    if (st.view !== 'tasks') return
    const list = visibleTaskRows(openTasks.data?.tasks ?? [], doneTasks.data?.tasks ?? [], {
      open: st.showOpenTasks,
      done: st.showCompletedTasks
    })
    const cur = list.findIndex((r) => r.id === st.selTaskId)
    const idx = nextSelectionIndex(cur, dir, list.length)
    if (idx >= 0) st.setSelTaskId(list[idx].id)
  })

  const toggle = (id: number, status: string): void => {
    // The change may remove the task from the filtered list — then the
    // selection moves on to the visible neighbor.
    const becomesDone = status !== 'done'
    const willDisappear = becomesDone ? !showCompletedTasks : !showOpenTasks
    const shouldReconcileSelection = willDisappear && sel?.id === id
    const nextTaskId = shouldReconcileSelection
      ? taskIdAfterCompletion(becomesDone ? openRows : all, id)
      : null
    const selectionAtStart = usePaper.getState().selTaskId

    void invoke('tasks:update', { id, status: status === 'done' ? 'open' : 'done' })
      .then(() => {
        if (shouldReconcileSelection && usePaper.getState().selTaskId === selectionAtStart) {
          setSelTaskId(nextTaskId)
        }
      })
      .catch(() => toastNow(t('toastTaskUpdateFailed')))
  }
  const setStatusVisibility = (next: { open: boolean; done: boolean }): void => {
    const nextRows = visibleTaskRows(openRows, completedRows, next)
    setSelTaskId(taskIdAfterVisibilityChange(nextRows, selTaskId))
    setShowOpenTasks(next.open)
    setShowCompletedTasks(next.done)
  }
  const nothingSelected = !showOpenTasks && !showCompletedTasks
  const onlyHiddenCompletedTasks =
    showOpenTasks && !showCompletedTasks && openRows.length === 0 && completedCount > 0

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header
        left={t('tasksHead')}
        right={
          <TaskStatusFilter
            openCount={openRows.length}
            completedCount={completedCount}
            showOpen={showOpenTasks}
            showCompleted={showCompletedTasks}
            onShowOpenChange={(show) =>
              setStatusVisibility({ open: show, done: showCompletedTasks })
            }
            onShowCompletedChange={(show) =>
              setStatusVisibility({ open: showOpenTasks, done: show })
            }
          />
        }
      />
      <div id="tasks-list-rows" ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
        {all.map((task) => {
          const done = task.status === 'done'
          return (
            <div
              key={task.id}
              className="list-row"
              style={{ padding: '11px 18px' }}
              data-selected={sel?.id === task.id}
              onClick={() => setSelTaskId(task.id)}
            >
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  className="checkbox-square"
                  aria-pressed={done}
                  aria-label={done ? t('spaceReopen') : t('spaceDone')}
                  onClick={(e) => {
                    e.stopPropagation()
                    toggle(task.id, task.status)
                  }}
                >
                  {done && <div style={{ width: 6, height: 6, background: 'var(--ink)' }} />}
                </button>
                <span
                  className="min-w-0 flex-1 truncate"
                  style={{
                    font: '400 var(--fs-md) var(--serif)',
                    ...(done
                      ? { textDecoration: 'line-through', color: 'var(--faint)' }
                      : { color: 'var(--ink)' })
                  }}
                >
                  {task.title}
                </span>
                <TaskSyncGlyph state={task.syncState} />
                {task.dueDate && (
                  <span
                    className="mchip flex-none"
                    style={
                      done
                        ? { color: 'var(--faint)', border: '1px solid var(--hairline-light)' }
                        : {
                            color: 'var(--paper)',
                            background: 'var(--ac)',
                            border: '1px solid var(--ac)'
                          }
                    }
                  >
                    {task.dueDate.toUpperCase()}
                  </span>
                )}
              </div>
              {task.sourceSubject && (
                <div
                  className="truncate"
                  style={{
                    font: '400 var(--fs-xs) var(--serif)',
                    fontStyle: 'italic',
                    color: 'var(--faint)',
                    marginTop: 3,
                    paddingLeft: 22
                  }}
                >
                  {t('taskFrom', { src: task.sourceSubject })}
                </div>
              )}
            </div>
          )
        })}
        {all.length === 0 && (
          <Empty
            line={
              nothingSelected
                ? t('tasksFilterNothing')
                : onlyHiddenCompletedTasks
                  ? t('tasksAllDone')
                  : t('tasksEmpty')
            }
            sub={
              nothingSelected
                ? t('tasksFilterNothingSub')
                : onlyHiddenCompletedTasks
                  ? t('tasksAllDoneSub')
                  : t('tasksEmptySub')
            }
          />
        )}
      </div>
    </div>
  )
}
