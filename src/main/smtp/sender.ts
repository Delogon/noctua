import nodemailer from 'nodemailer'
import type Database from 'better-sqlite3-multiple-ciphers'
import { UserError } from '@shared/errors'
import { getSecret } from '../auth/secrets'
import { getSetting } from '../db'
import { accountSecretKey, isLoopbackHost, type AccountRow } from '../auth/providers'
import { detectImplicitTls, forgetTlsMode } from './tls-mode'
import { pinnedLoopbackTls, type PinnedTlsOptions } from '../auth/loopback-tls'
import { msAccessToken } from '../auth/msal'
import { googleAccessToken } from '../auth/google'
import {
  appendSignatureText,
  fitSignatureImage,
  signatureImageBackground,
  type SignatureImageShape
} from '@shared/signature'
import { renderSignatureImage } from './signature-image'
import { randomUUID } from 'node:crypto'
import type Mail from 'nodemailer/lib/mailer'
import { buildOutgoingSecureMail, mustEncrypt, outgoingSecurity } from '../mail-security'
import type { ResolvedAttachment } from '@shared/outgoing-attachments'

export interface OutgoingMail {
  accountId: number
  to: string[]
  cc: string[]
  bcc?: string[]
  subject: string
  textBody: string
  htmlBody?: string
  replyToMessageId?: number
  /** iMIP: calendar part (multipart/alternative with text/calendar; method=…, RFC 6047) */
  icalEvent?: { method: string; content: string }
  /** Stable Message-ID (from the outbox) — makes a sent mail recognizable. */
  messageId?: string
  /** OpenPGP: undefined = automatic (all recipients have keys), true/false = composer toggle */
  encrypt?: boolean
  /** User attachments (files, forwarded attachments) */
  attachments?: ResolvedAttachment[]
}

interface StoredSignature {
  blocks?: string[]
  values?: Record<string, string>
  img?: boolean
  imgData?: string
  imgShape?: SignatureImageShape
  imgPos?: 'left' | 'top' | 'bottom'
  imgWidth?: number
  imgHeight?: number
  imgBorder?: boolean
  imgPadding?: number
  imgBackground?: string | null
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function signatureText(sig: StoredSignature): string {
  return (sig.blocks ?? [])
    .map((key) => (key === 'rule' ? '—' : (sig.values?.[key] ?? '').trim()))
    .filter(Boolean)
    .join('\n')
}

function signatureBlocksHtml(sig: StoredSignature): string {
  return (sig.blocks ?? [])
    .map((key) => {
      if (key === 'rule')
        return '<div style="width:220px;max-width:100%;border-top:1px solid #17150f;margin:7px 0"></div>'
      const value = escapeHtml((sig.values?.[key] ?? '').trim())
      if (!value) return ''
      if (key === 'name')
        return `<div style="font-weight:600;font-size:14px;color:#17150f">${value}</div>`
      if (key === 'title' || key === 'claim') {
        return `<div style="font-style:italic;font-size:12px;color:#57503f;margin-top:3px">${value}</div>`
      }
      if (key === 'studio') {
        return `<div style="font-weight:600;font-size:11px;letter-spacing:1px;color:#17150f;margin-top:3px">${value}</div>`
      }
      return `<div style="font-size:11px;color:#6e6759;margin-top:3px">${value}</div>`
    })
    .join('')
}

const DANGEROUS_BLOCK_RE =
  /<(script|style|iframe|object|embed|form|svg|math|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi
const DANGEROUS_TAG_RE =
  /<\/?(?:script|style|iframe|object|embed|form|meta|base|link|svg|math|noscript|template)\b[^>]*>?/gi
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g

function decodeHtmlAttrEntities(value: string): string {
  return value
    .replace(/&#(\d+);?/g, (_, code: string) => {
      const n = Number.parseInt(code, 10)
      return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : ''
    })
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => {
      const n = Number.parseInt(hex, 16)
      return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : ''
    })
    .replace(/&colon;/gi, ':')
    .replace(/&(?:tab|newline);/gi, '')
}

function isDangerousUri(attrName: string, rawValue: string): boolean {
  const decoded = decodeHtmlAttrEntities(rawValue)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0020\u007f]+/g, '')
    .toLowerCase()
  if (decoded.startsWith('javascript:') || decoded.startsWith('vbscript:')) return true
  if (decoded.startsWith('data:')) {
    if (
      attrName.toLowerCase() === 'src' &&
      /^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(decoded)
    ) {
      return false
    }
    return true
  }
  return false
}

function sanitizeTagAttributes(attrs: string): string {
  return attrs
    .replace(
      /(?<=^|[\s/])(?:on[a-z0-9_-]+|srcdoc)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/gi,
      ''
    )
    .replace(
      /\b(href|src|action|formaction|xlink:href|poster|cite|background)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi,
      (full, attr: string, dq?: string, sq?: string, uq?: string) => {
        const val = dq ?? sq ?? uq ?? ''
        return isDangerousUri(attr, val) ? `${attr}="#"` : full
      }
    )
}

export function safeBodyHtml(html: string): string {
  let clean = html.replace(HTML_COMMENT_RE, '')
  let prev = ''
  while (clean !== prev) {
    prev = clean
    clean = clean.replace(DANGEROUS_BLOCK_RE, '')
  }
  clean = clean.replace(DANGEROUS_TAG_RE, '')
  return clean.replace(
    /<([a-zA-Z][\w:-]*)([\s/][^>]*?)?(\s*\/?)>/g,
    (_m, tag: string, attrs?: string, close?: string) => {
      if (!attrs) return `<${tag}${close ?? ''}>`
      return `<${tag}${sanitizeTagAttributes(attrs)}${close ?? ''}>`
    }
  )
}

/**
 * Sends via the account's SMTP server. Threading headers (In-Reply-To,
 * References) are derived from the replied-to message — so the reply
 * lands in the right thread for the recipient. Gmail/Outlook/Bridge store
 * the mail in the Sent folder server-side themselves (no APPEND needed).
 */
export async function sendMail(db: Database.Database, mail: OutgoingMail): Promise<void> {
  const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(mail.accountId) as
    AccountRow | undefined
  if (!account) throw new UserError('Konto nicht gefunden')

  let auth: { user: string; pass: string } | { type: 'OAuth2'; user: string; accessToken: string }
  if (account.credential_type === 'oauth-ms') {
    auth = {
      type: 'OAuth2',
      user: account.email,
      accessToken: await msAccessToken(account.email)
    }
  } else if (account.credential_type === 'oauth-google') {
    auth = {
      type: 'OAuth2',
      user: account.email,
      accessToken: await googleAccessToken(account.email)
    }
  } else {
    const password = getSecret(accountSecretKey(account.id))
    if (!password) throw new Error('Kein Passwort im Tresor für dieses Konto')
    auth = { user: account.email, pass: password }
  }

  let inReplyTo: string | undefined
  let references: string | undefined
  if (mail.replyToMessageId) {
    const original = db
      .prepare('SELECT message_id, refs FROM messages WHERE id = ?')
      .get(mail.replyToMessageId) as { message_id: string | null; refs: string | null } | undefined
    if (original?.message_id) {
      inReplyTo = original.message_id
      references = [original.refs, original.message_id].filter(Boolean).join(' ')
    }
  }

  // OpenPGP before connecting: an explicit "encrypt" that cannot be honoured
  // fails here, before anything is sent.
  // In automatic mode a key problem (vault locked, broken key) never stops
  // the mail; it then simply goes out as before, without Autocrypt.
  let security: Awaited<ReturnType<typeof outgoingSecurity>>
  try {
    security = await outgoingSecurity(db, mail, account.email)
  } catch (error) {
    if (mail.encrypt === true || mustEncrypt(mail)) throw error
    console.warn(
      `[pgp] Ausgehende Verschlüsselung übersprungen: ${error instanceof Error ? error.message.slice(0, 120) : 'unbekannt'}`
    )
    security = { autocrypt: null, encryption: null, smime: null }
  }

  // Public servers: the mode follows the port convention (465 = SSL,
  // 587 = STARTTLS). On loopback (Proton Bridge) it is configurable and
  // is therefore detected at the server instead of guessed.
  const loopback = isLoopbackHost(account.smtp_host)
  const implicitTls = loopback
    ? await detectImplicitTls(account.smtp_host, account.smtp_port)
    : account.smtp_port === 465
  // Loopback (Proton Bridge): self-signed certificate only with a matching pin
  let loopbackTls: PinnedTlsOptions | undefined
  if (loopback) {
    try {
      loopbackTls = await pinnedLoopbackTls(
        account.id,
        account.smtp_host,
        account.smtp_port,
        'smtp',
        implicitTls
      )
    } catch (error) {
      // Possibly misdetected mode — detect again on the next attempt
      forgetTlsMode(account.smtp_host, account.smtp_port)
      throw error
    }
  }
  const transport = nodemailer.createTransport({
    host: account.smtp_host,
    port: account.smtp_port,
    secure: implicitTls,
    // Without implicit TLS: enforce STARTTLS (no plaintext fallback) — also
    // on loopback, so a foreign process on the port never sees AUTH in plaintext
    requireTLS: !implicitTls,
    connectionTimeout: 30_000,
    greetingTimeout: 20_000,
    socketTimeout: 60_000,
    auth,
    ...(loopbackTls ? { tls: loopbackTls } : {})
  })

  try {
    // Formatted composer and signature builder produce an HTML alternative;
    // the text stays fully intact for plain-text clients.
    let html: string | undefined
    let attachments: Array<{ cid: string; filename: string; content: Buffer }> | undefined
    // User attachments ride along in every variant (plain, HTML, encrypted —
    // the PGP/MIME builder encrypts the whole inner MIME tree).
    const userAttachments: Mail.Attachment[] = (mail.attachments ?? []).map((a) => ({
      filename: a.filename,
      contentType: a.mimeType,
      content: Buffer.from(a.contentBase64, 'base64')
    }))
    let plainText = mail.textBody
    try {
      const raw = getSetting(`sig.${mail.accountId}`, db)
      const sig = raw ? (JSON.parse(raw) as StoredSignature) : null
      const plainSignature = sig ? signatureText(sig) : (account.signature?.trim() ?? '')
      plainText = appendSignatureText(mail.textBody, plainSignature)
      const bodyText =
        plainSignature && plainText.trimEnd().endsWith(plainSignature)
          ? plainText.trimEnd().slice(0, -plainSignature.length).trimEnd()
          : plainText
      const bodyHtml = mail.htmlBody?.trim()
        ? safeBodyHtml(mail.htmlBody)
        : `<div style="white-space:pre-wrap">${escapeHtml(bodyText)}</div>`

      let imageHtml = ''
      let layout: ReturnType<typeof fitSignatureImage> | null = null
      if (sig?.img && sig.imgData?.startsWith('data:image/')) {
        const [, b64] = sig.imgData.split(',')
        const radius = sig.imgShape === 'circle' ? '50%' : sig.imgShape === 'rounded' ? '10px' : '0'
        layout = fitSignatureImage(sig.imgWidth, sig.imgHeight, sig.imgShape, sig.imgPadding)
        const source = Buffer.from(b64, 'base64')
        const background = signatureImageBackground(sig.imgBackground)
        attachments = [
          {
            cid: 'noctua-sig',
            filename: 'signatur.png',
            content: await renderSignatureImage(source, layout, sig.imgShape, background)
          }
        ]
        const border = sig.imgBorder === false ? 'none' : '1px solid #17150f'
        imageHtml = `<img src="cid:noctua-sig" width="${layout.width}" height="${layout.height}" style="display:block!important;box-sizing:border-box!important;width:${layout.width}px!important;height:${layout.height}px!important;max-width:${layout.width}px!important;max-height:${layout.height}px!important;padding:0!important;border:${border};border-radius:${radius};object-fit:contain;background:transparent!important" alt="">`
      }

      const blocks = sig
        ? signatureBlocksHtml(sig)
        : plainSignature
          ? `<div style="white-space:pre-wrap">${escapeHtml(plainSignature)}</div>`
          : ''
      let signatureHtml = ''
      if (blocks || imageHtml) {
        if (!imageHtml) signatureHtml = `<div style="margin-top:14px">${blocks}</div>`
        else if (sig?.imgPos === 'top') {
          signatureHtml = `<div style="margin-top:14px">${imageHtml}<div style="margin-top:10px">${blocks}</div></div>`
        } else if (sig?.imgPos === 'bottom') {
          signatureHtml = `<div style="margin-top:14px">${blocks}<div style="margin-top:10px">${imageHtml}</div></div>`
        } else {
          signatureHtml = `<table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:14px;border-collapse:collapse"><tr><td width="${layout?.width ?? 180}" valign="top" style="width:${layout?.width ?? 180}px;max-width:${layout?.width ?? 180}px;padding-right:14px">${imageHtml}</td><td valign="top">${blocks}</td></tr></table>`
        }
      }
      if (mail.htmlBody?.trim() || signatureHtml || imageHtml) {
        html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#17150f">${bodyHtml}${signatureHtml}</div>`
      }
    } catch (error) {
      console.warn(
        '[smtp] HTML-Signatur/Body konnte nicht gebaut werden, Fallback auf Reintext:',
        error instanceof Error ? error.message : error
      )
      html = undefined
      attachments = undefined
      plainText = appendSignatureText(mail.textBody, account.signature?.trim() ?? '')
    }

    const domain = account.email.split('@')[1] || 'noctua.local'
    const message: Mail.Options & { messageId: string; date: Date } = {
      from: account.display_name
        ? { name: account.display_name, address: account.email }
        : account.email,
      to: mail.to,
      cc: mail.cc.length > 0 ? mail.cc : undefined,
      bcc: mail.bcc && mail.bcc.length > 0 ? mail.bcc : undefined,
      subject: mail.subject,
      text: plainText,
      ...(html ? { html } : {}),
      ...(html && attachments
        ? { attachments: [...attachments, ...userAttachments] }
        : userAttachments.length > 0
          ? { attachments: userAttachments }
          : {}),
      messageId: mail.messageId ?? `<${randomUUID()}@${domain}>`,
      date: new Date(),
      ...(mail.icalEvent ? { icalEvent: mail.icalEvent } : {}),
      inReplyTo,
      references
    }

    const envelope = {
      from: account.email,
      to: [...mail.to, ...mail.cc, ...(mail.bcc ?? [])]
    }
    const raw = await buildOutgoingSecureMail(message, security)
    if (raw) {
      await transport.sendMail({ envelope, raw })
    } else {
      await transport.sendMail({
        ...message,
        ...(security.autocrypt
          ? { headers: { Autocrypt: { prepared: true, value: security.autocrypt } } }
          : {})
      })
    }
  } catch (error) {
    // Misdetected mode (e.g. Bridge reconfigured)? On the
    // next attempt detect again instead of sticking to the cache.
    if (loopback) forgetTlsMode(account.smtp_host, account.smtp_port)
    throw error
  } finally {
    transport.close()
  }
}
