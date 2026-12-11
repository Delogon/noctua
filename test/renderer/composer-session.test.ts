import { describe, expect, it } from 'vitest'
import {
  appendTranscriptDocument,
  elapsedListeningSeconds,
  stepDraftChunk,
  type DraftChunkPayload
} from '@renderer/features/composer/composer-session'

function makePayload(overrides: Partial<DraftChunkPayload> = {}): DraftChunkPayload {
  return {
    draftId: 'draft-1',
    chunk: '',
    done: false,
    error: null,
    subject: null,
    ...overrides
  }
}

describe('stepDraftChunk', () => {
  it('ignores events when activeDraftId is null or belongs to another draft', () => {
    expect(
      stepDraftChunk({
        activeDraftId: null,
        generationStarted: false,
        currentText: '',
        payload: makePayload({ chunk: 'Hello' }),
        emptyGenerationError: 'Empty response'
      })
    ).toEqual({ kind: 'ignore' })

    expect(
      stepDraftChunk({
        activeDraftId: 'draft-2',
        generationStarted: false,
        currentText: '',
        payload: makePayload({ chunk: 'Hello' }),
        emptyGenerationError: 'Empty response'
      })
    ).toEqual({ kind: 'ignore' })
  })

  it('marks thinking when reasoning starts before the first token', () => {
    expect(
      stepDraftChunk({
        activeDraftId: 'draft-1',
        generationStarted: false,
        currentText: 'seed idea',
        payload: makePayload({ thinking: true }),
        emptyGenerationError: 'Empty response'
      })
    ).toEqual({ kind: 'thinking', draftId: 'draft-1', thinking: 'mark' })
  })

  it('replaces seed text on first chunk and appends on subsequent chunks', () => {
    const first = stepDraftChunk({
      activeDraftId: 'draft-1',
      generationStarted: false,
      currentText: 'seed idea',
      payload: makePayload({
        chunk: 'Hi Sam,',
        subject: 'Meeting',
        compositionMode: 'idea'
      }),
      emptyGenerationError: 'Empty response'
    })
    expect(first).toEqual({
      kind: 'progress',
      draftId: 'draft-1',
      thinking: 'clear',
      text: 'Hi Sam,',
      generationStarted: true,
      subject: 'Meeting',
      compositionMode: 'idea'
    })

    const next = stepDraftChunk({
      activeDraftId: 'draft-1',
      generationStarted: true,
      currentText: 'Hi Sam,',
      payload: makePayload({ chunk: '\nSee you tomorrow.' }),
      emptyGenerationError: 'Empty response'
    })
    expect(next).toEqual({
      kind: 'progress',
      draftId: 'draft-1',
      thinking: 'clear',
      text: 'Hi Sam,\nSee you tomorrow.',
      generationStarted: true,
      subject: null,
      compositionMode: null
    })
  })

  it('completes when final chunk arrives together with done=true', () => {
    const result = stepDraftChunk({
      activeDraftId: 'draft-1',
      generationStarted: false,
      currentText: 'draft',
      payload: makePayload({
        chunk: 'Complete reply',
        done: true,
        compositionMode: 'dictation'
      }),
      emptyGenerationError: 'Empty response'
    })
    expect(result).toEqual({
      kind: 'done',
      draftId: 'draft-1',
      thinking: 'clear',
      text: 'Complete reply',
      subject: null,
      compositionMode: 'dictation'
    })
  })

  it('returns error on done=true without any emitted chunk', () => {
    const result = stepDraftChunk({
      activeDraftId: 'draft-1',
      generationStarted: false,
      currentText: 'seed idea',
      payload: makePayload({ done: true }),
      emptyGenerationError: 'Empty response'
    })
    expect(result).toEqual({
      kind: 'error',
      draftId: 'draft-1',
      thinking: 'clear',
      message: 'Empty response'
    })
  })

  it('completes cleanly on trailing done=true after chunks were streamed', () => {
    const result = stepDraftChunk({
      activeDraftId: 'draft-1',
      generationStarted: true,
      currentText: 'Streamed reply',
      payload: makePayload({ done: true, subject: 'Re: Follow up' }),
      emptyGenerationError: 'Empty response'
    })
    expect(result).toEqual({
      kind: 'done',
      draftId: 'draft-1',
      thinking: 'clear',
      text: null,
      subject: 'Re: Follow up',
      compositionMode: null
    })
  })

  it('surfaces explicit payload errors and clears thinking', () => {
    const result = stepDraftChunk({
      activeDraftId: 'draft-1',
      generationStarted: false,
      currentText: '',
      payload: makePayload({ error: 'Rate limit exceeded' }),
      emptyGenerationError: 'Empty response'
    })
    expect(result).toEqual({
      kind: 'error',
      draftId: 'draft-1',
      thinking: 'clear',
      message: 'Rate limit exceeded'
    })
  })
})

describe('elapsedListeningSeconds', () => {
  it('floors elapsed milliseconds into whole seconds and clamps negative deltas', () => {
    expect(elapsedListeningSeconds(1000, 900)).toBe(0)
    expect(elapsedListeningSeconds(1000, 1999)).toBe(0)
    expect(elapsedListeningSeconds(1000, 2000)).toBe(1)
    expect(elapsedListeningSeconds(1000, 12_750)).toBe(11)
  })
})

describe('appendTranscriptDocument', () => {
  it('generates HTML blocks when preserving HTML formatting on empty buffers', () => {
    expect(appendTranscriptDocument('Hello', '', 'World', false)).toEqual({
      text: 'Hello\n\nWorld',
      html: '<div>Hello</div><div><br></div><div>World</div>'
    })
  })

  it('keeps HTML empty when preservePlainWhenEmptyHtml is enabled and buffer is plain text', () => {
    expect(appendTranscriptDocument('Hello', '   ', 'World', true)).toEqual({
      text: 'Hello\n\nWorld',
      html: ''
    })
  })

  it('appends formatted transcript HTML when HTML already exists', () => {
    expect(appendTranscriptDocument('Hello', '<div>Hello</div>', 'World', true)).toEqual({
      text: 'Hello\n\nWorld',
      html: '<div>Hello</div><div><br></div><div>World</div>'
    })
  })
})
