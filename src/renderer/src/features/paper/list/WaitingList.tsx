import { useFollowups } from '@renderer/queries/followups'
import { usePaper } from '@renderer/stores/paper'
import { useT } from '@renderer/lib/i18n'
import { nudgedToday } from '@renderer/features/paper/nudge-send'
import { Empty, Header } from './ListChrome'
import { nextSelectionIndex, usePaperMove, useScrollToSelected } from './list-helpers'

export function WaitingList(): React.JSX.Element {
  const t = useT()
  const followups = useFollowups()
  const selWaitingId = usePaper((s) => s.selWaitingId)
  const setSelWaitingId = usePaper((s) => s.setSelWaitingId)
  const items = followups.data ?? []
  const sel = items.find((w) => w.messageId === selWaitingId) ?? items[0]
  const listRef = useScrollToSelected(selWaitingId)

  usePaperMove((dir) => {
    const st = usePaper.getState()
    if (st.view !== 'waiting') return
    const list = followups.data ?? []
    const cur = list.findIndex((r) => r.messageId === st.selWaitingId)
    const idx = nextSelectionIndex(cur, dir, list.length)
    if (idx >= 0) st.setSelWaitingId(list[idx].messageId)
  })

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header left={t('waitingHead')} right={t('waitingSub')} />
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
        {items.map((w) => (
          <div
            key={w.messageId}
            className="list-row"
            style={{ padding: '11px 18px' }}
            data-selected={sel?.messageId === w.messageId}
            onClick={() => setSelWaitingId(w.messageId)}
          >
            <div className="flex items-baseline gap-1.5">
              <span style={{ font: '600 var(--fs-md) var(--serif)' }} className="min-w-0 truncate">
                {w.toAddrs[0] ?? '—'}
              </span>
              <span
                className="ml-auto flex-none"
                style={{ font: '500 var(--fs-xs) var(--mono)', color: 'var(--ac)' }}
              >
                {w.daysWaiting === 0 ? t('today') : t('daysSilent', { d: w.daysWaiting })}
              </span>
            </div>
            <div
              className="truncate"
              style={{
                font: '400 var(--fs-sm) var(--serif)',
                fontStyle: 'italic',
                color: 'var(--secondary)',
                marginTop: 2
              }}
            >
              ↳ {w.subject ?? '—'}
            </div>
            {nudgedToday(w.nudgedAt) && (
              <div style={{ marginTop: 4 }}>
                <span
                  style={{
                    font: '500 var(--fs-xs) var(--mono)',
                    color: 'var(--muted)',
                    border: '1px solid var(--hairline)',
                    padding: '1px 6px'
                  }}
                >
                  {t('nudgedToday')}
                </span>
              </div>
            )}
          </div>
        ))}
        {items.length === 0 && <Empty line={t('waitingEmpty')} sub={t('waitingEmptySub')} />}
      </div>
    </div>
  )
}
