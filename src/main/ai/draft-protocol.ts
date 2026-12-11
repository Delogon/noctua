import { stripRedundantSignatureTail } from '@shared/signature'

export interface ParsedChunk {
  subject: string | null
  text: string
}

export interface ParsedCompositionMode {
  mode: 'dictation' | 'idea' | null
  text: string
}

/**
 * Strips the internal `MODE: DICTATION|IDEA` at the start of the stream and passes on
 * the actual output stream. If the protocol is missing, no text is lost.
 */
export function createCompositionModeParser(): {
  feed: (delta: string) => ParsedCompositionMode
  flush: () => ParsedCompositionMode
} {
  const HEADER = 'MODE:'
  let state: 'detect' | 'mode' | 'pass' = 'detect'
  let buffer = ''

  const step = (): ParsedCompositionMode => {
    if (state === 'detect') {
      if (HEADER.startsWith(buffer)) {
        if (buffer.length < HEADER.length) return { mode: null, text: '' }
        state = 'mode'
      } else if (buffer.startsWith(HEADER)) {
        state = 'mode'
      } else {
        state = 'pass'
        const text = buffer
        buffer = ''
        return { mode: null, text }
      }
    }
    if (state === 'mode') {
      const newline = buffer.indexOf('\n')
      if (newline === -1) return { mode: null, text: '' }
      const rawMode = buffer.slice(HEADER.length, newline).trim().toUpperCase()
      const text = buffer.slice(newline + 1)
      buffer = ''
      state = 'pass'
      return {
        mode: rawMode === 'DICTATION' ? 'dictation' : rawMode === 'IDEA' ? 'idea' : null,
        text
      }
    }
    const text = buffer
    buffer = ''
    return { mode: null, text }
  }

  return {
    feed(delta: string): ParsedCompositionMode {
      if (state === 'pass') return { mode: null, text: delta }
      buffer += delta
      return step()
    },
    flush(): ParsedCompositionMode {
      if (state === 'mode') {
        const rawMode = buffer.slice(HEADER.length).trim().toUpperCase()
        buffer = ''
        state = 'pass'
        return {
          mode: rawMode === 'DICTATION' ? 'dictation' : rawMode === 'IDEA' ? 'idea' : null,
          text: ''
        }
      }
      const text = buffer
      buffer = ''
      state = 'pass'
      return { mode: null, text }
    }
  }
}

/**
 * Streaming parser for the SUBJECT protocol of new mails: the model may return
 * `SUBJECT: <suggestion>` as the first line, followed by a `---` line;
 * both are intercepted, the rest flows through as normal text. If the
 * stream starts differently, everything is passed through unchanged.
 */
export function createSubjectProtocolParser(): {
  feed: (delta: string) => ParsedChunk
  flush: () => ParsedChunk
} {
  const HEADER = 'SUBJECT:'
  let state: 'detect' | 'subject' | 'separator' | 'pass' = 'detect'
  let buf = ''

  const step = (): ParsedChunk => {
    let subject: string | null = null
    if (state === 'detect') {
      if (HEADER.startsWith(buf)) {
        if (buf.length < HEADER.length) return { subject: null, text: '' }
        state = 'subject'
        buf = ''
      } else if (buf.startsWith(HEADER)) {
        state = 'subject'
        buf = buf.slice(HEADER.length)
      } else {
        state = 'pass'
        const text = buf
        buf = ''
        return { subject: null, text }
      }
    }
    if (state === 'subject') {
      const nl = buf.indexOf('\n')
      if (nl === -1) return { subject: null, text: '' }
      subject = buf.slice(0, nl).trim() || null
      buf = buf.slice(nl + 1)
      state = 'separator'
    }
    if (state === 'separator') {
      const nl = buf.indexOf('\n')
      if (nl === -1) {
        if (buf !== '' && !/^-+$/.test(buf)) {
          // can no longer become a separator line → text
          state = 'pass'
          const text = buf
          buf = ''
          return { subject, text }
        }
        return { subject, text: '' }
      }
      const line = buf.slice(0, nl)
      const rest = buf.slice(nl + 1)
      buf = ''
      state = 'pass'
      return { subject, text: /^-{3,}\s*$/.test(line) ? rest : `${line}\n${rest}` }
    }
    const text = buf
    buf = ''
    return { subject, text }
  }

  return {
    feed(delta: string): ParsedChunk {
      if (state === 'pass') return { subject: null, text: delta }
      buf += delta
      return step()
    },
    flush(): ParsedChunk {
      if (state === 'subject') {
        // Stream ended in the subject line — treat as subject
        const subject = buf.trim() || null
        buf = ''
        state = 'pass'
        return { subject, text: '' }
      }
      const text = buf
      buf = ''
      state = 'pass'
      return { subject: null, text }
    }
  }
}

/** Number of non-blank lines held in the tail window so closing-line stripping stays exact. */
const TAIL_NON_BLANK_LINES = 13

/**
 * Streams a draft while buffering only a rolling tail window large enough to
 * apply `stripRedundantSignatureTail` at the end with identical output.
 *
 * `stripRedundantSignatureTail` inspects at most the last 12 lines before trailing
 * blank lines and trims blank lines before the cut point. Holding at least 13
 * complete non-blank lines guarantees everything before the oldest retained
 * non-blank line can never be trimmed or removed regardless of subsequent chunks.
 */
export function createRollingSignatureTailStream(signatureReference: string): {
  feed: (delta: string) => string
  flush: () => string
} {
  let buffer = ''
  let pendingCr = false

  const findSafeSplitIndex = (completeLines: string[]): number => {
    let nonBlank = 0
    for (let i = completeLines.length - 1; i >= 0; i--) {
      if (completeLines[i].trim().length > 0) {
        nonBlank += 1
        if (nonBlank === TAIL_NON_BLANK_LINES) return i
      }
    }
    return 0
  }

  return {
    feed(delta: string): string {
      if (!delta) return ''
      let chunk = delta
      if (pendingCr) {
        pendingCr = false
        chunk = chunk.startsWith('\n') ? chunk : `\r${chunk}`
      }
      if (chunk.endsWith('\r')) {
        pendingCr = true
        chunk = chunk.slice(0, -1)
      }
      if (!chunk) return ''
      buffer += chunk.replace(/\r\n/g, '\n')

      const parts = buffer.split('\n')
      if (parts.length <= 1) return ''
      const completeLines = parts.slice(0, -1)
      const splitIndex = findSafeSplitIndex(completeLines)
      if (splitIndex <= 0) return ''

      const partial = parts[parts.length - 1]
      const emitted = `${completeLines.slice(0, splitIndex).join('\n')}\n`
      buffer = `${completeLines.slice(splitIndex).join('\n')}\n${partial}`
      return emitted
    },
    flush(): string {
      if (pendingCr) {
        buffer += '\r'
        pendingCr = false
      }
      const tail = stripRedundantSignatureTail(buffer, signatureReference)
      buffer = ''
      return tail
    }
  }
}
