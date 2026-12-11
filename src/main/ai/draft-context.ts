import type Database from 'better-sqlite3-multiple-ciphers'
import { renderSignatureText, type SignatureConfig } from '@shared/signature'
import { getSetting } from '../db'
import { htmlToText } from '../mail/parser'
import { encryptedMailAiAllowed } from '../pgp/ai-policy'
import { detectAddressForm, stripQuoted } from './style'
import { sanitizeUntrusted } from './untrusted'

export interface ThreadMessageRow {
  id: number
  account_id: number
  from_name: string | null
  from_addr: string | null
  subject: string | null
  date: number | null
  text_plain: string | null
  html_raw: string | null
}

/** Hard writing rules for ALL drafts (Tim's requirement, M30). */
export const BASE_STYLE_RULES =
  '- No bullet points or list markers, no dashes (– or —) and no semicolons: write in complete sentences and normal paragraphs.'

export function bodyText(row: { text_plain: string | null; html_raw: string | null }): string {
  return (row.text_plain?.trim() || htmlToText(row.html_raw ?? '')).slice(0, 1500)
}

/** 3 style examples from the Sent folder: preferably to the same counterpart. */
export function styleExamples(
  db: Database.Database,
  accountId: number,
  counterpart: string | null
): string[] {
  const allowEncrypted = encryptedMailAiAllowed(['draft']) ? 1 : 0
  const base = `SELECT b.text_plain FROM messages m
    JOIN folders f ON f.id = m.folder_id
    JOIN message_bodies b ON b.message_id = m.id
    WHERE m.account_id = ? AND f.special_use = '\\Sent' AND b.text_plain IS NOT NULL AND length(b.text_plain) > 40
      AND (? = 1 OR NOT EXISTS (SELECT 1 FROM message_security s WHERE s.message_id = m.id AND s.encrypted = 1))`
  const preferred = counterpart
    ? (db
        .prepare(`${base} AND m.to_json LIKE ? ORDER BY m.date DESC LIMIT 3`)
        .all(accountId, allowEncrypted, `%${counterpart}%`) as Array<{ text_plain: string }>)
    : []
  const rest =
    preferred.length < 3
      ? (db
          .prepare(`${base} ORDER BY m.date DESC LIMIT ?`)
          .all(accountId, allowEncrypted, 3 - preferred.length) as Array<{ text_plain: string }>)
      : []
  return [...preferred, ...rest]
    .map((r) => sanitizeUntrusted(stripQuoted(r.text_plain), 800).trim())
    .filter(Boolean)
}

/**
 * Du/Sie from the concrete history with the person — takes PRECEDENCE over the
 * learned mailbox profile. Priority: own earlier mails to the contact,
 * then their mails to the user; without a signal the profile decides.
 */
export function formalityBlock(
  db: Database.Database,
  accountId: number,
  accountEmail: string,
  contactAddr: string | null,
  threadMessages: Array<{
    from_addr: string | null
    text_plain: string | null
    html_raw: string | null
  }>
): string {
  const allowEncrypted = encryptedMailAiAllowed(['draft']) ? 1 : 0
  const ownInThread = threadMessages
    .filter((m) => m.from_addr === accountEmail)
    .map((m) => stripQuoted(bodyText(m as ThreadMessageRow)))
  const ownSent = contactAddr
    ? (
        db
          .prepare(
            `SELECT b.text_plain FROM messages m
             JOIN folders f ON f.id = m.folder_id
             JOIN message_bodies b ON b.message_id = m.id
             WHERE m.account_id = ? AND f.special_use = '\\Sent'
               AND m.to_json LIKE ? AND b.text_plain IS NOT NULL
               AND (? = 1 OR NOT EXISTS (SELECT 1 FROM message_security s WHERE s.message_id = m.id AND s.encrypted = 1))
             ORDER BY m.date DESC LIMIT 5`
          )
          .all(accountId, `%${contactAddr.toLowerCase()}%`, allowEncrypted) as Array<{
          text_plain: string
        }>
      ).map((r) => stripQuoted(r.text_plain))
    : []
  const foreign = threadMessages
    .filter((m) => m.from_addr !== accountEmail)
    .map((m) => stripQuoted(bodyText(m as ThreadMessageRow)))
  const form = detectAddressForm([...ownInThread, ...ownSent]) ?? detectAddressForm(foreign)
  if (!form) return ''
  return `\n\nADDRESS RULE (takes PRIORITY over the style profile and all other instructions): in the conversation with this contact, ${
    form === 'sie'
      ? 'the formal "Sie" applies — consistently use the formal address (Sie/Ihnen/Ihre), never "du"'
      : 'the informal "du" applies — consistently use "du", never the formal "Sie"'
  }.`
}

/**
 * Manual style instructions (take precedence over the learned profile):
 * global (ai.styleInstructions) plus address-specific (ai.styleInstructions.<id>).
 */
export function styleInstructionsBlock(accountId?: number | null): string {
  const parts = [
    getSetting('ai.styleInstructions')?.trim(),
    accountId ? getSetting(`ai.styleInstructions.${accountId}`)?.trim() : null
  ].filter((x): x is string => !!x)
  if (parts.length === 0) return ''
  return `\n\nStyle instructions set by the user (take PRIORITY over everything else):\n${parts.join('\n')}`
}

export function signatureState(
  accountId: number,
  legacySignature: string | null
): { configured: boolean; reference: string } {
  const rawSignatureConfig = getSetting(`sig.${accountId}`)
  let reference = legacySignature?.trim() ?? ''
  let configured = reference.length > 0
  if (!rawSignatureConfig) return { configured, reference }
  try {
    const config = JSON.parse(rawSignatureConfig) as SignatureConfig
    const rendered = renderSignatureText(config)
    configured = Boolean(config.img || rendered.trim())
    reference = [config.values?.name, rendered]
      .filter((value): value is string => !!value?.trim())
      .join('\n')
  } catch {
    // Invalid legacy configuration: use the classic account signature.
  }
  return { configured, reference }
}
