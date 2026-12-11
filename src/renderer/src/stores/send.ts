import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import type { ThreadListItem } from '@shared/types'
import { invoke, onPush } from '@renderer/lib/ipc'
import { saveComposeDraft } from '@renderer/lib/composeDraft'
import { removeDraft } from '@renderer/features/paper/draft-autosave'
import { t } from '@renderer/lib/i18n'
import { usePaper } from './paper'
import { useComposer } from './composer'
import { toast } from './toast'
import {
  NEW_MESSAGE_SLOT,
  restoredAttachment,
  useComposerAttachments
} from '@renderer/lib/outgoing-attachments'

interface PendingSend {
  outboxId: number
  sendAt: number
  accountId: number
  /** Sender address — for the countdown toast and send confirmation. */
  fromAddr: string
  subject: string
  to: string[]
  /** Reply context: archive the thread only after the actual send. */
  archive?: { threadKey: string; messageIds: number[] }
}

// Deferred archivings per outbox entry: when queued, the thread is
// only hidden; it is archived only once the send has really
// gone out — undo brings back thread and draft intact.
const stagedArchives = new Map<number, { threadKey: string; messageIds: number[] }>()

/** Resolve staging without archiving (undo or send error). */
function unstageArchive(outboxId: number): { threadKey: string } | null {
  const staged = stagedArchives.get(outboxId)
  if (!staged) return null
  stagedArchives.delete(outboxId)
  usePaper.getState().setThreadHidden(staged.threadKey, false)
  return { threadKey: staged.threadKey }
}

// Countdown toast per outbox entry: begin() creates it, the lifecycle
// (sent/canceled/error) clears it again and returns the address
// for the confirmation.
const sendToasts = new Map<number, { toastId: number; fromAddr: string }>()

function dropSendToast(outboxId: number): { fromAddr: string } | null {
  const entry = sendToasts.get(outboxId)
  if (!entry) return null
  sendToasts.delete(outboxId)
  toast.dismiss(entry.toastId)
  return { fromAddr: entry.fromAddr }
}

/** Failed reply send: back to the thread, put the saved draft
 *  (M37) back into the reply composer. The load effect in EmailSheet
 *  only fires on thread change — if the user is already on the thread,
 *  the draft is loaded explicitly here. */
async function openFailedDraft(threadKey: string): Promise<void> {
  const paper = usePaper.getState()
  paper.setMbox('inbox')
  paper.setView('inbox')
  paper.setSelThreadKey(threadKey)
  const composer = useComposer.getState()
  const c = composer.comp
  // Never overwrite an already loaded or active composer
  if (c.threadKey === threadKey && c.text.trim()) return
  if (c.mode !== 'idle' && c.mode !== 'ready') return
  const { drafts } = await invoke('drafts:list', undefined)
  const saved = drafts.find((d) => d.threadKey === threadKey)
  if (!saved) return
  composer.resetComp()
  composer.setComp({ mode: 'ready', threadKey, text: saved.text, html: saved.html, manual: true })
}

/** Optimistic placeholder in the Sent list until the server copy is synced. */
export interface SentEcho {
  outboxId: number
  accountId: number
  subject: string
  toNames: string[]
  date: number
  state: 'pending' | 'sending' | 'sent' | 'error' | 'unknown'
}

interface SendState {
  pending: PendingSend | null
  echoes: SentEcho[]
  begin: (send: PendingSend) => void
  cancel: (outboxId: number) => Promise<void>
  clear: (outboxId: number) => void
  setEchoState: (outboxId: number, state: 'sending' | 'sent' | 'error' | 'unknown') => void
  dropEcho: (outboxId: number) => void
}

// Fallback timer: no echo stays forever in case the server copy never arrives
const echoTimers = new Map<number, ReturnType<typeof setTimeout>>()
function scheduleEchoDrop(outboxId: number, ms: number): void {
  const prev = echoTimers.get(outboxId)
  if (prev) clearTimeout(prev)
  echoTimers.set(
    outboxId,
    setTimeout(() => useSendState.getState().dropEcho(outboxId), ms)
  )
}

export const useSendState = create<SendState>((set, get) => ({
  pending: null,
  echoes: [],
  begin: (send) => {
    if (send.archive) {
      stagedArchives.set(send.outboxId, send.archive)
      usePaper.getState().setThreadHidden(send.archive.threadKey, true)
    }
    // Undo send as countdown toast: UNDO/⌘Z cancel; after the window
    // expires the toast itself switches to "Going out…".
    const toastId = toast.countdown({
      until: send.sendAt,
      textFor: (n) => t('toastSendingIn', { addr: send.fromAddr, n }),
      doneText: t('toastSending'),
      action: {
        label: t('toastUndo'),
        kbd: '⌘Z',
        run: () => void useSendState.getState().cancel(send.outboxId)
      },
      // Skip the rest of the undo window
      secondary: {
        label: t('toastSendNow'),
        run: () => void invoke('outbox:sendNow', { outboxId: send.outboxId })
      }
    })
    sendToasts.set(send.outboxId, { toastId, fromAddr: send.fromAddr })
    set({
      pending: send,
      echoes: [
        {
          outboxId: send.outboxId,
          accountId: send.accountId,
          subject: send.subject,
          toNames: send.to,
          date: Date.now(),
          state: 'pending'
        },
        ...get().echoes
      ]
    })
  },
  cancel: async (outboxId) => {
    // Remember before cancel: is a deferred archiving running for this
    // send (= reply to a thread)?
    const staged = stagedArchives.get(outboxId) ?? null
    const result = await invoke('outbox:cancel', { outboxId })
    if (result.ok) {
      get().dropEcho(outboxId)
      // Silently clear the countdown toast — the composer's return is the feedback
      dropSendToast(outboxId)
    }
    if (result.ok && staged) {
      // Reply: show the thread again, select it and put the draft back into
      // the reply composer — not into the empty compose view.
      unstageArchive(outboxId)
      const composer = useComposer.getState()
      if (result.draft) {
        composer.resetComp()
        composer.setComp({
          mode: 'ready',
          threadKey: staged.threadKey,
          text: result.draft.textBody,
          html: result.draft.htmlBody ?? '',
          manual: true,
          subject: result.draft.subject
        })
        useComposerAttachments
          .getState()
          .set(staged.threadKey, (result.draft.attachments ?? []).map(restoredAttachment))
      }
      paper.setMbox('inbox')
      paper.setView('inbox')
      paper.setSelThreadKey(staged.threadKey)
    } else if (result.ok && result.draft && result.accountId !== null) {
      // New mail (ComposeSheet): draft back into the composer — unless the
      // composer is currently occupied by another mail
      if (usePaper.getState().view !== 'compose') {
        useComposerAttachments
          .getState()
          .set(NEW_MESSAGE_SLOT, (result.draft.attachments ?? []).map(restoredAttachment))
        await saveComposeDraft({
          accountId: result.accountId,
          to: result.draft.to,
          cc: result.draft.cc,
          bcc: result.draft.bcc,
          subject: result.draft.subject,
          body: result.draft.textBody,
          html: result.draft.htmlBody ?? '',
          replyToMessageId: result.draft.replyToMessageId
        })
        usePaper.getState().setView('compose')
      }
    }
    get().clear(outboxId)
  },
  clear: (outboxId) => {
    if (get().pending?.outboxId !== outboxId) return
    set({ pending: null })
  },
  setEchoState: (outboxId, state) => {
    if (get().echoes.some((e) => e.outboxId === outboxId)) {
      set({ echoes: get().echoes.map((e) => (e.outboxId === outboxId ? { ...e, state } : e)) })
      if (state === 'sent') scheduleEchoDrop(outboxId, 90_000)
      else if (state === 'error') scheduleEchoDrop(outboxId, 10_000)
      else if (state === 'unknown') scheduleEchoDrop(outboxId, 60_000)
    }
  },
  dropEcho: (outboxId) => {
    const timer = echoTimers.get(outboxId)
    if (timer) clearTimeout(timer)
    echoTimers.delete(outboxId)
    if (get().echoes.some((e) => e.outboxId === outboxId)) {
      set({ echoes: get().echoes.filter((e) => e.outboxId !== outboxId) })
    }
  }
}))

/**
 * Detects the server-synced copy of an echo in the Sent list:
 * same account, date not before sending, same subject (Re:/Aw: prefixes
 * ignored so replies match the aggregated thread subject).
 */
export function echoConfirmedBy(echo: SentEcho, item: ThreadListItem): boolean {
  if (echo.state !== 'sent') return false
  if (item.accountId !== echo.accountId || item.date < echo.date - 60_000) return false
  const norm = (s: string | null): string =>
    (s ?? '')
      .replace(/^((re|aw|fwd?|wg)\s*:\s*)+/i, '')
      .trim()
      .toLowerCase()
  return norm(item.subject) === norm(echo.subject)
}

/** Mirrors outbox state changes from the main process into the echoes (mount once app-wide). */
export function useOutboxEchoLifecycle(): void {
  const queryClient = useQueryClient()
  useEffect(
    () =>
      onPush('outbox:changed', ({ outboxId, state }) => {
        const st = useSendState.getState()
        if (state === 'canceled') {
          st.dropEcho(outboxId)
          // cancel() handles the draft restoration; here only
          // make sure that thread and countdown toast don't get stuck.
          unstageArchive(outboxId)
          dropSendToast(outboxId)
        } else if (state !== 'pending') {
          st.setEchoState(outboxId, state)
          if (state === 'sent') {
            // Confirmation as info toast (the countdown has long since switched over)
            const sent = dropSendToast(outboxId)
            if (sent) toast.info(t('toastSentAs', { addr: sent.fromAddr }))
            // Send has really gone out → perform the archiving now
            const staged = stagedArchives.get(outboxId)
            if (staged) {
              stagedArchives.delete(outboxId)
              void invoke('messages:action', {
                messageIds: staged.messageIds,
                action: 'archive'
              })
                .then(() => {
                  removeDraft(staged.threadKey)
                  return queryClient.refetchQueries({ queryKey: ['threads'] })
                })
                .catch(() => undefined)
                .finally(() => {
                  usePaper.getState().setThreadHidden(staged.threadKey, false)
                })
            }
          } else if (state === 'unknown') {
            // Outcome uncertain: show the thread again, but don't automatically
            // resend anything — the user checks the Sent folder.
            unstageArchive(outboxId)
            dropSendToast(outboxId)
            toast.error(t('toastSendUnknown'))
          } else if (state === 'error') {
            // Mail did not go out → show the thread again; the saved
            // draft is kept and loads back on open. For replies, the
            // error toast offers to jump there —
            // more honest than a RETRY that does not exist as IPC.
            const restored = unstageArchive(outboxId)
            dropSendToast(outboxId)
            toast.error(
              t('toastSendFailed'),
              restored
                ? {
                    action: {
                      label: t('toastOpenDraft'),
                      run: () => void openFailedDraft(restored.threadKey)
                    }
                  }
                : {}
            )
          }
        }
      }),
    [queryClient]
  )
}
