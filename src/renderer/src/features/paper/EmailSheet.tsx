import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { MessageDetail } from '@shared/types'
import { foregroundPerf } from '@renderer/lib/foreground-perf'
import { probeRender } from '@renderer/lib/render-probe'
import { useThread, useThreads } from '@renderer/queries/threads'
import { useAccounts } from '@renderer/queries/accounts'
import { usePaper } from '@renderer/stores/paper'
import { SheetEmpty } from '@renderer/components/paper/SheetEmpty'
import { useI18n, useT, rowTime, formatGap } from '@renderer/lib/i18n'
import { OverrideMenu } from '@renderer/features/inbox/OverrideMenu'
import { useUiStore } from '@renderer/stores/ui'
import type { MailComposerHandle } from '@renderer/features/composer/MailComposerSurface'
import { MessageBox, ReplyArrow } from './email/MessageBox'
import { ReplyComposerCard } from './email/ReplyComposerCard'
import { useReplyComposer } from './email/useReplyComposer'
import { useThreadActions } from './email/useThreadActions'

export function EmailSheet(): React.JSX.Element {
  // Perf measurement only: counts this sheet render for the synthetic foreground
  // harness (lib/render-probe.ts). A single boolean read, no-op for real users.
  probeRender('sheet')
  const t = useT()
  const lang = useI18n((s) => s.lang)
  const selThreadKey = usePaper((s) => s.selThreadKey)
  const filter = usePaper((s) => s.filter)
  const toastNow = usePaper((s) => s.toastNow)
  const mbox = usePaper((s) => s.mbox)
  const folderId = usePaper((s) => s.folderId)
  const overrideMenuOpen = useUiStore((s) => s.overrideMenuOpen)
  const threads = useThreads(filter, mbox, folderId)
  const accounts = useAccounts()
  const composerRef = useRef<MailComposerHandle>(null)
  const focusComposer = useCallback((): void => {
    requestAnimationFrame(() => composerRef.current?.focus())
  }, [])

  // Search/notifications can open threads outside the current list —
  // then do NOT fall back to the first list entry (wrong thread!),
  // but show the thread via its loaded messages.
  const found = threads.data?.find((th) => th.threadKey === selThreadKey)
  const listItem = found ?? (selThreadKey ? undefined : threads.data?.[0])
  const threadKey = selThreadKey ?? listItem?.threadKey ?? null
  const messages = useThread(threadKey)
  const msgStatus = messages.status
  const msgIsFetching = messages.isFetching
  const msgHasItems = (messages.data?.length ?? 0) > 0
  const threadOpenToken = foregroundPerf.activeThreadOpenId()

  useEffect(() => {
    return foregroundPerf.observeStartupThread({
      hasThreadKey: threadKey !== null,
      status: msgStatus,
      isFetching: msgIsFetching,
      hasMessages: msgHasItems,
      selThreadKey
    })
  }, [threadKey, msgStatus, msgIsFetching, msgHasItems, selThreadKey])

  useEffect(() => {
    return foregroundPerf.observeThreadOpen({
      threadKey,
      status: msgStatus,
      isFetching: msgIsFetching,
      hasMessages: msgHasItems
    })
  }, [threadKey, msgStatus, msgIsFetching, msgHasItems, selThreadKey, threadOpenToken])

  const accountId = listItem?.accountId ?? messages.data?.[0]?.accountId ?? null
  const account = accounts.data?.find((a) => a.id === accountId)
  // All own addresses (multiple accounts!) — they drop out of CC on ALL.
  const ownEmails = useMemo(() => (accounts.data ?? []).map((a) => a.email), [accounts.data])

  const reply = useReplyComposer({
    threadKey,
    mbox,
    account,
    accountId,
    ownEmails,
    messages: messages.data,
    onFocusComposer: focusComposer
  })

  const actions = useThreadActions({
    threadKey,
    selThreadKey,
    lang,
    listItem,
    messages: messages.data,
    threads: threads.data,
    composerActions: {
      finishListening: reply.finishListening,
      startDictation: reply.startDictation,
      sendDraft: reply.sendDraft,
      manualReply: reply.manualReply,
      replyAllReply: reply.replyAllReply,
      redraft: reply.redraft,
      elaborate: reply.elaborate,
      cancelTransient: reply.cancelTransient
    }
  })

  const lastMsg = messages.data?.[messages.data.length - 1]
  if (!listItem && !lastMsg) {
    return <SheetEmpty line={t('inboxZero')} sub={t('inboxZeroSub')} />
  }

  const meta = (m: MessageDetail): string => {
    // For self-sent messages show the real recipient, not our own account
    const sentBySelf = (m.fromAddr ?? '').toLowerCase() === (account?.email ?? '').toLowerCase()
    const recipients = [...m.to, ...m.cc]
    const firstRecipient = recipients[0]
    const destination = sentBySelf
      ? (firstRecipient?.name ?? firstRecipient?.address ?? '?')
      : (firstRecipient?.name ?? firstRecipient?.address ?? account?.email ?? '?')
    const more = recipients.length > 1 ? ` +${recipients.length - 1}` : ''
    return `${m.fromName ?? m.fromAddr ?? '?'} ‹${m.fromAddr ?? '?'}› → ${destination}${more} · ${rowTime(lang, m.date)}`
  }

  const newestFirst = [...(messages.data ?? [])].reverse()
  const threadUnread = (messages.data ?? []).some((m) => !m.seen)
  const threadFlagged = (messages.data ?? []).some((m) => m.flagged)

  return (
    <div className="sheet-card min-w-0 flex-1 overflow-y-auto" style={{ padding: '24px 28px' }}>
      <div style={{ font: '500 var(--fs-xl) var(--serif)' }}>
        {listItem?.subject ?? lastMsg?.subject ?? '—'}
      </div>

      <div className="mail-actions" role="toolbar" aria-label={t('mailActionsAria')}>
        {mbox === 'inbox' && (
          <>
            <button
              type="button"
              className="mail-actions__btn mail-actions__btn--reply"
              aria-pressed={reply.replyOpen && !reply.isReplyAll}
              onClick={reply.manualReply}
            >
              {t('barReply')} <kbd>R</kbd>
            </button>
            <button
              type="button"
              className="mail-actions__btn mail-actions__btn--reply"
              aria-pressed={reply.replyOpen && reply.isReplyAll}
              onClick={reply.replyAllReply}
            >
              {t('barReplyAll')} <kbd>A</kbd>
            </button>
          </>
        )}
        <button type="button" className="mail-actions__btn" onClick={actions.forward}>
          {t('mailActForward')} <kbd>F</kbd>
        </button>
        <span className="mail-actions__gap" aria-hidden="true" />
        {mbox === 'inbox' && (
          <button type="button" className="mail-actions__btn" onClick={actions.archive}>
            {t('mailActArchive')} <kbd>E</kbd>
          </button>
        )}
        <button
          type="button"
          className="mail-actions__btn"
          onClick={() => actions.stageRemoval('delete')}
        >
          {t('mailActDelete')} <kbd>⌫</kbd>
        </button>
        <button type="button" className="mail-actions__btn" onClick={actions.toggleRead}>
          {threadUnread ? t('mailActMarkRead') : t('mailActMarkUnread')} <kbd>U</kbd>
        </button>
        <button
          type="button"
          className="mail-actions__btn"
          data-tone="flag"
          aria-pressed={threadFlagged}
          onClick={actions.toggleFlag}
        >
          {threadFlagged ? t('mailActUnflag') : t('mailActFlag')} <kbd>S</kbd>
        </button>
        {mbox === 'inbox' && (
          <button
            type="button"
            className="mail-actions__btn"
            onClick={() => actions.removeThread('spam')}
            title={t('barJunk')}
          >
            {t('mailActJunk')}
          </button>
        )}
      </div>

      {/* Writing space (audit B1/B2): opens above the conversation while keeping it readable below */}
      {mbox === 'inbox' && reply.replyOpen && (
        <ReplyComposerCard ref={composerRef} reply={reply} account={account} toastNow={toastNow} />
      )}

      {reply.replyOpen && newestFirst.length > 0 && (
        <div className="reply-thread-label mlabel">{t('replyThreadBelow')}</div>
      )}

      {newestFirst.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <MessageBox
            key={newestFirst[0].id}
            message={newestFirst[0]}
            meta={meta(newestFirst[0])}
            latest
          />
        </div>
      )}

      {listItem?.suggestedTask && listItem.taskState === 'suggested' && (
        <div
          className="ink-card flex items-center gap-2.5"
          style={{ padding: '8px 12px', marginTop: 18 }}
        >
          <span
            className="mlabel flex-none"
            style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}
          >
            {t('owlFoundTask')}
          </span>
          <span
            className="min-w-0 flex-1 truncate"
            style={{ font: '400 var(--fs-md) var(--serif)' }}
          >
            ☐ {listItem.suggestedTask.label}
          </span>
          {listItem.suggestedTask.due && (
            <span
              className="mchip flex-none"
              style={{ color: 'var(--paper)', background: 'var(--ac)', padding: '1px 6px' }}
            >
              {listItem.suggestedTask.due.toUpperCase()}
            </span>
          )}
          <button
            type="button"
            onClick={() => actions.decideTask(true)}
            className="btn-bare flex-none"
            style={{
              font: '500 var(--fs-xs) var(--mono)',
              color: 'var(--paper)',
              background: 'var(--ink)',
              padding: '2px 8px'
            }}
          >
            {t('tAdd')}
          </button>
          <button
            type="button"
            onClick={() => actions.decideTask(false)}
            className="btn-bare hit-target flex-none"
            aria-label={t('toastTaskDismissed')}
            style={{ font: '500 var(--fs-xs) var(--mono)', color: 'var(--muted)' }}
          >
            X
          </button>
        </div>
      )}
      {listItem?.suggestedTask && listItem.taskState === 'accepted' && (
        <div
          className="flex items-center gap-2.5"
          style={{ border: '1px solid var(--hairline)', padding: '8px 12px', marginTop: 18 }}
        >
          <span
            className="mlabel flex-none"
            style={{ fontSize: 'var(--fs-xs)', color: 'var(--ac)' }}
          >
            {t('inYourTasks')}
          </span>
          <span
            className="min-w-0 flex-1 truncate"
            style={{ font: '400 var(--fs-md) var(--serif)', color: 'var(--secondary)' }}
          >
            {listItem.suggestedTask.label}
          </span>
          {listItem.suggestedTask.due && (
            <span
              className="mchip flex-none"
              style={{
                color: 'var(--muted)',
                border: '1px solid var(--hairline)',
                padding: '0 6px'
              }}
            >
              {listItem.suggestedTask.due.toUpperCase()}
            </span>
          )}
        </div>
      )}

      <div className="double-rule" style={{ marginTop: 18 }} />

      {mbox !== 'inbox' && (
        <div
          className="flex items-center gap-3"
          style={{ marginTop: 16, padding: '10px 12px', border: '1px dashed var(--hairline)' }}
        >
          <span
            className="mlabel flex-none"
            style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}
          >
            {mbox === 'spam' ? t('mboxSpam') : t('mboxSent')}
          </span>
          <span
            className="flex-1"
            style={{
              font: '400 var(--fs-md) var(--serif)',
              fontStyle: 'italic',
              color: 'var(--secondary)'
            }}
          >
            {mbox === 'spam' ? t('mboxSpamNote') : t('mboxSentNote')}
          </span>
          {mbox === 'spam' && (
            <button
              type="button"
              onClick={actions.notSpam}
              className="btn-bare flex-none"
              style={{
                font: '500 var(--fs-xs) var(--mono)',
                color: 'var(--paper)',
                background: 'var(--ink)',
                padding: '4px 10px'
              }}
            >
              {t('notSpamBtn')}
            </button>
          )}
        </div>
      )}

      {newestFirst.slice(1).map((m, i) => (
        <div key={m.id}>
          <ReplyArrow gapLabel={formatGap(lang, (newestFirst[i].date ?? 0) - (m.date ?? 0))} />
          <MessageBox message={m} meta={meta(m)} latest={false} />
        </div>
      ))}

      {overrideMenuOpen && listItem && <OverrideMenu thread={listItem} />}
    </div>
  )
}
