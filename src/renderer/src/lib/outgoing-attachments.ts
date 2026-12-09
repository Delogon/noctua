import { create } from 'zustand'
import {
  MAX_OUTGOING_ATTACHMENTS,
  MAX_OUTGOING_ATTACHMENT_BYTES,
  base64ByteLength,
  type OutgoingAttachment,
  type ResolvedAttachment
} from '@shared/outgoing-attachments'

/**
 * An attachment in a composer: a file the user added (content in memory) or
 * an attachment of the original that a forward carries over.
 */
export interface ComposerAttachment {
  /** Local key for lists and removal. */
  key: string
  filename: string
  mimeType: string | null
  size: number | null
  source: { kind: 'file'; contentBase64: string } | { kind: 'forward'; attachmentId: number }
}

/** Slot: 'new' for the new-message composer, otherwise the reply's thread key. */
export type AttachmentSlot = string
export const NEW_MESSAGE_SLOT = 'new'

let counter = 0
function nextKey(): string {
  counter += 1
  return `att-${Date.now().toString(36)}-${counter}`
}

/** Session store: attachments survive switching threads/views, not a restart. */
interface AttachmentState {
  bySlot: Record<AttachmentSlot, ComposerAttachment[]>
  set: (slot: AttachmentSlot, list: ComposerAttachment[]) => void
  add: (slot: AttachmentSlot, list: ComposerAttachment[]) => void
  remove: (slot: AttachmentSlot, key: string) => void
  clear: (slot: AttachmentSlot) => void
}

export const useComposerAttachments = create<AttachmentState>((set) => ({
  bySlot: {},
  set: (slot, list) => set((s) => ({ bySlot: { ...s.bySlot, [slot]: list } })),
  add: (slot, list) =>
    set((s) => ({ bySlot: { ...s.bySlot, [slot]: [...(s.bySlot[slot] ?? []), ...list] } })),
  remove: (slot, key) =>
    set((s) => ({
      bySlot: { ...s.bySlot, [slot]: (s.bySlot[slot] ?? []).filter((a) => a.key !== key) }
    })),
  clear: (slot) =>
    set((s) => {
      if (!(slot in s.bySlot)) return {}
      const next = { ...s.bySlot }
      delete next[slot]
      return { bySlot: next }
    })
}))

const EMPTY: ComposerAttachment[] = []
export function useSlotAttachments(slot: AttachmentSlot | null): ComposerAttachment[] {
  return useComposerAttachments((s) => (slot ? (s.bySlot[slot] ?? EMPTY) : EMPTY))
}

export function forwardedAttachment(att: {
  id: number
  filename: string | null
  mimeType: string | null
  size: number | null
}): ComposerAttachment {
  return {
    key: nextKey(),
    filename: att.filename ?? 'attachment',
    mimeType: att.mimeType,
    size: att.size,
    source: { kind: 'forward', attachmentId: att.id }
  }
}

export function restoredAttachment(att: ResolvedAttachment): ComposerAttachment {
  return {
    key: nextKey(),
    filename: att.filename,
    mimeType: att.mimeType,
    size: base64ByteLength(att.contentBase64),
    source: { kind: 'file', contentBase64: att.contentBase64 }
  }
}

export function toOutgoing(list: ComposerAttachment[]): OutgoingAttachment[] {
  return list.map((a) =>
    a.source.kind === 'file'
      ? {
          kind: 'file',
          filename: a.filename,
          mimeType: a.mimeType ?? 'application/octet-stream',
          contentBase64: a.source.contentBase64
        }
      : { kind: 'forward', attachmentId: a.source.attachmentId }
  )
}

export function totalBytes(list: ComposerAttachment[]): number {
  return list.reduce((sum, a) => sum + (a.size ?? 0), 0)
}

export type AddRejection = 'tooMany' | 'tooLarge'

/**
 * Which of the offered files fit (count and total size)? Files are taken in
 * order until a limit is hit; the rest is reported, never silently dropped.
 */
export function fitAttachments<T extends { size: number }>(
  existing: ComposerAttachment[],
  offered: T[]
): { accepted: T[]; rejected: AddRejection | null } {
  let count = existing.length
  let bytes = totalBytes(existing)
  const accepted: T[] = []
  for (const file of offered) {
    if (count + 1 > MAX_OUTGOING_ATTACHMENTS) return { accepted, rejected: 'tooMany' }
    if (bytes + file.size > MAX_OUTGOING_ATTACHMENT_BYTES) return { accepted, rejected: 'tooLarge' }
    accepted.push(file)
    count += 1
    bytes += file.size
  }
  return { accepted, rejected: null }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/** Reads dropped, pasted or picked files into composer attachments. */
export async function readFiles(files: File[]): Promise<ComposerAttachment[]> {
  return Promise.all(
    files.map(async (file) => ({
      key: nextKey(),
      filename: file.name || 'attachment',
      mimeType: file.type || null,
      size: file.size,
      source: {
        kind: 'file' as const,
        contentBase64: bytesToBase64(new Uint8Array(await file.arrayBuffer()))
      }
    }))
  )
}
