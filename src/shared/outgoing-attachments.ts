import { z } from 'zod'

/** Most files one outgoing mail may carry. */
export const MAX_OUTGOING_ATTACHMENTS = 20
/**
 * Total size cap for one outgoing mail (raw bytes, before base64). Most
 * providers reject messages above 25 MB after encoding, so this stays below.
 */
export const MAX_OUTGOING_ATTACHMENT_BYTES = 18 * 1024 * 1024

/** base64 grows by 4/3; a little headroom for padding. */
const MAX_BASE64_CHARS = Math.ceil((MAX_OUTGOING_ATTACHMENT_BYTES * 4) / 3) + 16

/**
 * An attachment of an outgoing mail: either a file the user added (content
 * travels as base64) or an attachment of a received message that a forward
 * carries over (main loads it from the original).
 */
export const outgoingAttachmentSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('file'),
    filename: z.string().trim().min(1).max(255),
    mimeType: z.string().max(255),
    contentBase64: z.string().max(MAX_BASE64_CHARS)
  }),
  z.object({
    kind: z.literal('forward'),
    attachmentId: z.number().int()
  })
])
export type OutgoingAttachment = z.infer<typeof outgoingAttachmentSchema>

/** Stored in the outbox and handed back on undo: always resolved to content. */
export const resolvedAttachmentSchema = z.object({
  filename: z.string(),
  mimeType: z.string(),
  contentBase64: z.string()
})
export type ResolvedAttachment = z.infer<typeof resolvedAttachmentSchema>

/** Raw byte size of a base64 string (without decoding it). */
export function base64ByteLength(base64: string): number {
  const clean = base64.replace(/\s/g, '')
  if (!clean) return 0
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0
  return Math.floor((clean.length * 3) / 4) - padding
}
