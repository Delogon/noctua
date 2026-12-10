import { useCallback, useEffect, useRef, useState } from 'react'
import type { AccountSummary, MessageDetail } from '@shared/types'
import { invoke } from '@renderer/lib/ipc'
import { useDrafts } from '@renderer/queries/drafts'
import { removeDraft } from '@renderer/features/paper/draft-autosave'
import { usePaper, type CompState, type Mbox } from '@renderer/stores/paper'
import { useT } from '@renderer/lib/i18n'
import { useSendState } from '@renderer/stores/send'
import { useVoiceTag } from '@renderer/features/paper/useVoiceTag'
import type {
  ComposerDocument,
  ComposerError,
  MailComposerHandle
} from '@renderer/features/composer/MailComposerSurface'
import { composerHtmlForSend } from '@renderer/features/composer/composer-html'
import {
  useAccountSignature,
  type AccountSignature
} from '@renderer/features/composer/useAccountSignature'
import type { ComposerActivity } from '@renderer/features/composer/composer-state'
import { appendTranscriptDocument } from '@renderer/features/composer/composer-session'
import { useMailComposerSession } from '@renderer/features/composer/useMailComposerSession'
import { draftActivity } from '@renderer/features/composer/draft-thinking'
import {
  buildReplyRecipients,
  dropRecipients,
  mergeRecipientFields,
  type ReplyRecipients
} from '@renderer/lib/reply-recipients'
import { parseAddresses } from '@renderer/features/composer/address-check'
import { mentionsAttachment } from '@renderer/lib/forward'
import {
  fitAttachments,
  readFiles,
  toOutgoing,
  useComposerAttachments,
  useSlotAttachments,
  type ComposerAttachment
} from '@renderer/lib/outgoing-attachments'

export type ReplyExtraField = 'to' | 'cc' | 'bcc'

export interface ReplyComposerController {
  composerRef: React.RefObject<MailComposerHandle | null>
  comp: CompState
  compHere: boolean
  isReplyAll: boolean
  replyOpen: boolean
  voiceTag: string
  signature: AccountSignature
  bars: number[]
  composerDocument: ComposerDocument
  composerActivity: ComposerActivity
  composerError: ComposerError | null
  replyTarget: ReplyRecipients | null
  replyAllExtras: string[]
  replyToLive: string[]
  replyCcLive: string[]
  hasRecipient: boolean
  replyAttachments: ComposerAttachment[]
  extrasOpen: boolean
  setExtrasOpen: React.Dispatch<React.SetStateAction<boolean>>
  extraTo: string[]
  setExtraTo: React.Dispatch<React.SetStateAction<string[]>>
  extraCc: string[]
  setExtraCc: React.Dispatch<React.SetStateAction<string[]>>
  extraBcc: string[]
  setExtraBcc: React.Dispatch<React.SetStateAction<string[]>>
  onExtraTextChange: (field: ReplyExtraField, text: string) => void
  droppedRecipients: string[]
  dropRecipient: (address: string) => void
  restoreDroppedRecipients: () => void
  replyEncrypt: boolean | undefined
  setEncryptChoice: React.Dispatch<React.SetStateAction<boolean | undefined>>
  startDictation: () => void
  finishListening: () => void
  cancelTransient: () => void
  elaborate: () => void
  redraft: () => void
  manualReply: () => void
  replyAllReply: () => void
  sendDraft: (force?: boolean) => void
  updateDocument: (document: ComposerDocument) => void
  updateSubject: (subject: string | null) => void
  restoreOriginal: () => void
  discardDraft: () => void
  dismissError: () => void
  retryError: () => void
  addReplyFiles: (files: File[]) => void
  removeReplyAttachment: (key: string) => void
}

export function useReplyComposer({
  threadKey,
  mbox,
  account,
  accountId,
  ownEmails,
  messages
}: {
  threadKey: string | null
  mbox: Mbox
  account: AccountSummary | undefined
  accountId: number | null
  ownEmails: string[]
  messages: MessageDetail[] | undefined
}): ReplyComposerController {
  const t = useT()
  const comp = usePaper((s) => s.comp)
  const setComp = usePaper((s) => s.setComp)
  const resetComp = usePaper((s) => s.resetComp)
  const toastNow = usePaper((s) => s.toastNow)
  const beginSend = useSendState((st) => st.begin)

  const voiceTag = useVoiceTag(accountId, account?.accountName ?? null)
  const signature = useAccountSignature(account)
  const composerRef = useRef<MailComposerHandle>(null)

  // Extra reply recipients (M90): opened via the + button in the reply-to
  // row; applied on send on top of the computed reply/reply-all set.
  const [extrasOpen, setExtrasOpen] = useState(false)
  const [extraTo, setExtraTo] = useState<string[]>([])
  const [extraCc, setExtraCc] = useState<string[]>([])
  const [extraBcc, setExtraBcc] = useState<string[]>([])
  const extraToText = useRef('')
  const extraCcText = useRef('')
  const extraBccText = useRef('')
  // Removed reply recipients (M97): only this makes it possible to reply to
  // someone other than the sender — the computed address is dropped, the new
  // one is added via the + row. Like the extras, thread-local and transient.
  const [droppedRecipients, setDroppedRecipients] = useState<string[]>([])
  // Typed recipient not yet turned into a chip — only as yes/no, so the
  // send enablement is right without re-rendering on every keystroke.
  const [hasPendingExtra, setHasPendingExtra] = useState(false)
  // OpenPGP for the reply: the user's choice, else encrypted when the thread
  // was encrypted (the quote must not go out in plain text), else automatic.
  const [encryptChoice, setEncryptChoice] = useState<boolean | undefined>(undefined)
  const threadEncrypted = (messages ?? []).some((m) => m.security?.encrypted)
  const replyEncrypt = encryptChoice ?? (threadEncrypted ? true : undefined)

  const resetExtras = useCallback((): void => {
    setExtrasOpen(false)
    setExtraTo([])
    setExtraCc([])
    setExtraBcc([])
    setDroppedRecipients([])
    setHasPendingExtra(false)
    extraToText.current = ''
    extraCcText.current = ''
    extraBccText.current = ''
  }, [])

  // Reset on thread switch: update state directly during render
  // (React pattern "adjusting state when a prop changes"), refs in the effect.
  const [extrasThreadKey, setExtrasThreadKey] = useState(threadKey)
  if (extrasThreadKey !== threadKey) {
    setExtrasThreadKey(threadKey)
    setExtrasOpen(false)
    setExtraTo([])
    setExtraCc([])
    setExtraBcc([])
    setDroppedRecipients([])
    setHasPendingExtra(false)
    setEncryptChoice(undefined)
  }
  useEffect(() => {
    extraToText.current = ''
    extraCcText.current = ''
    extraBccText.current = ''
  }, [threadKey])

  const onExtraTextChange = useCallback((field: ReplyExtraField, text: string): void => {
    if (field === 'to') extraToText.current = text
    else if (field === 'cc') extraCcText.current = text
    else extraBccText.current = text
    setHasPendingExtra(
      Boolean(
        extraToText.current.trim() || extraCcText.current.trim() || extraBccText.current.trim()
      )
    )
  }, [])

  const dropRecipient = useCallback((address: string): void => {
    setDroppedRecipients((prev) => [...prev, address])
  }, [])

  const restoreDroppedRecipients = useCallback((): void => {
    setDroppedRecipients([])
  }, [])

  const {
    bars,
    thinkingDraftId,
    hasRetryableRecording,
    finishListening,
    retryTranscription,
    startGeneration,
    clearRecording,
    cancelActive,
    invalidateAll
  } = useMailComposerSession<string>({
    listening: comp.mode === 'listening' && comp.threadKey === threadKey,
    composerRef,
    onListeningSeconds: (seconds) => {
      if (usePaper.getState().comp.mode === 'listening') setComp({ secs: seconds })
    },
    readDraftState: () => {
      const c = usePaper.getState().comp
      return {
        draftId: c.draftId,
        generationStarted: c.generationStarted,
        text: c.text
      }
    },
    isScopeActive: (scope) => usePaper.getState().comp.threadKey === scope,
    readListeningTarget: () => {
      const c = usePaper.getState().comp
      if (c.mode !== 'listening' || !c.threadKey) return null
      return { scope: c.threadKey, seconds: Math.max(1, c.secs) }
    },
    onBeginTranscribe: (_scope, seconds) => {
      const c = usePaper.getState().comp
      setComp({
        mode: 'transcribing',
        processingSeconds: seconds,
        originalText: c.text,
        originalHtml: c.html,
        resultKind: null,
        error: null,
        errorKind: null
      })
    },
    onNoRecording: (_scope, message) => {
      const current = usePaper.getState().comp
      setComp({
        mode: current.text.trim() ? 'ready' : 'idle',
        error: message,
        errorKind: null
      })
    },
    onTranscribed: (_scope, transcript, seconds) => {
      const current = usePaper.getState().comp
      if (!transcript) {
        setComp({
          mode: current.text.trim() ? 'ready' : 'idle',
          error: null,
          errorKind: null,
          resultKind: null
        })
        return false
      }
      const next = appendTranscriptDocument(current.text, current.html, transcript, false)
      setComp({
        mode: 'ready',
        text: next.text,
        html: next.html,
        transcript,
        processingSeconds: seconds,
        resultKind: 'transcribed',
        error: null,
        errorKind: null,
        manual: true,
        elaborated: false
      })
      return true
    },
    onTranscriptionError: (_scope, message, retryable) => {
      const current = usePaper.getState().comp
      setComp({
        mode: current.text.trim() ? 'ready' : 'idle',
        error: message,
        errorKind: 'transcription',
        ...(retryable ? { resultKind: null } : {})
      })
    },
    onDraftId: (scope, draftId) => {
      const current = usePaper.getState().comp
      if (current.threadKey === scope && current.mode === 'drafting') {
        setComp({ draftId })
      }
    },
    onDraftProgress: ({ text }) => {
      if (text === null) return
      setComp({
        text,
        html: '',
        mode: 'drafting',
        generationStarted: true
      })
    },
    onDraftDone: ({ text }) => {
      setComp({
        mode: 'ready',
        ...(text !== null ? { text, html: '' } : {}),
        resultKind: 'generated',
        error: null,
        errorKind: null,
        draftId: null,
        generationStarted: false,
        manual: false,
        elaborated: true
      })
    },
    onDraftError: (message) => {
      const current = usePaper.getState().comp
      setComp({
        mode: current.originalText.trim() ? 'ready' : 'idle',
        text: current.originalText,
        html: current.originalHtml,
        resultKind: null,
        error: message,
        errorKind: 'generation',
        generationStarted: false,
        draftId: null
      })
    },
    onGenerationStartError: (scope, message) => {
      const current = usePaper.getState().comp
      if (current.threadKey !== scope) return
      setComp({
        mode: current.originalText.trim() ? 'ready' : 'idle',
        text: current.originalText,
        html: current.originalHtml,
        resultKind: null,
        error: message,
        errorKind: 'generation',
        generationStarted: false,
        draftId: null,
        manual: true,
        elaborated: false
      })
    }
  })

  const savedDrafts = useDrafts()
  // Reply attachments (audit A2) live per thread in a session store
  const replyAttachments = useSlotAttachments(threadKey)
  const addReplyFiles = useCallback(
    (files: File[]): void => {
      if (!threadKey) return
      const store = useComposerAttachments.getState()
      const { accepted, rejected } = fitAttachments(store.bySlot[threadKey] ?? [], files)
      if (rejected) toastNow(t(rejected === 'tooMany' ? 'composeTooManyFiles' : 'composeTooLarge'))
      if (accepted.length === 0) return
      void readFiles(accepted)
        .then((list) => {
          useComposerAttachments.getState().add(threadKey, list)
          // An attachment alone opens the reply for this thread
          const c = usePaper.getState().comp
          if (c.threadKey !== threadKey) {
            resetComp()
            setComp({ threadKey })
          }
        })
        .catch(() => toastNow(t('composeAttachFailed')))
    },
    [threadKey, toastNow, t, resetComp, setComp]
  )

  const removeReplyAttachment = useCallback(
    (key: string): void => {
      if (threadKey) useComposerAttachments.getState().remove(threadKey, key)
    },
    [threadKey]
  )

  // Load the saved draft into the composer when opening the thread (M37).
  // A live buffer of another thread is saved by autosave in the process.
  useEffect(() => {
    if (!threadKey || mbox !== 'inbox') return
    const c = usePaper.getState().comp
    if (c.threadKey === threadKey) return
    if (c.mode !== 'idle' && c.mode !== 'ready') return
    const saved = savedDrafts.data?.find((d) => d.threadKey === threadKey)
    if (!saved) return
    resetComp()
    setComp({ mode: 'ready', threadKey, text: saved.text, html: saved.html, manual: true })
  }, [threadKey, mbox, savedDrafts.data, resetComp, setComp])

  const startDictation = useCallback((): void => {
    if (!threadKey || usePaper.getState().mbox !== 'inbox') return
    const c = usePaper.getState().comp
    if (
      c.threadKey === threadKey &&
      (c.mode === 'transcribing' || c.mode === 'drafting' || c.mode === 'sending')
    ) {
      return
    }
    const sameThread = c.threadKey === threadKey
    clearRecording()
    setComp({
      mode: 'listening',
      threadKey,
      transcript: '',
      secs: 0,
      processingSeconds: 0,
      text: sameThread ? c.text : '',
      html: sameThread ? c.html : '',
      originalText: '',
      originalHtml: '',
      resultKind: null,
      error: null,
      errorKind: null,
      draftId: null,
      generationStarted: false,
      reviseBase: null
    })
    requestAnimationFrame(() => composerRef.current?.focus())
  }, [clearRecording, setComp, threadKey])

  // The content of the shared editor is at once the message, the dictation
  // target and the starting point for a rewrite by the owl.
  const elaborate = useCallback((): void => {
    const c = usePaper.getState().comp
    if (
      usePaper.getState().mbox !== 'inbox' ||
      !c.threadKey ||
      c.threadKey !== threadKey ||
      c.mode === 'listening' ||
      c.mode === 'transcribing' ||
      c.mode === 'drafting' ||
      c.mode === 'sending'
    ) {
      return
    }
    const idea = c.text.trim()
    if (!idea) return
    const scope = c.threadKey
    setComp({
      mode: 'drafting',
      originalText: c.text,
      originalHtml: c.html,
      resultKind: null,
      error: null,
      errorKind: null,
      draftId: null,
      generationStarted: false,
      manual: false,
      elaborated: true,
      editing: false
    })
    startGeneration(scope, () => invoke('ai:draftReply', { threadKey: scope, idea }))
  }, [setComp, startGeneration, threadKey])

  const redraft = useCallback((): void => {
    elaborate()
  }, [elaborate])

  const manualReply = useCallback((): void => {
    if (!threadKey || usePaper.getState().mbox !== 'inbox') return
    const c = usePaper.getState().comp
    if (c.threadKey !== threadKey) {
      resetComp()
      setComp({ threadKey, replyAll: false })
    } else if (c.replyAll) {
      // r switches an open reply-all back to the sender
      setComp({ replyAll: false })
    }
    requestAnimationFrame(() => composerRef.current?.focus())
  }, [threadKey, resetComp, setComp])

  // Reply all (M80): like r, but with CC to the remaining original
  // recipients. Without further recipients it stays a normal reply + hint.
  const replyAllReply = useCallback((): void => {
    if (!threadKey || usePaper.getState().mbox !== 'inbox') return
    const all = messages ? buildReplyRecipients(messages, ownEmails, 'all') : null
    if (!all || all.cc.length === 0) {
      toastNow(t('toastReplyAllAlone'))
      manualReply()
      return
    }
    const c = usePaper.getState().comp
    if (c.threadKey !== threadKey) {
      resetComp()
      setComp({ threadKey, replyAll: true })
    } else if (!c.replyAll) {
      setComp({ replyAll: true })
    }
    requestAnimationFrame(() => composerRef.current?.focus())
  }, [threadKey, messages, ownEmails, toastNow, t, manualReply, resetComp, setComp])

  const sendDraft = useCallback(
    (force = false): void => {
      const c = usePaper.getState().comp
      if (
        usePaper.getState().mbox !== 'inbox' ||
        !c.threadKey ||
        c.threadKey !== threadKey ||
        !c.text.trim() ||
        c.mode === 'listening' ||
        c.mode === 'transcribing' ||
        c.mode === 'drafting' ||
        c.mode === 'sending' ||
        !messages ||
        !account
      ) {
        return
      }
      const reply = buildReplyRecipients(messages, ownEmails, c.replyAll ? 'all' : 'sender')
      if (!reply) return
      // Merge the extra recipients in, keeping each address in one field only
      // (to beats cc beats bcc) and never duplicating an address.
      const { to, cc, bcc } = mergeRecipientFields({
        to: [
          ...dropRecipients(reply.to, droppedRecipients),
          ...extraTo,
          ...parseAddresses(extraToText.current)
        ],
        cc: [
          ...dropRecipients(reply.cc, droppedRecipients),
          ...extraCc,
          ...parseAddresses(extraCcText.current)
        ],
        bcc: [...extraBcc, ...parseAddresses(extraBccText.current)]
      })
      // Everything removed and nothing added: better not send than send to
      // nobody — the send button is disabled in that case anyway.
      if (to.length + cc.length + bcc.length === 0) return
      const attachmentsNow = useComposerAttachments.getState().bySlot[c.threadKey] ?? []
      // Forgotten-attachment check (audit A2): the text promises a file, none is attached
      if (!force && attachmentsNow.length === 0 && mentionsAttachment(c.text)) {
        setComp({ error: t('composeForgotAttachment'), errorKind: 'attachment' })
        return
      }
      const subject = c.subject?.trim() ? c.subject.trim() : reply.subject
      const htmlBody = composerHtmlForSend(c.html, c.text)
      setComp({ mode: 'sending', error: null, errorKind: null })
      void invoke('compose:send', {
        accountId: account.id,
        to,
        cc,
        bcc,
        subject,
        textBody: c.text,
        htmlBody,
        replyToMessageId: reply.replyToMessageId,
        ...(replyEncrypt !== undefined ? { encrypt: replyEncrypt } : {}),
        ...(attachmentsNow.length > 0 ? { attachments: toOutgoing(attachmentsNow) } : {})
      })
        .then(({ outboxId, sendAt }) => {
          // Don't archive immediately: the thread is only hidden and archived
          // once the send has really gone out — undo brings it back
          // together with the draft (staging lives in the send store).
          beginSend({
            outboxId,
            sendAt,
            accountId: account.id,
            fromAddr: account.email,
            subject,
            to,
            archive: c.threadKey
              ? { threadKey: c.threadKey, messageIds: messages.map((m) => m.id) }
              : undefined
          })
          usePaper.getState().resetComp()
          useComposerAttachments.getState().clear(c.threadKey!)
          resetExtras()
        })
        .catch((err) => {
          const current = usePaper.getState().comp
          if (current.threadKey !== c.threadKey) return
          setComp({
            mode: 'ready',
            error: err instanceof Error ? err.message : String(err),
            errorKind: 'send'
          })
        })
    },
    [
      messages,
      account,
      ownEmails,
      beginSend,
      setComp,
      threadKey,
      extraTo,
      extraCc,
      extraBcc,
      droppedRecipients,
      resetExtras,
      replyEncrypt,
      t
    ]
  )

  const updateDocument = useCallback(
    (document: ComposerDocument): void => {
      if (!threadKey) return
      const c = usePaper.getState().comp
      if (c.threadKey !== threadKey) {
        resetComp()
        setComp({
          mode: document.text.trim() ? 'ready' : 'idle',
          threadKey,
          text: document.text,
          html: document.html,
          manual: true
        })
        return
      }
      setComp({
        mode: c.mode === 'listening' ? 'listening' : document.text.trim() ? 'ready' : 'idle',
        text: document.text,
        html: document.html,
        error: null,
        errorKind: null,
        manual: true
      })
    },
    [resetComp, setComp, threadKey]
  )

  const updateSubject = useCallback(
    (subject: string | null): void => {
      const c = usePaper.getState().comp
      if (c.threadKey !== threadKey) {
        resetComp()
        setComp({ threadKey, subject })
      } else {
        setComp({ subject })
      }
    },
    [resetComp, setComp, threadKey]
  )

  const restoreOriginal = useCallback((): void => {
    const c = usePaper.getState().comp
    if (c.threadKey !== threadKey || !c.resultKind) return
    setComp({
      mode: c.originalText.trim() ? 'ready' : 'idle',
      text: c.originalText,
      html: c.originalHtml,
      originalText: '',
      originalHtml: '',
      resultKind: null,
      error: null,
      errorKind: null,
      manual: true,
      elaborated: false
    })
    requestAnimationFrame(() => composerRef.current?.focus())
  }, [setComp, threadKey])

  const cancelTransient = useCallback((): void => {
    const c = usePaper.getState().comp
    if (c.threadKey !== threadKey || c.mode === 'sending') return
    cancelActive(c.mode === 'listening')
    if (c.mode === 'drafting') {
      setComp({
        mode: c.originalText.trim() ? 'ready' : 'idle',
        text: c.originalText,
        html: c.originalHtml,
        resultKind: null,
        error: null,
        errorKind: null,
        draftId: null,
        generationStarted: false
      })
    } else if (c.mode === 'listening' || c.mode === 'transcribing') {
      setComp({
        mode: c.text.trim() ? 'ready' : 'idle',
        error: null,
        errorKind: null,
        draftId: null
      })
    }
  }, [cancelActive, setComp, threadKey])

  const discardDraft = useCallback((): void => {
    if (usePaper.getState().comp.threadKey !== threadKey) return
    invalidateAll()
    if (threadKey) {
      removeDraft(threadKey)
      useComposerAttachments.getState().clear(threadKey)
    }
    resetComp()
    requestAnimationFrame(() => composerRef.current?.focus())
  }, [invalidateAll, resetComp, threadKey])

  const dismissError = useCallback((): void => {
    if (usePaper.getState().comp.threadKey === threadKey) {
      setComp({ error: null, errorKind: null })
    }
  }, [setComp, threadKey])

  const retryError = useCallback((): void => {
    const c = usePaper.getState().comp
    if (c.threadKey !== threadKey) return
    if (c.errorKind === 'transcription' && threadKey) retryTranscription(threadKey)
    else if (c.errorKind === 'generation') elaborate()
    else if (c.errorKind === 'send') sendDraft()
    else if (c.errorKind === 'attachment') sendDraft(true)
  }, [elaborate, retryTranscription, sendDraft, threadKey])

  const compHere = comp.threadKey === threadKey
  const composerDocument: ComposerDocument = compHere
    ? { text: comp.text, html: comp.html }
    : { text: '', html: '' }
  const composerActivity: ComposerActivity = !compHere
    ? 'idle'
    : comp.mode === 'drafting'
      ? draftActivity(thinkingDraftId)
      : comp.mode === 'ready'
        ? 'idle'
        : comp.mode
  const isReplyAll = compHere && comp.replyAll
  const replyOpen = compHere
  const replyTarget =
    account && messages
      ? buildReplyRecipients(messages, ownEmails, isReplyAll ? 'all' : 'sender')
      : null
  // Are there any further recipients at all? Controls the toggle in the row.
  const replyAllExtras =
    account && messages ? (buildReplyRecipients(messages, ownEmails, 'all')?.cc ?? []) : []
  // What remains after removal (M97). Display, send enablement and
  // sending read the same state so the row doesn't lie.
  const replyToLive = replyTarget ? dropRecipients(replyTarget.to, droppedRecipients) : []
  const replyCcLive = replyTarget ? dropRecipients(replyTarget.cc, droppedRecipients) : []
  const extraCount = extraTo.length + extraCc.length + extraBcc.length
  const hasRecipient = replyToLive.length + replyCcLive.length + extraCount > 0 || hasPendingExtra
  const canRetryError =
    comp.errorKind === 'attachment' ||
    comp.errorKind === 'generation' ||
    comp.errorKind === 'send' ||
    (comp.errorKind === 'transcription' && hasRetryableRecording)
  const composerError =
    compHere && comp.error
      ? {
          message: comp.error,
          ...(canRetryError ? { onRetry: retryError } : {}),
          ...(comp.errorKind === 'attachment' ? { retryLabel: t('composeSendAnyway') } : {}),
          onDismiss: dismissError
        }
      : null

  return {
    composerRef,
    comp,
    compHere,
    isReplyAll,
    replyOpen,
    voiceTag,
    signature,
    bars,
    composerDocument,
    composerActivity,
    composerError,
    replyTarget,
    replyAllExtras,
    replyToLive,
    replyCcLive,
    hasRecipient,
    replyAttachments,
    extrasOpen,
    setExtrasOpen,
    extraTo,
    setExtraTo,
    extraCc,
    setExtraCc,
    extraBcc,
    setExtraBcc,
    onExtraTextChange,
    droppedRecipients,
    dropRecipient,
    restoreDroppedRecipients,
    replyEncrypt,
    setEncryptChoice,
    startDictation,
    finishListening,
    cancelTransient,
    elaborate,
    redraft,
    manualReply,
    replyAllReply,
    sendDraft,
    updateDocument,
    updateSubject,
    restoreOriginal,
    discardDraft,
    dismissError,
    retryError,
    addReplyFiles,
    removeReplyAttachment
  }
}
