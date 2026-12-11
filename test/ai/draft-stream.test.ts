import { describe, expect, it } from 'vitest'
import { createRollingSignatureTailStream } from '@main/ai/draft-protocol'
import { stripRedundantSignatureTail } from '@shared/signature'

function runChunked(input: string, ref: string, chunkSizes: number[]): string {
  const stream = createRollingSignatureTailStream(ref)
  let out = ''
  let offset = 0
  let i = 0
  while (offset < input.length) {
    const size = chunkSizes[i % chunkSizes.length]
    out += stream.feed(input.slice(offset, offset + size))
    offset += size
    i += 1
  }
  out += stream.flush()
  return out
}

describe('createRollingSignatureTailStream', () => {
  const signatureRef = 'Max Mustermann\nBeispiel GmbH\nmax@example.org'

  it('matches stripRedundantSignatureTail for short drafts without closing', () => {
    const body = 'Hallo Anna,\ndanke für deine Nachricht!\nIch melde mich morgen.'
    expect(runChunked(body, signatureRef, [1, 3, 7])).toBe(
      stripRedundantSignatureTail(body, signatureRef)
    )
  })

  it('streams long drafts incrementally and matches full-body stripping with closing lines', () => {
    const lines = Array.from({ length: 24 }, (_, idx) => `Absatz Nummer ${idx + 1} mit Inhalt.`)
    const body = `${lines.join('\n')}\n\n\nViele Grüße\nMax Mustermann\nBeispiel GmbH\n`
    const stream = createRollingSignatureTailStream(signatureRef)
    const chunks: string[] = []
    for (let offset = 0; offset < body.length; offset += 11) {
      const emitted = stream.feed(body.slice(offset, offset + 11))
      if (emitted) chunks.push(emitted)
    }
    const tail = stream.flush()
    expect(chunks.length).toBeGreaterThan(1)
    expect([...chunks, tail].join('')).toBe(stripRedundantSignatureTail(body, signatureRef))
  })

  it('preserves blank lines inside early paragraphs while stripping blank lines before closing', () => {
    const prefix = 'Erster Absatz.\n\n\nZweiter Absatz.'
    const middle = Array.from({ length: 14 }, (_, idx) => `Zeile ${idx + 1}`).join('\n')
    const body = `${prefix}\n${middle}\n\n\nBest regards\nMax\n\n`
    for (const sizes of [[1], [2, 5, 13], [64]]) {
      expect(runChunked(body, signatureRef, sizes)).toBe(
        stripRedundantSignatureTail(body, signatureRef)
      )
    }
  })

  it('handles CRLF split across chunk boundaries and bare CR identically', () => {
    const body =
      Array.from({ length: 16 }, (_, idx) => `Line ${idx + 1}`).join('\r\n') +
      '\r\n\r\nMit freundlichen Grüßen\r\nMax\r\n'
    for (let split = 1; split < 15; split++) {
      expect(runChunked(body, signatureRef, [split])).toBe(
        stripRedundantSignatureTail(body, signatureRef)
      )
    }
  })

  it('handles empty and whitespace-only streams', () => {
    expect(runChunked('', signatureRef, [4])).toBe('')
    expect(runChunked('   \n\n\t\n', signatureRef, [2])).toBe('')
  })
})
