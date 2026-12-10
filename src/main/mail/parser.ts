import PostalMime from 'postal-mime'

export interface ParsedAddress {
  name: string | null
  address: string
}

export interface ParsedAttachment {
  filename: string | null
  mimeType: string | null
  contentId: string | null
  size: number
}

/** text/calendar part (invitation, iMIP): method from the MIME parameter + ICS text. */
export interface ParsedCalendarPart {
  method: string | null
  content: string
}

const MAX_CALENDAR_PART_BYTES = 256 * 1024
const MAX_CALENDAR_PARTS = 4

function isCalendarAttachment(att: { mimeType?: string; filename?: string | null }): boolean {
  const type = (att.mimeType ?? '').toLowerCase()
  if (type === 'text/calendar' || type === 'application/ics') return true
  // Some clients send .ics as application/octet-stream
  return /\.ics$/i.test(att.filename ?? '') && (type === '' || type === 'application/octet-stream')
}

export interface ParsedMail {
  messageId: string | null
  inReplyTo: string | null
  references: string[]
  subject: string | null
  from: ParsedAddress | null
  sender?: ParsedAddress | null
  to: ParsedAddress[]
  cc: ParsedAddress[]
  bcc?: ParsedAddress[]
  replyTo: ParsedAddress[]
  date: number | null
  text: string | null
  html: string | null
  snippet: string | null
  attachments: ParsedAttachment[]
  /** Invitation parts (text/calendar, application/ics) — untrusted, limited */
  calendarParts?: ParsedCalendarPart[]
}

function toAddress(a: { name?: string; address?: string } | undefined): ParsedAddress | null {
  if (!a?.address) return null
  return { name: a.name?.trim() || null, address: a.address.toLowerCase() }
}

function toAddressList(
  list: Array<{ name?: string; address?: string }> | undefined
): ParsedAddress[] {
  return (list ?? []).map(toAddress).filter((a): a is ParsedAddress => a !== null)
}

function parseReferences(raw: string | undefined): string[] {
  if (!raw) return []
  return raw.match(/<[^<>]+>/g) ?? []
}

/** Elements whose entire content is dropped when extracting text (case-insensitive). */
const DROP_CONTENT_TAGS = new Set(['style', 'script', 'head'])

/**
 * Removes <style>/<script>/<head> blocks with a linear tag scan. A regex with
 * lazy wildcards (`[\s\S]*?<\/\1>`) backtracks quadratically when closing tags
 * are missing — attacker mails with many unclosed tags then block the main
 * process for minutes inside the ingest transaction.
 */
function stripScriptStyleHead(html: string): string {
  let out = ''
  let i = 0
  while (i < html.length) {
    const open = html.indexOf('<', i)
    if (open < 0) {
      out += html.slice(i)
      break
    }
    out += html.slice(i, open)
    const close = html.indexOf('>', open)
    if (close < 0) break // rest is inside a tag: keep nothing of it
    const name = /^\/?([a-zA-Z][\w:-]*)/.exec(html.slice(open + 1, close))?.[1]?.toLowerCase()
    if (name && DROP_CONTENT_TAGS.has(name)) {
      // Case-insensitive search from here on — lowercasing the whole document
      // per dropped tag was quadratic for many <style></style> pairs.
      const closeTag = new RegExp(`</${name}`, 'gi')
      closeTag.lastIndex = close + 1
      const end = closeTag.exec(html)?.index ?? -1
      if (end < 0) break // no closing tag: the rest of the document is style/script
      const gt = html.indexOf('>', end)
      out += ' '
      i = gt < 0 ? html.length : gt + 1
    } else {
      out += html.slice(open, close + 1) // keep the tag for the later tag-stripping step
      i = close + 1
    }
  }
  return out
}

/**
 * HTML beyond this is ignored by htmlToText: callers keep at most ~100k chars
 * of text, and the cap bounds the main-thread time per mail (DoS defense).
 */
export const MAX_HTML_TO_TEXT = 2_000_000

/** Rough text extract from HTML — only for snippets, not for rendering. */
export function htmlToText(html: string): string {
  return stripScriptStyleHead(html.slice(0, MAX_HTML_TO_TEXT))
    .replace(/<[^>]+>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#\d+;|&\w+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function makeSnippet(text: string | null, html: string | null): string | null {
  const source = text?.trim() || (html ? htmlToText(html) : '')
  if (!source) return null
  return source.replace(/\s+/g, ' ').slice(0, 180)
}

function extractCalendarParts(
  attachments: Array<{
    mimeType?: string
    filename?: string | null
    method?: string
    content?: ArrayBuffer | string | Uint8Array
  }>
): ParsedCalendarPart[] {
  const out: ParsedCalendarPart[] = []
  for (const att of attachments) {
    if (out.length >= MAX_CALENDAR_PARTS) break
    if (!isCalendarAttachment(att) || att.content === undefined) continue
    const size = typeof att.content === 'string' ? att.content.length : att.content.byteLength
    if (size === 0 || size > MAX_CALENDAR_PART_BYTES) continue
    const content =
      typeof att.content === 'string' ? att.content : new TextDecoder('utf-8').decode(att.content)
    if (!/BEGIN:VCALENDAR/i.test(content)) continue
    out.push({ method: att.method?.toUpperCase() ?? null, content })
  }
  return out
}

/** Shared PostalMime limits (defense against deeply nested parts and huge header blocks). */
export const POSTAL_MIME_OPTIONS = {
  maxNestingDepth: 64,
  maxHeadersSize: 512 * 1024
} as const

/**
 * Converts a PostalMime attachment content payload into raw bytes.
 * postal-mime returns Uint8Array (not ArrayBuffer) for binary parts — checking
 * only `instanceof ArrayBuffer` would coerce Uint8Array via String() into ASCII decimals.
 */
export function normalizeAttachmentBytes(
  content: ArrayBuffer | ArrayBufferView | string | undefined
): Uint8Array {
  if (content instanceof Uint8Array) return content
  if (ArrayBuffer.isView(content)) {
    return new Uint8Array(content.buffer, content.byteOffset, content.byteLength)
  }
  if (content instanceof ArrayBuffer) return new Uint8Array(content)
  return new TextEncoder().encode(typeof content === 'string' ? content : '')
}

/** Parses a raw RFC822 mail. Never throws — broken mails yield a minimal result. */
export async function parseMail(source: Buffer | Uint8Array): Promise<ParsedMail> {
  try {
    const email = await PostalMime.parse(source, POSTAL_MIME_OPTIONS)
    const references = parseReferences(email.headers?.find((h) => h.key === 'references')?.value)
    const text = email.text?.trim() || null
    const html = email.html || null
    return {
      messageId: email.messageId ?? null,
      inReplyTo: email.inReplyTo ?? null,
      references,
      subject: email.subject ?? null,
      from: toAddress(email.from),
      sender: toAddress(email.sender),
      to: toAddressList(email.to),
      cc: toAddressList(email.cc),
      bcc: toAddressList(email.bcc),
      replyTo: toAddressList(email.replyTo),
      date: email.date ? new Date(email.date).getTime() : null,
      text,
      html,
      snippet: makeSnippet(text, html),
      calendarParts: extractCalendarParts(email.attachments ?? []),
      attachments: (email.attachments ?? []).map((att) => ({
        filename: att.filename ?? null,
        mimeType: att.mimeType ?? null,
        contentId: att.contentId?.replace(/[<>]/g, '') ?? null,
        // postal-mime returns Uint8Array (not ArrayBuffer) — otherwise 0 B would show everywhere
        size:
          typeof att.content === 'string'
            ? att.content.length
            : ((att.content as ArrayBuffer | ArrayBufferView | undefined)?.byteLength ?? 0)
      }))
    }
  } catch (error) {
    console.warn('[parser] failed to parse message:', error)
    return {
      messageId: null,
      inReplyTo: null,
      references: [],
      subject: null,
      from: null,
      sender: null,
      to: [],
      cc: [],
      bcc: [],
      replyTo: [],
      date: null,
      text: '(Parsing fehlgeschlagen)',
      html: null,
      snippet: '(Parsing fehlgeschlagen)',
      attachments: []
    }
  }
}
