import { appendTranscription, appendTranscriptionHtml } from './composer-state'

export type ThinkingTransition = 'none' | 'mark' | 'clear'

export interface DraftChunkPayload {
  draftId: string
  chunk: string
  done: boolean
  error: string | null
  subject: string | null
  compositionMode?: 'dictation' | 'idea' | null
  thinking?: boolean
}

export interface DraftChunkStepInput {
  activeDraftId: string | null
  generationStarted: boolean
  currentText: string
  payload: DraftChunkPayload
  emptyGenerationError: string
}

export type DraftChunkStepResult =
  | { kind: 'ignore' }
  | { kind: 'thinking'; draftId: string; thinking: 'mark' }
  | { kind: 'error'; draftId: string; thinking: 'clear'; message: string }
  | {
      kind: 'progress'
      draftId: string
      thinking: ThinkingTransition
      text: string | null
      generationStarted: boolean
      subject: string | null
      compositionMode: 'dictation' | 'idea' | null
    }
  | {
      kind: 'done'
      draftId: string
      thinking: 'clear'
      text: string | null
      subject: string | null
      compositionMode: 'dictation' | 'idea' | null
    }

/**
 * Pure state-transition step for incoming `ai:draftChunk` push events.
 * Keeps thinking-indicator transitions, chunk accumulation and empty-completion
 * detection identical across reply, new-message and nudge composers.
 */
export function stepDraftChunk(input: DraftChunkStepInput): DraftChunkStepResult {
  if (!input.activeDraftId || input.payload.draftId !== input.activeDraftId) {
    return { kind: 'ignore' }
  }

  const clearsThinking = Boolean(input.payload.error || input.payload.chunk || input.payload.done)
  const thinking: ThinkingTransition = clearsThinking
    ? 'clear'
    : input.payload.thinking
      ? 'mark'
      : 'none'

  if (input.payload.error) {
    return {
      kind: 'error',
      draftId: input.payload.draftId,
      thinking: 'clear',
      message: input.payload.error
    }
  }

  const hasChunk = Boolean(input.payload.chunk)
  const nextText = hasChunk
    ? input.generationStarted
      ? input.currentText + input.payload.chunk
      : input.payload.chunk
    : null
  const nextStarted = input.generationStarted || hasChunk
  const subject = input.payload.subject || null
  const compositionMode = input.payload.compositionMode ?? null

  if (input.payload.done) {
    if (!nextStarted) {
      return {
        kind: 'error',
        draftId: input.payload.draftId,
        thinking: 'clear',
        message: input.emptyGenerationError
      }
    }
    return {
      kind: 'done',
      draftId: input.payload.draftId,
      thinking: 'clear',
      text: nextText,
      subject,
      compositionMode
    }
  }

  if (!hasChunk && !subject && !compositionMode && thinking === 'mark') {
    return { kind: 'thinking', draftId: input.payload.draftId, thinking: 'mark' }
  }

  return {
    kind: 'progress',
    draftId: input.payload.draftId,
    thinking,
    text: nextText,
    generationStarted: nextStarted,
    subject,
    compositionMode
  }
}

export function elapsedListeningSeconds(startedAtMs: number, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - startedAtMs) / 1000))
}

export function appendTranscriptDocument(
  currentText: string,
  currentHtml: string,
  transcript: string,
  preservePlainWhenEmptyHtml: boolean
): { text: string; html: string } {
  const text = appendTranscription(currentText, transcript)
  const html = currentHtml.trim()
    ? appendTranscriptionHtml(currentHtml, transcript)
    : preservePlainWhenEmptyHtml
      ? ''
      : appendTranscriptionHtml('', text)
  return { text, html }
}
