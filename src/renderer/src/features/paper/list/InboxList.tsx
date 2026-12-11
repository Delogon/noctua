import { memo, useCallback, useEffect, useMemo } from 'react'
import type { ThreadListItem } from '@shared/types'
import { useFolders, useMboxCounts, useThreads } from '@renderer/queries/threads'
import { useDrafts } from '@renderer/queries/drafts'
import { useAccounts } from '@renderer/queries/accounts'
import { usePaper, type Mbox } from '@renderer/stores/paper'
import { useComposer } from '@renderer/stores/composer'
import { echoConfirmedBy, useSendState } from '@renderer/stores/send'
import { useI18n, useT, rowTime } from '@renderer/lib/i18n'
import { folderTargetKey, foregroundPerf } from '@renderer/lib/foreground-perf'
import { probeRender } from '@renderer/lib/render-probe'
import { reportStartupInboxUsable } from '@renderer/lib/startup-signal'
import { accountLabels } from '@renderer/lib/accountLabels'
import { applyFilters, filterCounts } from '@renderer/features/paper/inbox-filters'
import { InboxFilterMenu } from '@renderer/features/paper/InboxFilterMenu'
import { FolderTree } from '@renderer/features/paper/FolderTree'
import { VirtualRowList } from '@renderer/features/paper/VirtualRowList'
import { AccountFilter } from './AccountFilter'
import { Empty, FoldersToggle, PriorityTick, RefreshButton, SendingDots } from './ListChrome'
import { badgeStyle, nextSelectionIndex, usePaperMove } from './list-helpers'

/**
 * One mail-list row. Memoized on its own primitives so a selection change
 * re-renders the two rows whose highlight moves instead of every listed thread,
 * and so a list re-render caused by new data does not re-render unrelated rows.
 * The row object identity comes from the query cache and stays stable between
 * refetches unless that thread actually changed.
 */
const MailRow = memo(function MailRow({
  row,
  selected,
  color,
  accountLabel,
  chipTask,
  chipDraft,
  mbox,
  lang,
  onOpen,
  t
}: {
  row: ThreadListItem
  selected: boolean
  color: string
  accountLabel: string
  chipTask: boolean
  chipDraft: boolean
  mbox: Mbox
  lang: 'en' | 'de'
  onOpen: (threadKey: string) => void
  t: ReturnType<typeof useT>
}): React.JSX.Element {
  probeRender('row')
  return (
    <div className="list-row" data-selected={selected} onClick={() => onOpen(row.threadKey)}>
      <div className="flex items-baseline gap-1.5">
        <PriorityTick aiPriority={row.aiPriority} />
        <span style={badgeStyle(color)}>{accountLabel.slice(0, 1)}</span>
        <span
          className="min-w-0 truncate"
          style={{
            font: `${row.unread ? 600 : 400} var(--fs-md) var(--serif)`,
            color: row.unread ? 'var(--ink)' : 'var(--secondary)'
          }}
        >
          {mbox === 'sent'
            ? t('toName', { name: row.toNames[0] ?? row.subject ?? '—' })
            : (row.fromNames[0] ?? row.subject ?? '—')}
        </span>
        {row.unread && (
          <span
            style={{
              width: 6,
              height: 6,
              background: 'var(--ac)',
              flex: 'none',
              display: 'inline-block'
            }}
          />
        )}
        <span className="mmeta ml-auto flex-none">{rowTime(lang, row.date)}</span>
      </div>
      {row.aiSummary && (
        <div
          className="truncate"
          style={{
            font: '400 var(--fs-sm) var(--serif)',
            fontStyle: 'italic',
            color: row.unread ? 'var(--secondary)' : 'var(--meta)',
            marginTop: 2
          }}
        >
          ↳ {row.aiSummary}
        </div>
      )}
      {!row.aiSummary && row.subject && (
        <div
          className="truncate"
          style={{ font: '400 var(--fs-sm) var(--serif)', color: 'var(--meta)', marginTop: 2 }}
        >
          {row.subject}
        </div>
      )}
      {(chipTask || chipDraft) && (
        <div className="mt-1.5 flex gap-1.5">
          {chipTask && (
            <span className="mchip" style={{ color: 'var(--paper)', background: 'var(--ink)' }}>
              {t('chipTask')}
              {row.suggestedTask?.due ? ` · ${row.suggestedTask.due.toUpperCase()}` : ''}
            </span>
          )}
          {chipDraft && (
            <span
              className="mchip"
              style={{
                color: 'var(--ac)',
                border: '1px solid var(--ac)',
                padding: '0 5px'
              }}
            >
              {t('chipDraftReady')}
            </span>
          )}
        </div>
      )}
    </div>
  )
})

export function InboxList(): React.JSX.Element {
  // Perf measurement only: counts this list render for the synthetic foreground
  // harness (lib/render-probe.ts). A single boolean read, no-op for real users.
  probeRender('list')
  const t = useT()
  const lang = useI18n((s) => s.lang)
  // Scoped subscriptions: the list must not re-render (every visible row with
  // it) when unrelated store state changes — most importantly the composer's
  // text, which changes on every keystroke while a reply is being written.
  const view = usePaper((s) => s.view)
  const filter = usePaper((s) => s.filter)
  const selThreadKey = usePaper((s) => s.selThreadKey)
  const hiddenThreads = usePaper((s) => s.hiddenThreads)
  const mbox = usePaper((s) => s.mbox)
  const folderId = usePaper((s) => s.folderId)
  const inboxFilters = usePaper((s) => s.inboxFilters)
  // Only a *change* of these two derived values can change a "DRAFT READY" chip,
  // so typing does not re-render the list at all after the first character.
  const compThreadKey = useComposer((s) => s.comp.threadKey)
  const compHasText = useComposer((s) => s.comp.text.trim().length > 0)

  // Clicking a mail leaves the composer — it saves what was typed as a draft itself
  const openThread = useCallback((threadKey: string): void => {
    const paper = usePaper.getState()
    paper.setSelThreadKey(threadKey)
    if (paper.view === 'compose') paper.setView('inbox')
  }, [])
  const threadsQuery = useThreads(filter, mbox, folderId)
  const counts = useMboxCounts(filter)
  const layout = usePaper((s) => s.layout)
  const showFolders = usePaper((s) => s.showFolders)
  const folders = useFolders(layout === 'classic' || showFolders)
  const accounts = useAccounts()
  const labels = useMemo(() => accountLabels(accounts.data ?? []), [accounts.data])
  // One lookup map instead of an accounts array scan per row and render.
  const accountColors = useMemo(
    () => new Map((accounts.data ?? []).map((a) => [a.id, a.color] as const)),
    [accounts.data]
  )
  const savedDrafts = useDrafts()
  const draftKeys = useMemo(
    () => new Set((savedDrafts.data ?? []).map((d) => d.threadKey)),
    [savedDrafts.data]
  )

  const allRows = useMemo(
    () => (threadsQuery.data ?? []).filter((r) => !hiddenThreads.has(r.threadKey)),
    [threadsQuery.data, hiddenThreads]
  )
  // 5c: counters always over the UNFILTERED list — one fetch, filtering in the renderer
  const inboxFilterCounts = useMemo(() => filterCounts(allRows), [allRows])
  // Active filters only apply in the INBOX — in SENT/SPAM they stay parked
  const rows = useMemo(
    () => (mbox === 'inbox' ? applyFilters(allRows, inboxFilters) : allRows),
    [allRows, inboxFilters, mbox]
  )
  const sel = rows.find((r) => r.threadKey === selThreadKey) ?? rows[0]
  const listTargetKey = folderTargetKey(filter, mbox, folderId)
  const listStatus = threadsQuery.status
  const listIsFetching = threadsQuery.isFetching
  const listHasRows = rows.length > 0
  const folderNavToken = foregroundPerf.activeFolderNavId()

  usePaperMove((dir) => {
    const st = usePaper.getState()
    if (st.view !== 'inbox') return
    const visible = (threadsQuery.data ?? []).filter((r) => !st.hiddenThreads.has(r.threadKey))
    const filtered = st.mbox === 'inbox' ? applyFilters(visible, st.inboxFilters) : visible
    const cur = filtered.findIndex((r) => r.threadKey === st.selThreadKey)
    const idx = nextSelectionIndex(cur, dir, filtered.length)
    if (idx >= 0) st.setSelThreadKey(filtered[idx].threadKey)
  })

  useEffect(() => {
    if (view !== 'inbox' || mbox !== 'inbox' || filter !== null || folderId !== null) return
    return foregroundPerf.observeStartupInbox({
      status: listStatus,
      isFetching: listIsFetching,
      hasRows: listHasRows
    })
  }, [view, mbox, filter, folderId, listStatus, listIsFetching, listHasRows])

  // Functional counterpart of the startup measurement above (runs even with
  // diagnostics off): tell main that the first actionable inbox settled, so the
  // staged background engines may start now instead of on the bounded fallback.
  useEffect(() => {
    if (view !== 'inbox' || mbox !== 'inbox' || filter !== null || folderId !== null) return
    if (listStatus === 'pending' || (listStatus === 'error' && listIsFetching)) return
    reportStartupInboxUsable(listStatus === 'error' ? 'error' : listHasRows ? 'rows' : 'empty')
  }, [view, mbox, filter, folderId, listStatus, listIsFetching, listHasRows])

  useEffect(() => {
    return foregroundPerf.observeFolderNav({
      targetKey: listTargetKey,
      status: listStatus,
      isFetching: listIsFetching,
      hasRows: listHasRows
    })
  }, [listTargetKey, listStatus, listIsFetching, listHasRows, folderNavToken])

  const locationLabel = useMemo(() => {
    const folder = folderId !== null ? folders.data?.find((f) => f.id === folderId) : undefined
    const place = folder
      ? folder.role === 'archive'
        ? t('folderArchive')
        : folder.role === 'junk'
          ? t('folderJunk')
          : folder.role === 'sent'
            ? t('folderSent')
            : folder.name
      : filter === null && mbox === 'inbox'
        ? t('folderUnified')
        : mbox === 'sent'
          ? t('folderSent')
          : mbox === 'spam'
            ? t('folderJunk')
            : t('folderInbox')
    const account = accounts.data?.find((a) => a.id === filter)
    return account ? `${account.accountName || account.email} › ${place}` : place
  }, [folderId, folders.data, filter, mbox, accounts.data, t])

  // Optimistic echoes: show freshly sent mail immediately until the server copy arrives
  const echoes = useSendState((s) => s.echoes)
  const dropEcho = useSendState((s) => s.dropEcho)
  const sentEchoes = useMemo(
    () => (mbox === 'sent' ? echoes.filter((e) => !rows.some((r) => echoConfirmedBy(e, r))) : []),
    [mbox, echoes, rows]
  )
  useEffect(() => {
    if (mbox !== 'sent') return
    for (const e of echoes) {
      if (rows.some((r) => echoConfirmedBy(e, r))) dropEcho(e.outboxId)
    }
  }, [mbox, echoes, rows, dropEcho])

  // One item list for the windowed renderer: optimistic sent echoes keep their
  // place above the server rows, exactly as in the static list.
  type ListItem =
    | { kind: 'echo'; key: string; echo: (typeof sentEchoes)[number] }
    | {
        kind: 'row'
        key: string
        row: ThreadListItem
      }
  const listItems = useMemo<ListItem[]>(
    () => [
      ...sentEchoes.map((e) => ({ kind: 'echo' as const, key: `echo-${e.outboxId}`, echo: e })),
      ...rows.map((r) => ({ kind: 'row' as const, key: r.threadKey, row: r }))
    ],
    [sentEchoes, rows]
  )
  const selectedIndex = sel
    ? sentEchoes.length + rows.findIndex((r) => r.threadKey === sel.threadKey)
    : null
  const isEmpty = listItems.length === 0 && !threadsQuery.isLoading

  const renderEcho = (e: (typeof sentEchoes)[number]): React.ReactNode => {
    const color = accountColors.get(e.accountId) ?? '#c3b8e0'
    const failed = e.state === 'error' || e.state === 'unknown'
    return (
      <div className="list-row" style={{ cursor: 'default' }}>
        <div className="flex items-baseline gap-1.5">
          <span style={badgeStyle(color)}>{(labels.get(e.accountId) ?? '?').slice(0, 1)}</span>
          <span
            className="min-w-0 truncate"
            style={{ font: '400 var(--fs-md) var(--serif)', color: 'var(--secondary)' }}
          >
            {t('toName', { name: e.toNames[0] ?? '—' })}
          </span>
          <span
            className="mmeta ml-auto flex-none"
            style={{ color: failed ? 'var(--ac)' : 'var(--muted)' }}
          >
            {failed ? (
              t(e.state === 'unknown' ? 'echoSendUnknown' : 'echoSendFailed')
            ) : (
              <>
                {t('echoSending')}
                <SendingDots />
              </>
            )}
          </span>
        </div>
        {e.state === 'unknown' && (
          <div style={{ font: '400 var(--fs-sm) var(--serif)', color: 'var(--ac)', marginTop: 2 }}>
            {t('echoSendUnknownHint')}
          </div>
        )}
        {e.subject.trim() && (
          <div
            className="truncate"
            style={{ font: '400 var(--fs-sm) var(--serif)', color: 'var(--meta)', marginTop: 2 }}
          >
            {e.subject}
          </div>
        )}
      </div>
    )
  }

  const renderRow = (r: ThreadListItem): React.ReactNode => {
    const isSel = sel?.threadKey === r.threadKey
    const chipTask = r.suggestedTask && (r.taskState === 'suggested' || r.taskState === 'accepted')
    const chipDraft = (compHasText && compThreadKey === r.threadKey) || draftKeys.has(r.threadKey)
    return (
      <MailRow
        row={r}
        selected={isSel}
        color={accountColors.get(r.accountId) ?? '#c3b8e0'}
        accountLabel={labels.get(r.accountId) ?? '?'}
        chipTask={Boolean(chipTask)}
        chipDraft={chipDraft}
        mbox={mbox}
        lang={lang}
        onOpen={openThread}
        t={t}
      />
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="inbox-controls">
        {layout === 'classic' ? (
          <div className="classic-list-head">
            <span className="classic-list-head__title">{locationLabel}</span>
            <RefreshButton />
          </div>
        ) : showFolders ? (
          <>
            <div className="flex items-stretch gap-1.5">
              <div className="folder-panel-head min-w-0 flex-1">{locationLabel}</div>
              <FoldersToggle />
              <RefreshButton />
            </div>
            <div className="folder-tree-box">
              <FolderTree showUserFolders />
            </div>
          </>
        ) : (
          <>
            <AccountFilter
              accounts={accounts.data ?? []}
              loading={accounts.isLoading}
              filter={filter}
              onChange={(accountId) => usePaper.getState().setFilter(accountId)}
            />
            <div className="flex items-stretch gap-1.5">
              <div
                className="mailbox-tabs min-w-0 flex-1"
                role="group"
                aria-label={t('mailboxTabsAria')}
              >
                {(
                  [
                    ['inbox', t('mboxInbox'), counts.data?.inbox],
                    ['sent', t('mboxSent'), counts.data?.sent],
                    ['spam', t('mboxSpam'), counts.data?.spam]
                  ] as Array<['inbox' | 'sent' | 'spam', string, number | undefined]>
                ).map(([key, label, count], i) => {
                  const active = mbox === key
                  return (
                    <button
                      type="button"
                      aria-pressed={active}
                      key={key}
                      onClick={() => usePaper.getState().setMbox(key)}
                      className="mailbox-tab"
                      data-first={i === 0}
                    >
                      {label} <span>{count ?? ''}</span>
                    </button>
                  )
                })}
              </div>
              <FoldersToggle />
              <RefreshButton />
            </div>
          </>
        )}
        {mbox === 'inbox' && (
          <div style={{ marginTop: 7 }}>
            <InboxFilterMenu counts={inboxFilterCounts} totalRows={allRows.length} />
          </div>
        )}
      </div>
      {/* Windowed list: only the rows in the column are in the DOM. */}
      <VirtualRowList
        items={listItems}
        itemKey={(item) => item.key}
        ariaLabel={t('paneList')}
        selectedIndex={selectedIndex}
        renderItem={(item) => (item.kind === 'echo' ? renderEcho(item.echo) : renderRow(item.row))}
        emptyState={
          !isEmpty ? null : mbox === 'inbox' && inboxFilters.size > 0 ? (
            inboxFilters.size === 1 && inboxFilters.has('needsYou') ? (
              <Empty line={t('needsYouZero')} sub={t('needsYouZeroSub')} />
            ) : (
              <Empty line={t('filterZero')} sub={t('filterZeroSub')} />
            )
          ) : (
            <Empty line={t('inboxZero')} sub={t('inboxZeroSub')} />
          )
        }
      />
    </div>
  )
}
