import { useCallback, useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { MessageDetail, ThreadListItem } from '@shared/types'
import { invoke } from '@renderer/lib/ipc'
import { removeDraft } from '@renderer/features/paper/draft-autosave'
import { ARCHIVE_UNDO_WINDOW_MS, usePaper } from '@renderer/stores/paper'
import { useComposer } from '@renderer/stores/composer'
import { toast } from '@renderer/stores/toast'
import { useT } from '@renderer/lib/i18n'
import { useUiStore } from '@renderer/stores/ui'
import { forwardBody, forwardSubject } from '@renderer/lib/forward'
import { forwardedAttachment } from '@renderer/lib/outgoing-attachments'

export interface ThreadActions {
  decideTask: (accept: boolean) => void
  stageRemoval: (action: 'archive' | 'delete') => void
  archive: () => void
  toggleRead: () => void
  toggleFlag: () => void
  forward: () => void
  notSpam: () => void
  removeThread: (action: 'delete' | 'spam') => void
}

export function useThreadActions({
  threadKey,
  selThreadKey,
  lang,
  listItem,
  messages,
  threads,
  composerActions
}: {
  threadKey: string | null
  selThreadKey: string | null
  lang: 'de' | 'en'
  listItem: ThreadListItem | undefined
  messages: MessageDetail[] | undefined
  threads: ThreadListItem[] | undefined
  composerActions: {
    finishListening: () => void
    startDictation: () => void
    sendDraft: () => void
    manualReply: () => void
    replyAllReply: () => void
    redraft: () => void
    elaborate: () => void
    cancelTransient: () => void
  }
}): ThreadActions {
  const t = useT()
  const queryClient = useQueryClient()
  const setSelThreadKey = usePaper((s) => s.setSelThreadKey)
  const resetComp = useComposer((s) => s.resetComp)
  const toastNow = usePaper((s) => s.toastNow)
  const pendingMailAction = usePaper((s) => s.pendingMailAction)
  const consumeMailAction = usePaper((s) => s.consumeMailAction)
  const overrideMenuOpen = useUiStore((s) => s.overrideMenuOpen)
  const setOverrideMenuOpen = useUiStore((s) => s.setOverrideMenuOpen)

  // Explicitly opened threads (click or j/k) count as read: marker and
  // bold row disappear. The automatically shown top thread stays
  // unread — otherwise every app start would "read" the newest mail. Only
  // touch really unread messages, otherwise unnecessary
  // setFlags ops would go to the IMAP server.
  // "Mark unread" on the open thread: don't read it again right away;
  // the suppression ends when another thread is opened.
  const keepUnreadRef = useRef<string | null>(null)
  useEffect(() => {
    if (!selThreadKey || selThreadKey !== threadKey) return
    if (keepUnreadRef.current !== null && keepUnreadRef.current !== threadKey) {
      keepUnreadRef.current = null
    }
    if (keepUnreadRef.current === threadKey) return
    const unreadIds = (messages ?? []).filter((m) => !m.seen).map((m) => m.id)
    if (unreadIds.length === 0) return
    void invoke('messages:action', { messageIds: unreadIds, action: 'markRead' }).then(() => {
      void queryClient.invalidateQueries({ queryKey: ['threads'] })
      void queryClient.invalidateQueries({ queryKey: ['thread', threadKey] })
    })
  }, [selThreadKey, messages, threadKey, queryClient])

  const decideTask = useCallback(
    (accept: boolean): void => {
      if (
        usePaper.getState().mbox !== 'inbox' ||
        !threadKey ||
        !listItem?.suggestedTask ||
        listItem.taskState !== 'suggested'
      ) {
        return
      }
      void invoke('tasks:decideSuggestion', { threadKey, accept }).then(() => {
        void queryClient.invalidateQueries({ queryKey: ['threads'] })
        void queryClient.invalidateQueries({ queryKey: ['tasks'] })
        toastNow(
          accept
            ? t('toastTaskAdded', { label: listItem.suggestedTask!.label })
            : t('toastTaskDismissed')
        )
      })
    },
    [threadKey, listItem, queryClient, toastNow, t]
  )

  // Undo for archiving: the toast button and the z key both end up here.
  const archiveToastRef = useRef<number | null>(null)
  const undoArchive = useCallback((): void => {
    if (usePaper.getState().undoArchive()) {
      if (archiveToastRef.current !== null) toast.dismiss(archiveToastRef.current)
      archiveToastRef.current = null
      toastNow(t('toastBackInbox'))
    } else toastNow(t('toastNothingUndo'))
  }, [toastNow, t])

  // Archive and delete share the undo window: hide first, act after 5 s
  // (both remove the rows locally — after that there's no way back).
  // Archive only exists for the inbox; delete works in every mailbox.
  const stageRemoval = useCallback(
    (action: 'archive' | 'delete'): void => {
      if (!threadKey || !messages) return
      if (action === 'archive' && usePaper.getState().mbox !== 'inbox') return
      const rows = (threads ?? []).filter(
        (r) => !usePaper.getState().hiddenThreads.has(r.threadKey)
      )
      const i = rows.findIndex((r) => r.threadKey === threadKey)
      const next = rows[i + 1] ?? rows[i - 1] ?? null
      usePaper.getState().stageArchive(
        threadKey,
        messages.map((m) => m.id),
        action
      )
      setSelThreadKey(next && next.threadKey !== threadKey ? next.threadKey : null)
      if (usePaper.getState().comp.threadKey === threadKey) resetComp()
      // The action toast lives exactly as long as the undo window of stageArchive
      archiveToastRef.current = toast.action(
        t(action === 'delete' ? 'toastDeleted' : 'toastFiled'),
        { label: t('toastUndo'), kbd: 'Z', run: undoArchive },
        ARCHIVE_UNDO_WINDOW_MS
      )
    },
    [threadKey, messages, threads, setSelThreadKey, resetComp, undoArchive, t]
  )

  const archive = useCallback((): void => {
    stageRemoval('archive')
  }, [stageRemoval])

  // Read/unread and flag (audit A5): toggles on the whole thread
  const toggleRead = useCallback((): void => {
    if (!threadKey || !messages || messages.length === 0) return
    const anyUnread = messages.some((m) => !m.seen)
    keepUnreadRef.current = anyUnread ? null : threadKey
    void invoke('messages:action', {
      messageIds: messages.map((m) => m.id),
      action: anyUnread ? 'markRead' : 'markUnread'
    }).then(() => {
      toastNow(t(anyUnread ? 'toastMarkedRead' : 'toastMarkedUnread'))
      void queryClient.invalidateQueries({ queryKey: ['threads'] })
      void queryClient.invalidateQueries({ queryKey: ['thread', threadKey] })
      void queryClient.invalidateQueries({ queryKey: ['mboxCounts'] })
    })
  }, [threadKey, messages, toastNow, t, queryClient])

  const toggleFlag = useCallback((): void => {
    if (!threadKey || !messages || messages.length === 0) return
    const flagged = messages.some((m) => m.flagged)
    void invoke('messages:action', {
      messageIds: messages.map((m) => m.id),
      action: flagged ? 'unflag' : 'flag'
    }).then(() => {
      toastNow(t(flagged ? 'toastUnflagged' : 'toastFlagged'))
      void queryClient.invalidateQueries({ queryKey: ['threads'] })
      void queryClient.invalidateQueries({ queryKey: ['thread', threadKey] })
    })
  }, [threadKey, messages, toastNow, t, queryClient])

  // Forward (audit A1): the newest message goes to the new-message view
  // with "Fwd:" subject, the quoted original and its attachments.
  const forward = useCallback((): void => {
    const original = messages?.[messages.length - 1]
    if (!original) return
    usePaper.getState().setComposeSeed({
      accountId: original.accountId,
      subject: forwardSubject(original.subject),
      body: forwardBody(original, lang),
      attachments: original.attachments.map(forwardedAttachment),
      ...((messages ?? []).some((m) => m.security?.encrypted) ? { encrypt: true } : {})
    })
    usePaper.getState().setView('compose')
  }, [messages, lang])

  const notSpam = useCallback((): void => {
    if (!threadKey || !messages) return
    void invoke('messages:action', {
      messageIds: messages.map((m) => m.id),
      action: 'notSpam'
    }).then(() => {
      setSelThreadKey(null)
      toastNow(t('toastBackInbox'))
      void queryClient.invalidateQueries({ queryKey: ['threads'] })
      void queryClient.invalidateQueries({ queryKey: ['mboxCounts'] })
    })
  }, [threadKey, messages, setSelThreadKey, toastNow, t, queryClient])

  // Classic command bar: delete (everywhere) and report as spam (inbox/folders only).
  // Optimistic like archiving — the list jumps to the neighboring thread.
  const removeThread = useCallback(
    (action: 'delete' | 'spam'): void => {
      if (!threadKey || !messages) return
      if (action === 'spam' && usePaper.getState().mbox !== 'inbox') return
      const rows = (threads ?? []).filter(
        (r) => !usePaper.getState().hiddenThreads.has(r.threadKey)
      )
      const i = rows.findIndex((r) => r.threadKey === threadKey)
      const next = rows[i + 1] ?? rows[i - 1] ?? null
      void invoke('messages:action', {
        messageIds: messages.map((m) => m.id),
        action
      }).then(() => {
        toastNow(t(action === 'delete' ? 'toastDeleted' : 'toastJunked'))
        void queryClient.invalidateQueries({ queryKey: ['threads'] })
        void queryClient.invalidateQueries({ queryKey: ['mboxCounts'] })
      })
      setSelThreadKey(next && next.threadKey !== threadKey ? next.threadKey : null)
      if (usePaper.getState().comp.threadKey === threadKey) {
        removeDraft(threadKey)
        resetComp()
      }
    },
    [threadKey, messages, threads, setSelThreadKey, resetComp, toastNow, t, queryClient]
  )

  const {
    finishListening,
    startDictation,
    sendDraft,
    manualReply,
    replyAllReply,
    redraft,
    elaborate,
    cancelTransient
  } = composerActions

  const handleMailAction = useCallback(
    (action: string): void => {
      const c = usePaper.getState().comp
      if (action === 'dictate') {
        if (c.mode === 'listening') finishListening()
        else startDictation()
      } else if (action === 'enter') {
        if (c.mode === 'listening') finishListening()
        else sendDraft()
      } else if (action === 'file') {
        archive()
      } else if (action === 'reply') manualReply()
      else if (action === 'replyAll') replyAllReply()
      else if (action === 'redraft') redraft()
      else if (action === 'elaborate') elaborate()
      else if (action === 'summarize') {
        if (listItem?.aiSummary)
          toast.info(t('toastOwlGist', { gist: listItem.aiSummary }), { owl: true })
        else toastNow(t('toastNoQuestion'))
      } else if (action === 'delete') stageRemoval('delete')
      else if (action === 'toggleRead') toggleRead()
      else if (action === 'toggleFlag') toggleFlag()
      else if (action === 'forward') forward()
      else if (action === 'spam') removeThread('spam')
      else if (action === 'notSpam') {
        if (usePaper.getState().mbox === 'spam') notSpam()
      } else if (action === 'undo') undoArchive()
      else if (action === 'taskAccept') decideTask(true)
      else if (action === 'taskDismiss') decideTask(false)
      else if (action === 'override') {
        // Key l (Design 3d): only open the category menu if there is a thread
        if (listItem) setOverrideMenuOpen(true)
      } else if (action === 'escape') {
        if (c.mode === 'listening' || c.mode === 'transcribing' || c.mode === 'drafting') {
          cancelTransient()
        } else if (c.threadKey === threadKey && !c.text.trim() && c.mode !== 'sending') {
          // Second Esc (C2): close an empty reply, e.g. a reply-all set up by `a`
          resetComp()
        }
      }
    },
    [
      finishListening,
      startDictation,
      sendDraft,
      archive,
      stageRemoval,
      toggleRead,
      toggleFlag,
      forward,
      removeThread,
      notSpam,
      manualReply,
      replyAllReply,
      redraft,
      elaborate,
      undoArchive,
      decideTask,
      cancelTransient,
      threadKey,
      resetComp,
      listItem,
      setOverrideMenuOpen,
      toastNow,
      t
    ]
  )

  // Keymap actions (custom events from keymap.ts)
  useEffect(() => {
    const onAction = (e: Event): void => {
      handleMailAction((e as CustomEvent<string>).detail)
    }
    window.addEventListener('paper:mail', onAction)
    return () => window.removeEventListener('paper:mail', onAction)
  }, [handleMailAction])

  // Deferred cross-view commands queued before EmailSheet mounted (e.g. from command palette)
  useEffect(() => {
    if (!pendingMailAction) return
    const action = consumeMailAction()
    if (action) handleMailAction(action)
  }, [pendingMailAction, consumeMailAction, handleMailAction])

  // Close the override menu when the thread disappears or the view
  // changes — a stuck open state would block the single-key shortcuts.
  useEffect(() => {
    if (overrideMenuOpen && !listItem) setOverrideMenuOpen(false)
  }, [overrideMenuOpen, listItem, setOverrideMenuOpen])
  useEffect(() => () => useUiStore.getState().setOverrideMenuOpen(false), [])

  return {
    decideTask,
    stageRemoval,
    archive,
    toggleRead,
    toggleFlag,
    forward,
    notSpam,
    removeThread
  }
}
