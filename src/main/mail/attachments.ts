import { app, dialog } from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type Database from 'better-sqlite3-multiple-ciphers'
import PostalMime from 'postal-mime'
import { UserError } from '@shared/errors'
import { syncEngine } from '../sync/engine'
import { sanitizeFilename } from './filename'
import { openSecureSource } from '../mail-security'
import { normalizeAttachmentBytes, POSTAL_MIME_OPTIONS } from './parser'
import {
  MAX_OUTGOING_ATTACHMENT_BYTES,
  base64ByteLength,
  type OutgoingAttachment,
  type ResolvedAttachment
} from '@shared/outgoing-attachments'

interface AttachmentRow {
  id: number
  message_id: number
  part_id: string
  filename: string | null
  mime_type: string | null
  content_id: string | null
}

/**
 * Loads the raw source of the message and extracts attachments via postal-mime.
 * Deliberately simple (whole mail instead of IMAP part fetch) — sufficient for typical
 * sizes; BODYSTRUCTURE part fetching is the documented optimization point.
 */
async function loadParsedAttachments(
  db: Database.Database,
  messageId: number
): Promise<
  Array<{
    index: number
    filename: string | null
    contentId: string | null
    mimeType: string | null
    content: Uint8Array
  }>
> {
  const raw = await syncEngine.fetchRawSource(messageId)
  if (!raw) throw new UserError('Nachricht nicht abrufbar (Konto offline?)')
  // OpenPGP: attachments of an encrypted mail live inside the ciphertext
  const source = await openSecureSource(db, raw)
  const email = await PostalMime.parse(source, POSTAL_MIME_OPTIONS)
  return (email.attachments ?? []).map((att, index) => ({
    index,
    filename: att.filename ?? null,
    contentId: att.contentId?.replace(/[<>]/g, '') ?? null,
    mimeType: att.mimeType ?? null,
    content: normalizeAttachmentBytes(
      att.content as ArrayBuffer | ArrayBufferView | string | undefined
    )
  }))
}

export async function saveAttachment(
  db: Database.Database,
  attachmentId: number
): Promise<string | null> {
  const row = db
    .prepare(
      'SELECT id, message_id, part_id, filename, mime_type, content_id FROM attachments WHERE id = ?'
    )
    .get(attachmentId) as AttachmentRow | undefined
  if (!row) throw new UserError('Anhang nicht gefunden')

  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath: join(app.getPath('downloads'), sanitizeFilename(row.filename)),
    securityScopedBookmarks: false
  })
  if (canceled || !filePath) return null

  const parsed = await loadParsedAttachments(db, row.message_id)
  const match = parsed[Number(row.part_id)] ?? parsed.find((p) => p.filename === row.filename)
  if (!match) throw new UserError('Anhang im Original nicht gefunden')
  await writeFile(filePath, match.content)
  return filePath
}

const MAX_INLINE_BYTES = 2 * 1024 * 1024

/** cid: → data: URIs for a message's inline images. */
export async function getInlineImages(
  db: Database.Database,
  messageId: number
): Promise<Record<string, string>> {
  const hasCid = db
    .prepare('SELECT 1 FROM attachments WHERE message_id = ? AND content_id IS NOT NULL LIMIT 1')
    .get(messageId)
  if (!hasCid) return {}
  const parsed = await loadParsedAttachments(db, messageId)
  const result: Record<string, string> = {}
  for (const att of parsed) {
    if (!att.contentId || !att.mimeType?.startsWith('image/')) continue
    if (att.content.byteLength > MAX_INLINE_BYTES) continue
    result[att.contentId] =
      `data:${att.mimeType};base64,${Buffer.from(att.content).toString('base64')}`
  }
  return result
}

/**
 * Turns the composer's attachment list into content for the outbox. Files
 * arrive as base64 already; forwarded attachments are loaded from the
 * original message (one parse per message). Throws when an attachment is
 * gone or the total exceeds the size cap, before anything is queued.
 */
export async function resolveOutgoingAttachments(
  db: Database.Database,
  list: OutgoingAttachment[]
): Promise<ResolvedAttachment[]> {
  const attStmt = db.prepare(
    'SELECT id, message_id, part_id, filename, mime_type, content_id FROM attachments WHERE id = ?'
  )
  const rowsByIndex = new Map<number, AttachmentRow>()
  const uniqueMessageIds = new Set<number>()
  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    if (item.kind === 'file') continue
    const row = attStmt.get(item.attachmentId) as AttachmentRow | undefined
    if (!row) throw new UserError('Attachment not found')
    rowsByIndex.set(i, row)
    uniqueMessageIds.add(row.message_id)
  }

  const parsedByMessage = new Map(
    await Promise.all(
      [...uniqueMessageIds].map(
        async (messageId) => [messageId, await loadParsedAttachments(db, messageId)] as const
      )
    )
  )

  const resolved: ResolvedAttachment[] = []
  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    if (item.kind === 'file') {
      resolved.push({
        filename: sanitizeFilename(item.filename),
        mimeType: item.mimeType || 'application/octet-stream',
        contentBase64: item.contentBase64
      })
      continue
    }
    const row = rowsByIndex.get(i)!
    const parsed = parsedByMessage.get(row.message_id)!
    const match = parsed[Number(row.part_id)] ?? parsed.find((p) => p.filename === row.filename)
    if (!match) throw new UserError('Attachment not found in the original')
    resolved.push({
      filename: sanitizeFilename(row.filename),
      mimeType: row.mime_type ?? match.mimeType ?? 'application/octet-stream',
      contentBase64: Buffer.from(match.content).toString('base64')
    })
  }
  const total = resolved.reduce((sum, a) => sum + base64ByteLength(a.contentBase64), 0)
  if (total > MAX_OUTGOING_ATTACHMENT_BYTES) {
    throw new UserError(
      `Attachments too large (${Math.ceil(total / 1024 / 1024)} MB, at most ${MAX_OUTGOING_ATTACHMENT_BYTES / 1024 / 1024} MB)`
    )
  }
  return resolved
}
