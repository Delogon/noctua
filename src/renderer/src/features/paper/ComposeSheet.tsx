import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { invoke } from '@renderer/lib/ipc'
import { useAccounts } from '@renderer/queries/accounts'
import { usePaper } from '@renderer/stores/paper'
import { useT } from '@renderer/lib/i18n'
import { useSendState } from '@renderer/stores/send'
import { useVoiceTag } from '@renderer/features/paper/useVoiceTag'
import { RecipientInput } from '@renderer/features/composer/RecipientInput'
import {
  MailComposerSurface,
  type ComposerError,
  type ComposerResultKind,
  type MailComposerHandle
} from '@renderer/features/composer/MailComposerSurface'
import { EncryptionToggle } from '@renderer/features/composer/EncryptionToggle'
import { composerHtmlForSend } from '@renderer/features/composer/composer-html'
import type { ComposerActivity } from '@renderer/features/composer/composer-state'
import { appendTranscriptDocument } from '@renderer/features/composer/composer-session'
import { useMailComposerSession } from '@renderer/features/composer/useMailComposerSession'
import { useAccountSignature } from '@renderer/features/composer/useAccountSignature'
import { draftActivity } from '@renderer/features/composer/draft-thinking'
import { FromAccountPicker } from '@renderer/features/composer/FromAccountPicker'
import { FROM_AUTOPILOT_NOTE_MS, planAutoSwitch } from '@renderer/features/composer/from-autopilot'
import { classifyAddress, parseAddresses } from '@renderer/features/composer/address-check'
import {
  isComposeDraftEmpty,
  loadComposeDraft,
  saveComposeDraft,
  type ComposeDraft
} from '@renderer/lib/composeDraft'
import { mentionsAttachment } from '@renderer/lib/forward'
import {
  NEW_MESSAGE_SLOT,
  fitAttachments,
  readFiles,
  toOutgoing,
  useComposerAttachments,
  useSlotAttachments,
  type ComposerAttachment
} from '@renderer/lib/outgoing-attachments'
import { toast } from '@renderer/stores/toast'

type ComposeMode = 'idle' | 'listening' | 'transcribing' | 'drafting'
type FailureKind = 'transcription' | 'generation' | 'send' | 'attachment'

interface CompositionResult {
  originalBody: string
  originalSubject: string
  originalHtml: string
  resultKind: ComposerResultKind | null
}

interface ComposerFailure {
  kind: FailureKind
  message: string
  retryable: boolean
}

/**
 * The new-message screen and the reply field use the same composer
 * surface. Recipients, sender choice and subject remain here as adapters.
 */
export function ComposeSheet(): React.JSX.Element {
  const t = useT()
  const accounts = useAccounts()
  const beginSend = useSendState((state) => state.begin)
  const { toastNow, setView } = usePaper()

  const [fromId, setFromId] = useState<number | null>(null)
  const [to, setTo] = useState<string[]>([])
  const [toText, setToText] = useState('')
  const [cc, setCc] = useState<string[]>([])
  const [ccText, setCcText] = useState('')
  const [bcc, setBcc] = useState<string[]>([])
  const [bccText, setBccText] = useState('')
  // OpenPGP: undefined = automatic (encrypt when every recipient has a key)
  const [encrypt, setEncrypt] = useState<boolean | undefined>(undefined)
  const [showCc, setShowCc] = useState(false)
  const [showBcc, setShowBcc] = useState(false)
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [bodyHtml, setBodyHtml] = useState('')
  const [mode, setMode] = useState<ComposeMode>('idle')
  const [listeningSeconds, setListeningSeconds] = useState(0)
  const [processingSeconds, setProcessingSeconds] = useState(0)
  const [compositionResult, setCompositionResult] = useState<CompositionResult | null>(null)
  const [failure, setFailure] = useState<ComposerFailure | null>(null)
  const [sending, setSending] = useState(false)
  // Accent note when the account autopilot switched the FROM account (Design 3a)
  const [autoNote, setAutoNote] = useState<{ name: string; addr: string } | null>(null)

  const surfaceRef = useRef<MailComposerHandle>(null)
  const draftIdRef = useRef<string | null>(null)
  const generationStartedRef = useRef(false)
  const activeOriginalRef = useRef<{
    body: string
    subject: string
    html: string
  } | null>(null)
  const bodyValueRef = useRef('')
  const bodyHtmlRef = useRef('')
  const fromManuallySelectedRef = useRef(false)
  const replyToRef = useRef<number | null>(null)
  const draftLoadedRef = useRef(false)
  const skipDraftSaveRef = useRef(false)
  const draftRef = useRef<ComposeDraft | null>(null)

  const attachments = useSlotAttachments(NEW_MESSAGE_SLOT)
  const addFiles = useCallback(
    (files: File[]): void => {
      const store = useComposerAttachments.getState()
      const { accepted, rejected } = fitAttachments(store.bySlot[NEW_MESSAGE_SLOT] ?? [], files)
      if (rejected) toastNow(t(rejected === 'tooMany' ? 'composeTooManyFiles' : 'composeTooLarge'))
      if (accepted.length === 0) return
      void readFiles(accepted)
        .then((list) => useComposerAttachments.getState().add(NEW_MESSAGE_SLOT, list))
        .catch(() => toastNow(t('composeAttachFailed')))
    },
    [toastNow, t]
  )

  const replaceBody = useCallback((text: string, html = ''): void => {
    bodyValueRef.current = text
    bodyHtmlRef.current = html
    setBody(text)
    setBodyHtml(html)
  }, [])

  const resetGenerationState = useCallback((): void => {
    draftIdRef.current = null
    activeOriginalRef.current = null
    generationStartedRef.current = false
  }, [])

  const restoreFailedGeneration = useCallback(
    (message: string): void => {
      const original = activeOriginalRef.current
      if (original) {
        replaceBody(original.body, original.html)
        setSubject(original.subject)
      }
      resetGenerationState()
      setCompositionResult(null)
      setFailure({ kind: 'generation', message, retryable: true })
      setMode('idle')
    },
    [replaceBody, resetGenerationState]
  )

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
  } = useMailComposerSession<'compose'>({
    listening: mode === 'listening',
    composerRef: surfaceRef,
    onListeningSeconds: (seconds) => setListeningSeconds(seconds),
    readDraftState: () => ({
      draftId: draftIdRef.current,
      generationStarted: generationStartedRef.current,
      text: bodyValueRef.current
    }),
    isScopeActive: () => true,
    readListeningTarget: () =>
      mode === 'listening'
        ? { scope: 'compose' as const, seconds: Math.max(1, listeningSeconds) }
        : null,
    onBeginTranscribe: (_scope, seconds) => {
      setProcessingSeconds(seconds)
      setFailure(null)
      setMode('transcribing')
    },
    onNoRecording: (_scope, message) => {
      setFailure({ kind: 'transcription', message, retryable: false })
      setMode('idle')
    },
    onTranscribed: (_scope, transcript) => {
      if (!transcript) {
        setFailure({
          kind: 'transcription',
          message: t('composerNoRecording'),
          retryable: true
        })
        setMode('idle')
        return false
      }
      const originalBody = bodyValueRef.current
      const originalHtml = bodyHtmlRef.current
      const doc = appendTranscriptDocument(originalBody, originalHtml, transcript, true)
      replaceBody(doc.text, doc.html)
      setCompositionResult({
        originalBody,
        originalSubject: subject,
        originalHtml,
        resultKind: 'transcribed'
      })
      setMode('idle')
      return true
    },
    onTranscriptionError: (_scope, message) => {
      setFailure({ kind: 'transcription', message, retryable: true })
      setMode('idle')
    },
    onDraftId: (_scope, draftId) => {
      draftIdRef.current = draftId
    },
    onDraftProgress: ({ text, generationStarted, subject: nextSubject, compositionMode }) => {
      if (compositionMode) {
        setCompositionResult((current) =>
          current ? { ...current, resultKind: compositionMode } : current
        )
      }
      if (nextSubject) setSubject((current) => (current.trim() ? current : nextSubject))
      generationStartedRef.current = generationStarted
      if (text !== null) replaceBody(text)
    },
    onDraftDone: ({ text, subject: nextSubject, compositionMode }) => {
      if (compositionMode) {
        setCompositionResult((current) =>
          current ? { ...current, resultKind: compositionMode } : current
        )
      }
      if (nextSubject) setSubject((current) => (current.trim() ? current : nextSubject))
      if (text !== null) replaceBody(text)
      resetGenerationState()
      setMode('idle')
    },
    onDraftError: restoreFailedGeneration,
    onGenerationStartError: (_scope, message) => restoreFailedGeneration(message)
  })

  const accs = accounts.data ?? []
  const account = accs.find((candidate) => candidate.id === fromId) ?? accs[0]
  const voiceTag = useVoiceTag(account?.id ?? null, account?.accountName ?? null)
  const signature = useAccountSignature(account)

  // Mirror the effective account for the autopilot — the lookup is async
  // and must not compare against a stale state
  const effectiveAccountIdRef = useRef<number | null>(null)
  useEffect(() => {
    effectiveAccountIdRef.current = account?.id ?? null
  })

  const toList = useMemo(() => [...to, ...parseAddresses(toText)], [to, toText])
  const canSend = Boolean(account && toList.length > 0 && body.trim() && !sending)

  // Carry the current state as a draft — for debounced saving and the unmount flush
  useEffect(() => {
    draftRef.current = {
      accountId: account?.id ?? null,
      to: [...new Set(toList)],
      cc: [...new Set([...cc, ...parseAddresses(ccText)])],
      bcc: [...new Set([...bcc, ...parseAddresses(bccText)])],
      subject,
      body,
      html: bodyHtml,
      replyToMessageId: replyToRef.current ?? undefined,
      // Forwarded attachments are references and survive a restart; added
      // files only live in the session store.
      forwardAttachments: attachments.filter((a) => a.source.kind === 'forward')
    }
  })

  const applyDraft = useCallback(
    (draft: ComposeDraft): void => {
      if (draft.accountId !== null) {
        // Keep the draft's account — don't let the recipient autopilot override it
        fromManuallySelectedRef.current = true
        setFromId(draft.accountId)
      }
      setTo(draft.to)
      setCc(draft.cc)
      setBcc(draft.bcc)
      setSubject(draft.subject)
      replaceBody(draft.body, draft.html)
      replyToRef.current = draft.replyToMessageId ?? null
    },
    [replaceBody]
  )

  // Restore a saved draft (e.g. after clicking a mail or undo). A forward
  // seed wins; an unsent draft it displaces can be brought back from the toast.
  useEffect(() => {
    const seed = usePaper.getState().composeSeed
    if (seed) usePaper.getState().setComposeSeed(null)
    void loadComposeDraft()
      .then((draft) => {
        if (seed) {
          const displacedAttachments: ComposerAttachment[] =
            useComposerAttachments.getState().bySlot[NEW_MESSAGE_SLOT] ?? []
          applyDraft({
            accountId: seed.accountId,
            to: [],
            cc: [],
            bcc: [],
            subject: seed.subject,
            body: seed.body,
            html: ''
          })
          useComposerAttachments.getState().set(NEW_MESSAGE_SLOT, seed.attachments)
          if (seed.encrypt) setEncrypt(true)
          if (draft && !isComposeDraftEmpty(draft)) {
            toast.action(
              t('composeDraftSetAside'),
              {
                label: t('composeDraftBringBack'),
                run: () => {
                  applyDraft(draft)
                  useComposerAttachments.getState().set(NEW_MESSAGE_SLOT, displacedAttachments)
                }
              },
              10_000
            )
          }
          return
        }
        if (!draft) return
        applyDraft(draft)
        if (draft.forwardAttachments && draft.forwardAttachments.length > 0) {
          const present = useComposerAttachments.getState().bySlot[NEW_MESSAGE_SLOT] ?? []
          if (present.length === 0) {
            useComposerAttachments.getState().set(NEW_MESSAGE_SLOT, draft.forwardAttachments)
          }
        }
        toastNow(t('composeDraftRestored'))
      })
      .finally(() => {
        draftLoadedRef.current = true
      })
  }, [applyDraft, toastNow, t])

  // Save the draft continuously (debounced) — send/discard delete it explicitly
  useEffect(() => {
    if (!draftLoadedRef.current || skipDraftSaveRef.current) return
    const timer = setTimeout(() => {
      if (skipDraftSaveRef.current) return
      const draft = draftRef.current
      if (draft) void saveComposeDraft(isComposeDraftEmpty(draft) ? null : draft)
    }, 800)
    return () => clearTimeout(timer)
  }, [to, toText, cc, ccText, bcc, bccText, subject, body, bodyHtml, fromId, attachments])

  // On closing the composer (mail click, Esc, view switch) save immediately
  useEffect(
    () => () => {
      if (skipDraftSaveRef.current || !draftLoadedRef.current) return
      const draft = draftRef.current
      if (draft) void saveComposeDraft(isComposeDraftEmpty(draft) ? null : draft)
    },
    []
  )

  const switchAccount = (id: number): void => {
    fromManuallySelectedRef.current = true
    setFromId(id)
    // Manual choice wins — and suppresses the autopilot note (Design 3a)
    setAutoNote(null)
  }

  // New messages follow the mailbox last used for the first recipient.
  // If the automation switches the visible account, it briefly announces it;
  // a manual selection takes precedence for this draft.
  useEffect(() => {
    // Only query plausible addresses — dubious chips (jonas@web) have
    // no history and would fail the IPC email validation
    const recipient = [...to, ...parseAddresses(toText)].find(
      (address) => classifyAddress(address) === 'ok'
    )
    if (!recipient || fromManuallySelectedRef.current) return
    let canceled = false
    void invoke('contacts:preferredAccount', { addr: recipient })
      .then(({ accountId }) => {
        if (canceled) return
        const plan = planAutoSwitch({
          preferredAccountId: accountId,
          currentAccountId: effectiveAccountIdRef.current,
          manuallySelected: fromManuallySelectedRef.current,
          accountIds: (accounts.data ?? []).map((candidate) => candidate.id)
        })
        if (!plan) return
        setFromId(plan.accountId)
        if (plan.showNote) {
          const target = accounts.data?.find((candidate) => candidate.id === plan.accountId)
          if (target) setAutoNote({ name: target.accountName, addr: recipient })
        }
      })
      .catch(() => {})
    return () => {
      canceled = true
    }
  }, [to, toText, accounts.data])

  // Hide the autopilot note again after ~4 s
  useEffect(() => {
    if (!autoNote) return
    const timer = setTimeout(() => setAutoNote(null), FROM_AUTOPILOT_NOTE_MS)
    return () => clearTimeout(timer)
  }, [autoNote])

  // Esc files the draft away and returns to the inbox (Design 3a).
  // It is saved by the unmount flush above — here we just say so honestly.
  useEffect(() => {
    const onComposeAction = (event: Event): void => {
      if ((event as CustomEvent).detail !== 'escape') return
      const draft = draftRef.current
      if (draft && !isComposeDraftEmpty(draft)) toastNow(t('composeDraftFiled'))
      setView('inbox')
    }
    window.addEventListener('paper:compose', onComposeAction)
    return () => window.removeEventListener('paper:compose', onComposeAction)
  }, [setView, t, toastNow])

  const draftFromIdea = useCallback((): void => {
    if (!account) return
    const idea = bodyValueRef.current.trim()
    if (!idea) {
      toastNow(t('toastNoIdea'))
      return
    }

    const original = {
      body: bodyValueRef.current,
      subject,
      html: bodyHtmlRef.current
    }
    draftIdRef.current = null
    activeOriginalRef.current = original
    generationStartedRef.current = false
    setCompositionResult({
      originalBody: original.body,
      originalSubject: original.subject,
      originalHtml: original.html,
      resultKind: null
    })
    setFailure(null)
    setMode('drafting')

    startGeneration('compose', () =>
      invoke('ai:draftNew', {
        accountId: account.id,
        to: toList,
        subject,
        idea
      })
    )
  }, [account, startGeneration, subject, t, toastNow, toList])

  const startDictation = useCallback((): void => {
    clearRecording()
    setFailure(null)
    setListeningSeconds(0)
    setMode('listening')
  }, [clearRecording])

  const cancelTransient = useCallback((): void => {
    cancelActive(mode === 'listening')
    if (mode === 'drafting') {
      const original = activeOriginalRef.current
      if (original) {
        replaceBody(original.body, original.html)
        setSubject(original.subject)
      }
      resetGenerationState()
      setCompositionResult(null)
    }
    setMode('idle')
  }, [cancelActive, mode, replaceBody, resetGenerationState])

  const restoreOriginal = useCallback((): void => {
    if (!compositionResult) return
    replaceBody(compositionResult.originalBody, compositionResult.originalHtml)
    setSubject(compositionResult.originalSubject)
    setCompositionResult(null)
    requestAnimationFrame(() => surfaceRef.current?.focus())
  }, [compositionResult, replaceBody])

  const send = useCallback(
    (force = false): void => {
      if (sending || !account) return
      if (toList.length === 0) {
        toastNow(t('toastNoRecipient'))
        return
      }
      if (!bodyValueRef.current.trim()) return
      const attachmentsNow = useComposerAttachments.getState().bySlot[NEW_MESSAGE_SLOT] ?? []
      if (!force && attachmentsNow.length === 0 && mentionsAttachment(bodyValueRef.current)) {
        setFailure({ kind: 'attachment', message: t('composeForgotAttachment'), retryable: true })
        return
      }

      setFailure(null)
      setSending(true)
      const htmlBody = bodyHtmlRef.current.trim()
        ? composerHtmlForSend(bodyHtmlRef.current, bodyValueRef.current)
        : undefined
      void invoke('compose:send', {
        accountId: account.id,
        to: toList,
        cc: [...cc, ...parseAddresses(ccText)],
        bcc: [...bcc, ...parseAddresses(bccText)],
        subject,
        textBody: bodyValueRef.current,
        htmlBody,
        replyToMessageId: replyToRef.current ?? undefined,
        ...(encrypt !== undefined ? { encrypt } : {}),
        ...(attachmentsNow.length > 0 ? { attachments: toOutgoing(attachmentsNow) } : {})
      })
        .then(({ outboxId, sendAt }) => {
          skipDraftSaveRef.current = true
          void saveComposeDraft(null)
          useComposerAttachments.getState().clear(NEW_MESSAGE_SLOT)
          beginSend({
            outboxId,
            sendAt,
            accountId: account.id,
            fromAddr: account.email,
            subject,
            to: toList
          })
          setView('inbox')
        })
        .catch((error) => {
          setFailure({
            kind: 'send',
            message: error instanceof Error ? error.message : String(error),
            retryable: true
          })
          setSending(false)
        })
    },
    [
      account,
      bcc,
      bccText,
      beginSend,
      cc,
      ccText,
      encrypt,
      sending,
      setView,
      subject,
      t,
      toList,
      toastNow
    ]
  )

  const retryFailure = useCallback((): void => {
    if (failure?.kind === 'transcription' && hasRetryableRecording) {
      retryTranscription('compose')
    } else if (failure?.kind === 'generation') {
      draftFromIdea()
    } else if (failure?.kind === 'send') {
      send()
    } else if (failure?.kind === 'attachment') {
      send(true)
    }
  }, [draftFromIdea, failure?.kind, hasRetryableRecording, retryTranscription, send])

  const discard = useCallback((): void => {
    invalidateAll()
    skipDraftSaveRef.current = true
    void saveComposeDraft(null)
    useComposerAttachments.getState().clear(NEW_MESSAGE_SLOT)
    setView('inbox')
  }, [invalidateAll, setView])

  const activity: ComposerActivity = sending
    ? 'sending'
    : mode === 'drafting'
      ? draftActivity(thinkingDraftId)
      : mode

  const surfaceError: ComposerError | null = failure
    ? {
        message: failure.message,
        onRetry: failure.retryable ? retryFailure : undefined,
        ...(failure.kind === 'attachment' ? { retryLabel: t('composeSendAnyway') } : {}),
        onDismiss: () => setFailure(null)
      }
    : null

  const fieldLabel: CSSProperties = {
    width: 52,
    flex: 'none',
    font: '500 var(--fs-xs) var(--mono)',
    letterSpacing: 0,
    color: 'var(--muted)',
    paddingTop: 4
  }

  // E4 (UX audit): ⌘⇧C / ⌘⇧B reveal CC and BCC, so the reveal buttons can stay
  // out of the tab order and Tab goes from To straight to Subject.
  const revealShortcut = (event: React.KeyboardEvent): void => {
    if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey) return
    const key = event.key.toLowerCase()
    if (key === 'c') setShowCc(true)
    else if (key === 'b') setShowBcc(true)
    else return
    event.preventDefault()
    event.stopPropagation()
  }

  return (
    <div
      className="sheet-card flex min-w-0 flex-1 flex-col overflow-y-auto"
      style={{ padding: '24px 28px' }}
      onKeyDown={revealShortcut}
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
        <div style={{ font: '500 var(--fs-xl) var(--serif)', whiteSpace: 'nowrap' }}>
          {t('composeHead')}
        </div>
        <div className="mmeta" style={{ letterSpacing: 0, flex: '1 1 140px', minWidth: 0 }}>
          {t('composeSub')}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--faint)' }}>
            {t('composeFrom')}
          </span>
          <FromAccountPicker accounts={accs} account={account} onSelect={switchAccount} />
        </div>
      </div>

      {autoNote && (
        <div
          role="status"
          style={{ font: '400 var(--fs-xs) var(--mono)', color: 'var(--ac)', marginTop: 10 }}
        >
          {t('composeAutoSwitched', { name: autoNote.name, addr: autoNote.addr })}
        </div>
      )}

      <div style={{ marginTop: autoNote ? 12 : 16, borderTop: '1px solid var(--hairline)' }}>
        <div
          className="flex items-start gap-3"
          style={{ padding: '8px 0', borderBottom: '1px solid var(--hairline-light)' }}
        >
          <span style={fieldLabel}>{t('composeTo')}</span>
          <div className="min-w-0 flex-1">
            <RecipientInput
              label=""
              chips={to}
              onChipsChange={setTo}
              onTextChange={setToText}
              placeholder={t('composeToPh')}
              autoFocus
            />
          </div>
          <div className="flex flex-none gap-2" style={{ paddingTop: 3 }}>
            {!showCc && cc.length === 0 && !ccText && (
              <button
                type="button"
                onClick={() => setShowCc(true)}
                className="composer-reveal-btn"
                tabIndex={-1}
                title={t('composeRevealCcHint')}
                aria-keyshortcuts="Meta+Shift+C"
              >
                + CC
              </button>
            )}
            {!showBcc && bcc.length === 0 && !bccText && (
              <button
                type="button"
                onClick={() => setShowBcc(true)}
                className="composer-reveal-btn"
                tabIndex={-1}
                title={t('composeRevealBccHint')}
                aria-keyshortcuts="Meta+Shift+B"
              >
                + BCC
              </button>
            )}
          </div>
        </div>
        {(showCc || cc.length > 0 || ccText) && (
          <div
            className="flex items-start gap-3"
            style={{ padding: '8px 0', borderBottom: '1px solid var(--hairline-light)' }}
          >
            <span style={fieldLabel}>{t('composeCc')}</span>
            <div className="min-w-0 flex-1">
              <RecipientInput
                label=""
                chips={cc}
                onChipsChange={setCc}
                onTextChange={setCcText}
                autoFocus
              />
            </div>
            {cc.length === 0 && !ccText && (
              <button
                type="button"
                onClick={() => setShowCc(false)}
                className="composer-reveal-btn"
                aria-label={t('composeHideCc')}
              >
                ×
              </button>
            )}
          </div>
        )}
        {(showBcc || bcc.length > 0 || bccText) && (
          <div
            className="flex items-start gap-3"
            style={{ padding: '8px 0', borderBottom: '1px solid var(--hairline-light)' }}
          >
            <span style={fieldLabel}>{t('composeBcc')}</span>
            <div className="min-w-0 flex-1">
              <RecipientInput
                label=""
                chips={bcc}
                onChipsChange={setBcc}
                onTextChange={setBccText}
                autoFocus
              />
            </div>
            {bcc.length === 0 && !bccText && (
              <button
                type="button"
                onClick={() => setShowBcc(false)}
                className="composer-reveal-btn"
                aria-label={t('composeHideBcc')}
              >
                ×
              </button>
            )}
          </div>
        )}
        <div
          className="flex items-baseline gap-3"
          style={{ padding: '10px 0', borderBottom: '1px solid var(--hairline)' }}
        >
          <span style={fieldLabel}>{t('composeSubject')}</span>
          <input
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            placeholder={t('composeSubjectPh')}
            className="min-w-0 flex-1"
            style={{
              border: 'none',
              outline: 'none',
              background: 'transparent',
              font: '500 var(--fs-base) var(--serif)',
              color: 'var(--ink)'
            }}
            spellCheck={false}
          />
        </div>
      </div>

      <MailComposerSurface
        ref={surfaceRef}
        variant="new"
        document={{ text: body, html: bodyHtml }}
        activity={activity}
        recordingSeconds={listeningSeconds}
        processingSeconds={processingSeconds}
        audioBars={bars}
        placeholder={t('composerNewPlaceholder')}
        voiceTag={voiceTag}
        signatureConfig={signature.config}
        signatureText={signature.text}
        resultKind={compositionResult?.resultKind}
        error={surfaceError}
        canSend={canSend}
        sendNote={subject.trim() ? null : t('composeNoSubject')}
        securityControl={
          <EncryptionToggle
            accountId={account?.id ?? null}
            recipients={[
              ...toList,
              ...cc,
              ...parseAddresses(ccText),
              ...bcc,
              ...parseAddresses(bccText)
            ]}
            encrypt={encrypt}
            onChange={setEncrypt}
          />
        }
        onDocumentChange={(nextDocument) => {
          replaceBody(nextDocument.text, nextDocument.html)
          setFailure(null)
          if (compositionResult?.resultKind) setCompositionResult(null)
        }}
        onStartDictation={startDictation}
        onStopDictation={finishListening}
        onCancelTransient={cancelTransient}
        onGenerate={draftFromIdea}
        onSend={() => send()}
        attachments={attachments}
        onAddFiles={addFiles}
        onRemoveAttachment={(key) =>
          useComposerAttachments.getState().remove(NEW_MESSAGE_SLOT, key)
        }
        onRestoreOriginal={compositionResult ? restoreOriginal : undefined}
        onDiscard={discard}
        onErrorMessage={toastNow}
      />
    </div>
  )
}
