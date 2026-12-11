import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke, onPush } from '@renderer/lib/ipc'
import { useT } from '@renderer/lib/i18n'
import { useListeningAudio } from '@renderer/features/paper/useListeningAudio'
import { useDraftThinking } from './draft-thinking'
import { elapsedListeningSeconds, stepDraftChunk, type DraftChunkPayload } from './composer-session'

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

export interface MailComposerSessionOptions<TScope, TGenContext = undefined> {
  onListeningSeconds: (seconds: number) => void
  onBeginTranscribe: (scope: TScope, seconds: number) => void
  onNoRecording: (scope: TScope, message: string) => void
  /** Return true when non-empty transcript was applied so retry state clears. */
  onTranscribed: (scope: TScope, transcript: string, seconds: number) => boolean
  onTranscriptionError: (scope: TScope, message: string, retryable: boolean) => void
  onDraftProgress: (update: DraftProgressUpdate, scope: TScope) => void
  onDraftDone: (update: DraftDoneUpdate, scope: TScope) => void
  onDraftError: (message: string, scope: TScope, context: TGenContext) => void
  isScopeActive: (scope: TScope) => boolean
}

export interface MailComposerSession<TScope, TGenContext = undefined> {
  bars: number[]
  thinkingDraftId: string | null
  hasRetryableRecording: boolean
  finishListening: (scope: TScope, seconds: number) => void
  retryTranscription: (currentScope: TScope) => void
  startGeneration: (
    scope: TScope,
    context: TGenContext,
    request: () => Promise<{ draftId: string }>
  ) => void
  clearRecording: () => void
  invalidateGeneration: () => void
  /** Cancels active dictation/transcription/generation; returns canceled generation context if any. */
  cancelActive: (stopListening: boolean) => TGenContext | null
  invalidateAll: () => void
}

/**
 * Shared headless session controller for dictation, retryable WAV upload,
 * listening elapsed timer, thinking-indicator lifecycle and `ai:draftChunk`
 * streaming across the reply, compose and waiting-nudge composers.
 */
export function useMailComposerSession<TScope, TGenContext = undefined>(
  listening: boolean,
  options: MailComposerSessionOptions<TScope, TGenContext>
): MailComposerSession<TScope, TGenContext> {
  const t = useT()
  const thinkingDraftId = useDraftThinking((state) => state.draftId)
  const { bars, takeRecording } = useListeningAudio(listening)

  const optionsRef = useRef(options)
  useEffect(() => {
    optionsRef.current = options
  })

  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const activeDraftRef = useRef<{
    draftId: string | null
    scope: TScope
    context: TGenContext
    started: boolean
    text: string
  } | null>(null)
  const transcriptionOpRef = useRef(0)
  const generationRequestRef = useRef(0)
  const lastRecordingRef = useRef<{ blob: Blob; scope: TScope; seconds: number } | null>(null)
  const [hasRetryableRecording, setHasRetryableRecording] = useState(false)

  // Drift-free elapsed clock while listening
  useEffect(() => {
    if (!listening) return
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
  }, [listening])

  // Stream AI draft chunks + thinking status for the active draftId
  useEffect(
    () =>
      onPush('ai:draftChunk', (payload: DraftChunkPayload) => {
        const active = activeDraftRef.current
        if (!active || !active.draftId) return
        const step = stepDraftChunk({
          activeDraftId: active.draftId,
          generationStarted: active.started,
          currentText: active.text,
          payload,
          emptyGenerationError: t('composerGenerationError')
        })
        if (step.kind === 'ignore') return
        if (step.thinking === 'mark') useDraftThinking.getState().mark(step.draftId)
        else if (step.thinking === 'clear') useDraftThinking.getState().clear(step.draftId)

        if (step.kind === 'thinking') return
        if (step.kind === 'error') {
          activeDraftRef.current = null
          optionsRef.current.onDraftError(step.message, active.scope, active.context)
          return
        }
        if (step.kind === 'progress') {
          active.started = step.generationStarted
          if (step.text !== null) active.text = step.text
          optionsRef.current.onDraftProgress(
            {
              text: step.text,
              generationStarted: step.generationStarted,
              subject: step.subject,
              compositionMode: step.compositionMode
            },
            active.scope
          )
          return
        }
        activeDraftRef.current = null
        optionsRef.current.onDraftDone(
          {
            text: step.text,
            subject: step.subject,
            compositionMode: step.compositionMode
          },
          active.scope
        )
      }),
    [t]
  )

  const processRecording = useCallback(
    (blob: Blob, scope: TScope, seconds: number, operation: number): void => {
      void (async () => {
        const { blobToWavBase64 } = await import('@renderer/lib/wav')
        const audioBase64 = await blobToWavBase64(blob)
        const result = await invoke('ai:transcribe', { audioBase64, format: 'wav' })
        if (!mountedRef.current || transcriptionOpRef.current !== operation) return
        if (!optionsRef.current.isScopeActive(scope)) return
        const applied = optionsRef.current.onTranscribed(scope, result.text.trim(), seconds)
        if (applied) {
          lastRecordingRef.current = null
          setHasRetryableRecording(false)
        }
      })().catch((err: unknown) => {
        if (!mountedRef.current || transcriptionOpRef.current !== operation) return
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

  const finishListening = useCallback(
    (scope: TScope, seconds: number): void => {
      const operation = ++transcriptionOpRef.current
      optionsRef.current.onBeginTranscribe(scope, seconds)
      void takeRecording()
        .then((blob) => {
          if (!mountedRef.current || transcriptionOpRef.current !== operation) return
          if (!blob) {
            optionsRef.current.onNoRecording(scope, t('composerNoRecording'))
            return
          }
          lastRecordingRef.current = { blob, scope, seconds }
          setHasRetryableRecording(true)
          processRecording(blob, scope, seconds, operation)
        })
        .catch((err: unknown) => {
          if (!mountedRef.current || transcriptionOpRef.current !== operation) return
          optionsRef.current.onTranscriptionError(
            scope,
            err instanceof Error ? err.message : String(err),
            false
          )
        })
    },
    [processRecording, t, takeRecording]
  )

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
    (scope: TScope, context: TGenContext, request: () => Promise<{ draftId: string }>): void => {
      const prev = activeDraftRef.current
      if (prev?.draftId) useDraftThinking.getState().clear(prev.draftId)
      activeDraftRef.current = {
        draftId: null,
        scope,
        context,
        started: false,
        text: ''
      }
      const requestId = ++generationRequestRef.current
      void request()
        .then(({ draftId }) => {
          if (!mountedRef.current || generationRequestRef.current !== requestId) return
          if (activeDraftRef.current) activeDraftRef.current.draftId = draftId
        })
        .catch((err: unknown) => {
          if (!mountedRef.current || generationRequestRef.current !== requestId) return
          activeDraftRef.current = null
          optionsRef.current.onDraftError(
            err instanceof Error ? err.message : String(err),
            scope,
            context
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
    const active = activeDraftRef.current
    if (active?.draftId) useDraftThinking.getState().clear(active.draftId)
    activeDraftRef.current = null
    generationRequestRef.current += 1
  }, [])

  const cancelActive = useCallback(
    (stopListening: boolean): TGenContext | null => {
      const active = activeDraftRef.current
      if (active?.draftId) useDraftThinking.getState().clear(active.draftId)
      activeDraftRef.current = null
      transcriptionOpRef.current += 1
      generationRequestRef.current += 1
      if (stopListening) void takeRecording()
      return active ? active.context : null
    },
    [takeRecording]
  )

  const invalidateAll = useCallback((): void => {
    const active = activeDraftRef.current
    if (active?.draftId) useDraftThinking.getState().clear(active.draftId)
    activeDraftRef.current = null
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
