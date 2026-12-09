import type { MessageDetail } from '@shared/types'

// Forward (audit A1): pure builders, so the subject and quote rules are testable.

export type ForwardMessage = Pick<
  MessageDetail,
  'subject' | 'fromName' | 'fromAddr' | 'to' | 'cc' | 'date' | 'bodyText' | 'bodyHtml'
>

const SUBJECT_PREFIX = /^\s*((re|aw|fwd?|wg)\s*:\s*)+/i

/** "Fwd: <subject>" — existing Re:/AW:/Fwd:/WG: prefixes are folded into one. */
export function forwardSubject(subject: string | null): string {
  const base = (subject ?? '').replace(SUBJECT_PREFIX, '').trim()
  return `Fwd: ${base}`.trimEnd()
}

/** Default reply subject, matching buildReplyRecipients. */
export function isDefaultSubject(subject: string, replySubject: string): boolean {
  return subject.trim() === replySubject.trim()
}

/** Very small HTML → text fallback for messages without a text part. */
export function htmlToPlainText(html: string): string {
  return html
    .replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<(p|div|li|tr|h[1-6]|blockquote)\b[^>]*>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function person(name: string | null, address: string | null): string {
  if (name && address && name !== address) return `${name} <${address}>`
  return address ?? name ?? ''
}

/**
 * The forwarded block that goes below the user's own text: a header in the
 * common "Forwarded message" form (which Noctua's quote splitter and other
 * clients recognise) followed by the original text.
 */
export function forwardBody(message: ForwardMessage, lang: 'de' | 'en'): string {
  const de = lang === 'de'
  const date =
    message.date !== null
      ? new Date(message.date).toLocaleString(de ? 'de-DE' : 'en-GB', {
          dateStyle: 'medium',
          timeStyle: 'short'
        })
      : ''
  const list = (rs: MessageDetail['to']): string =>
    rs.map((r) => person(r.name, r.address)).join(', ')
  const header = [
    de
      ? '---------- Weitergeleitete Nachricht ----------'
      : '---------- Forwarded message ----------',
    `${de ? 'Von' : 'From'}: ${person(message.fromName, message.fromAddr)}`,
    date ? `${de ? 'Datum' : 'Date'}: ${date}` : null,
    `${de ? 'Betreff' : 'Subject'}: ${message.subject ?? ''}`,
    message.to.length > 0 ? `${de ? 'An' : 'To'}: ${list(message.to)}` : null,
    message.cc.length > 0 ? `CC: ${list(message.cc)}` : null
  ].filter((line): line is string => line !== null)
  const text = message.bodyText?.trim()
    ? message.bodyText.trim()
    : message.bodyHtml
      ? htmlToPlainText(message.bodyHtml)
      : ''
  return `\n\n${header.join('\n')}\n\n${text}`
}

// Words that announce an attachment. Matched on the user's own lines only
// (quoted and forwarded history is skipped), so a quoted "see attachment"
// never triggers the reminder.
const ATTACHMENT_WORDS =
  /\b(attached|attachment|attachments|enclosed|anbei|angehängt|anhang|anhänge|im anhang|beigefügt)\b/i
const QUOTE_START =
  /^(-{2,}\s*(forwarded message|weitergeleitete nachricht|original message|ursprüngliche nachricht)|on .+ wrote:|am .+ schrieb .+:)/i

/** Does the user's own text mention an attachment? */
export function mentionsAttachment(text: string): boolean {
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (QUOTE_START.test(line)) break
    if (line.startsWith('>')) continue
    if (ATTACHMENT_WORDS.test(line)) return true
  }
  return false
}
