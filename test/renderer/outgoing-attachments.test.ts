import { describe, expect, it } from 'vitest'
import {
  fitAttachments,
  forwardedAttachment,
  restoredAttachment,
  toOutgoing,
  useComposerAttachments,
  type ComposerAttachment
} from '@renderer/lib/outgoing-attachments'
import {
  MAX_OUTGOING_ATTACHMENTS,
  MAX_OUTGOING_ATTACHMENT_BYTES,
  base64ByteLength
} from '@shared/outgoing-attachments'

function file(size: number): ComposerAttachment {
  return {
    key: `k${size}-${Math.random()}`,
    filename: 'a.txt',
    mimeType: 'text/plain',
    size,
    source: { kind: 'file', contentBase64: '' }
  }
}

describe('fitAttachments', () => {
  it('accepts files within the limits', () => {
    const result = fitAttachments([], [{ size: 10 }, { size: 20 }])
    expect(result).toEqual({ accepted: [{ size: 10 }, { size: 20 }], rejected: null })
  })

  it('stops at the total size cap and says so', () => {
    const result = fitAttachments(
      [file(MAX_OUTGOING_ATTACHMENT_BYTES - 5)],
      [{ size: 4 }, { size: 4 }]
    )
    expect(result).toEqual({ accepted: [{ size: 4 }], rejected: 'tooLarge' })
  })

  it('stops at the count cap and says so', () => {
    const existing = Array.from({ length: MAX_OUTGOING_ATTACHMENTS }, () => file(1))
    expect(fitAttachments(existing, [{ size: 1 }])).toEqual({ accepted: [], rejected: 'tooMany' })
  })
})

describe('outgoing conversion', () => {
  it('maps files and forwarded attachments to the IPC shape', () => {
    const fwd = forwardedAttachment({ id: 7, filename: 'q4.pdf', mimeType: null, size: 2048 })
    const restored = restoredAttachment({
      filename: 'n.txt',
      mimeType: 'text/plain',
      contentBase64: 'aGk='
    })
    expect(restored.size).toBe(2)
    expect(toOutgoing([fwd, restored])).toEqual([
      { kind: 'forward', attachmentId: 7 },
      { kind: 'file', filename: 'n.txt', mimeType: 'text/plain', contentBase64: 'aGk=' }
    ])
  })

  it('base64ByteLength counts padding', () => {
    expect(base64ByteLength('')).toBe(0)
    expect(base64ByteLength('aGk=')).toBe(2)
    expect(base64ByteLength('aGVsbG8=')).toBe(5)
    expect(base64ByteLength('aA==')).toBe(1)
  })
})

describe('attachment store', () => {
  it('keeps slots apart and clears one', () => {
    const store = useComposerAttachments.getState()
    store.add('new', [file(1)])
    store.add('thread-a', [file(2), file(3)])
    expect(useComposerAttachments.getState().bySlot['thread-a']).toHaveLength(2)
    const key = useComposerAttachments.getState().bySlot['thread-a'][0].key
    store.remove('thread-a', key)
    expect(useComposerAttachments.getState().bySlot['thread-a']).toHaveLength(1)
    store.clear('new')
    expect(useComposerAttachments.getState().bySlot.new).toBeUndefined()
  })
})
