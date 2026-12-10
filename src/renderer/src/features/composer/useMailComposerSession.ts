import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke, onPush } from '@renderer/lib/ipc'
import { useT } from '@renderer/lib/i18n'
import { useListeningAudio } from '@renderer/features/paper/useListeningAudio'
import { useDraftThinking } from './draft-thinking'
import type { MailComposerHandle } from './MailComposerSurface'
import { elapsedListeningSeconds, stepDraftChunk, type DraftChunkPayload } from './composer-session'

export interface DraftStreamState {
  draftId: string | null
  generationStarted: boolean
  text: string
}

export interface DraftProgressUpdate {
  text: string | null
  generationStarted: boolean
  subject: string | null
  compositionMode: 'dictation' | 'idea' | null
}

export interface DraftDoneUpdate {
  text: string | null
  subject: string | null
  compositionMode: 'dictation' | 'idea' | null
}

export interface MailComposerSessionOptions<TScope> {
  listening: boolean
  composerRef: React.RefObject<MailComposerHandle | null>
  onListeningSeconds: (seconds: number) => void
  readDraftState: () => DraftStreamState
  isScopeActive: (scope: TScope) => boolean
  readListeningTarget: () => { scope: TScope; seconds: number } | null
  onBeginTranscribe: (scope: TScope, seconds: number) => void
  onNoRecording: (scope: TScope, message: string) => void
  /** Return true when non-empty transcript was applied so retry state clears and editor focuses. */
  onTranscribed: (scope: TScope, transcript: string, seconds: number) => boolean
  onTranscriptionError: (scope: TScope, message: string, retryable: boolean) => void
  onDraftId: (scope: TScope, draftId: string) => void
  onDraftProgress: (update: DraftProgressUpdate) => void
  onDraftDone: (update: DraftDoneUpdate) => void
  onDraftError: (message: string) => void
  onGenerationStartError: (scope: TScope, message: string) => void
}

export interface MailComposerSession<TScope> {
  bars: number[]
  thinkingDraftId: string | null
  hasRetryableRecording: boolean
  finishListening: () => void
  retryTranscription: (currentScope: TScope) => void
  startGeneration: (scope: TScope, request: () => Promise<{ draftId: string }>) => void
  clearRecording: () => void
  invalidateGeneration: () => void
  cancelActive: (stopListening: boolean) => void
  invalidateAll: () => void
}

/**
 * Shared headless session controller for dictation, retryable WAV upload,
 * listening elapsed timer, thinking-indicator lifecycle and `ai:draftChunk`
 * streaming across the reply, compose and waiting-nudge composers.
 */
export function useMailComposerSession<TScope>(
  options: MailComposerSessionOptions<TScope>
): MailComposerSession<TScope> {
  const t = useT()
  const thinkingDraftId = useDraftThinking((state) => state.draftId)
  const { bars, takeRecording } = useListeningAudio(options.listening)

  const optionsRef = useRef(options)
  useEffect(() => {
    optionsRef.current = options
  })

  const transcriptionOpRef = useRef(0)
  const generationRequestRef = useRef(0)
  const lastRecordingRef = useRef<{ blob: Blob; scope: TScope; seconds: number } | null>(null)
  const [hasRetryableRecording, setHasRetryableRecording] = useState(false)

  useEffect(() => {
    return () => {
      transcriptionOpRef.current += 1
      generationRequestRef.current += 1
    }
  }, [])

  // Drift-free elapsed clock while listening
  useEffect(() => {
    if (!options.listening) return
    const startedAt = Date.now()
    let lastSent = 0
    const timer = setInterval(() => {
      const elapsed = elapsedListeningSeconds(startedAt, Date.now())
      if (elapsed !== lastSent) {
        lastSent = elapsed
        optionsRef.current.onListeningSeconds(elapsed)
      }
    }, 250)
    return () => clearInterval(timer)
  }, [options.listening])

  // Stream AI draft chunks + thinking status for the active draftId
  useEffect(
    () =>
      onPush('ai:draftChunk', (payload: DraftChunkPayload) => {
        const draftState = optionsRef.current.readDraftState()
        const step = stepDraftChunk({
          activeDraftId: draftState.draftId,
          generationStarted: draftState.generationStarted,
          currentText: draftState.text,
          payload,
          emptyGenerationError: t('composerGenerationError')
        })
        if (step.kind === 'ignore') return
        if (step.thinking === 'mark') useDraftThinking.getState().mark(step.draftId)
        else if (step.thinking === 'clear') useDraftThinking.getState().clear(step.draftId)

        if (step.kind === 'thinking') return
        if (step.kind === 'error') {
          optionsRef.current.onDraftError(step.message)
          return
        }
        if (step.kind === 'progress') {
          optionsRef.current.onDraftProgress({
            text: step.text,
            generationStarted: step.generationStarted,
            subject: step.subject,
            compositionMode: step.compositionMode
          })
          return
        }
        optionsRef.current.onDraftDone({
          text: step.text,
          subject: step.subject,
          compositionMode: step.compositionMode
        })
        requestAnimationFrame(() => optionsRef.current.composerRef.current?.focus())
      }),
    [t]
  )

  const processRecording = useCallback(
    (blob: Blob, scope: TScope, seconds: number, operation: number): void => {
      void (async () => {
        const { blobToWavBase64 } = await import('@renderer/lib/wav')
        const audioBase64 = await blobToWavBase64(blob)
        const result = await invoke('ai:transcribe', { audioBase64, format: 'wav' })
        if (transcriptionOpRef.current !== operation) return
        if (!optionsRef.current.isScopeActive(scope)) return
        const applied = optionsRef.current.onTranscribed(scope, result.text.trim(), seconds)
        if (applied) {
          lastRecordingRef.current = null
          setHasRetryableRecording(false)
          requestAnimationFrame(() => optionsRef.current.composerRef.current?.focus())
        }
      })().catch((err: unknown) => {
        if (transcriptionOpRef.current !== operation) return
        if (!optionsRef.current.isScopeActive(scope)) return
        optionsRef.current.onTranscriptionError(
          scope,
          err instanceof Error ? err.message : String(err),
          true
        )
      })
    },
    []
  )

  const finishListening = useCallback((): void => {
    const target = optionsRef.current.readListeningTarget()
    if (!target) return
    const { scope, seconds } = target
    const operation = ++transcriptionOpRef.current
    optionsRef.current.onBeginTranscribe(scope, seconds)
    void takeRecording()
      .then((blob) => {
        if (transcriptionOpRef.current !== operation) return
        if (!blob) {
          optionsRef.current.onNoRecording(scope, t('composerNoRecording'))
          return
        }
        lastRecordingRef.current = { blob, scope, seconds }
        setHasRetryableRecording(true)
        processRecording(blob, scope, seconds, operation)
      })
      .catch((err: unknown) => {
        if (transcriptionOpRef.current !== operation) return
        optionsRef.current.onTranscriptionError(
          scope,
          err instanceof Error ? err.message : String(err),
          false
        )
      })
  }, [processRecording, t, takeRecording])

  const retryTranscription = useCallback(
    (currentScope: TScope): void => {
      const recording = lastRecordingRef.current
      if (!recording || recording.scope !== currentScope) return
      const operation = ++transcriptionOpRef.current
      optionsRef.current.onBeginTranscribe(recording.scope, recording.seconds)
      processRecording(recording.blob, recording.scope, recording.seconds, operation)
    },
    [processRecording]
  )

  const startGeneration = useCallback(
    (scope: TScope, request: () => Promise<{ draftId: string }>): void => {
      const requestId = ++generationRequestRef.current
      void request()
        .then(({ draftId }) => {
          if (generationRequestRef.current !== requestId) return
          optionsRef.current.onDraftId(scope, draftId)
        })
        .catch((err: unknown) => {
          if (generationRequestRef.current !== requestId) return
          optionsRef.current.onGenerationStartError(
            scope,
            err instanceof Error ? err.message : String(err)
          )
        })
    },
    []
  )

  const clearRecording = useCallback((): void => {
    lastRecordingRef.current = null
    setHasRetryableRecording(false)
  }, [])

  const invalidateGeneration = useCallback((): void => {
    const draftId = optionsRef.current.readDraftState().draftId
    if (draftId) useDraftThinking.getState().clear(draftId)
    generationRequestRef.current += 1
  }, [])

  const cancelActive = useCallback(
    (stopListening: boolean): void => {
      const draftId = optionsRef.current.readDraftState().draftId
      if (draftId) useDraftThinking.getState().clear(draftId)
      transcriptionOpRef.current += 1
      generationRequestRef.current += 1
      if (stopListening) void takeRecording()
    },
    [takeRecording]
  )

  const invalidateAll = useCallback((): void => {
    const draftId = optionsRef.current.readDraftState().draftId
    if (draftId) useDraftThinking.getState().clear(draftId)
    transcriptionOpRef.current += 1
    generationRequestRef.current += 1
    clearRecording()
  }, [clearRecording])

  return {
    bars,
    thinkingDraftId,
    hasRetryableRecording,
    finishListening,
    retryTranscription,
    startGeneration,
    clearRecording,
    invalidateGeneration,
    cancelActive,
    invalidateAll
  }
}
