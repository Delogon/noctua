import { linkHostMismatch } from '@shared/link-check'
import { countInvisibleChars, findMixedScriptWords, hasBidiControls } from '@shared/confusables'
import type { MailAuthenticationStatus } from '@shared/types'
import {
  BIDI_CONTROL_RE,
  CONFIDENTIAL_PAYMENT,
  DANGEROUS_EXT,
  decodeInvisibleEntities,
  DOUBLE_EXT,
  EXECUTIVE_TITLE,
  FREEMAIL,
  HTML_EXT,
  MACRO_EXT,
  MAX_LINK_TEXT_SCAN,
  MAX_TEXT_SCAN,
  SENSITIVE_REQUEST_PHRASES,
  SHORTENERS,
  SPAM_PHRASES,
  type ThreatSignalName,
  URGENCY_PHRASES
} from './data'
import {
  baseDomain,
  brandInName,
  domainOfAddr,
  hostOf,
  isHomoglyphHost,
  isOfficial,
  isTrusted,
  lookalikeBrand,
  sameDomain,
  unicodeHost
} from './domains'

export interface MailSignal {
  /** machine-readable, without counter (e.g. "link_mismatch") */
  name: string
  count: number
  phishing: number
  spam: number
  /** English line for the decision model's state text */
  line: string
}

export interface MailSignals {
  signals: MailSignal[]
  /** e.g. ["reply_to_differs", "link_mismatch:2"] – counter only for count signals */
  codes: string[]
  lines: string[]
  phishingScore: number
  spamScore: number
}

export interface MailSignalInput {
  fromName: string | null
  fromAddr: string | null
  /** JSON array [{name, address}] from messages.reply_to */
  replyToJson: string | null
  html: string | null
  subject?: string | null
  /** Plain text of the mail (text/plain or derived from HTML) */
  text?: string | null
  attachments?: Array<{ filename: string | null; mimeType: string | null }>
  /** Result from Authentication-Results (only if the header lines are present) */
  auth?: {
    spf: MailAuthenticationStatus
    dkim: MailAuthenticationStatus
    dmarc: MailAuthenticationStatus
  } | null
  /** The mail server itself flagged the mail as spam (X-Spam-Flag/-Status) */
  serverSpamFlag?: boolean
  /** The account owner has written to this sender before */
  knownSender?: boolean
}

export type SignalEmitter = (
  name: ThreatSignalName,
  count: number,
  phishing: number,
  spam: number,
  line: string
) => void

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/** href/link text pairs from HTML (index scan, no DOM in the main process). */
export function extractLinks(html: string): Array<{ text: string; href: string }> {
  const out: Array<{ text: string; href: string }> = []
  const lower = html.toLowerCase()
  let pos = 0
  while (out.length < 300) {
    const open = lower.indexOf('<a', pos)
    if (open < 0) break
    // only real anchor tags (`<a `, `<a>`, `<a/`) — not `<abbr>`, `<article>`…
    const after = html[open + 2]
    if (after !== undefined && !/[\s/>]/.test(after)) {
      pos = open + 2
      continue
    }
    const tagEnd = html.indexOf('>', open)
    if (tagEnd < 0) break
    const tag = html.slice(open, tagEnd)
    const hrefMatch = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag)
    const close = lower.indexOf('</a', tagEnd)
    pos = close < 0 ? html.length : close + 3
    if (!hrefMatch) continue
    const href = (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? '').trim().replace(/&amp;/g, '&')
    const rawText = html.slice(
      tagEnd + 1,
      close < 0 ? Math.min(html.length, tagEnd + 1 + MAX_LINK_TEXT_SCAN) : close
    )
    const text = rawText
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim()
    out.push({ text, href })
  }
  return out
}

/** Bare URLs from plain text (for text-only mails). */
function extractTextUrls(text: string): string[] {
  return (text.match(/\bhttps?:\/\/[^\s<>"')\]]+/gi) ?? []).slice(0, 300)
}

function countMatches(text: string, patterns: RegExp[]): number {
  return patterns.filter((re) => re.test(text)).length
}

/** Subject in capitals or with !!!/$$$ — classic spam pattern. */
function isShoutingSubject(subject: string): boolean {
  const letters = subject.match(/\p{L}/gu) ?? []
  const upper = subject.match(/\p{Lu}/gu) ?? []
  const caps = letters.length >= 8 && upper.length / letters.length >= 0.7
  return caps || /[!?]{3,}|[$€£]{2,}/.test(subject)
}

export function analyzeSender(
  input: MailSignalInput,
  fromDomain: string | null,
  fromName: string,
  add: SignalEmitter
): void {
  // Domains the organisation trusts never count as impersonation
  const senderTrusted = isTrusted(fromDomain)
  if (fromDomain && fromName && !senderTrusted) {
    const found = fromName.match(/(?:[a-z0-9][a-z0-9-]*\.)+(?:[a-z]{2,})\b/gi) ?? []
    const other = found.map((d) => d.toLowerCase()).find((d) => !sameDomain(d, fromDomain))
    if (other) {
      add(
        'display_name_domain',
        1,
        2,
        1,
        `The display name mentions "${other}", but the real sender address belongs to ${fromDomain}`
      )
    }
  }

  if (fromDomain && input.replyToJson) {
    try {
      const list = JSON.parse(input.replyToJson) as Array<{ address?: string }>
      const other = list
        .map((r) => domainOfAddr(r.address))
        .find((d): d is string => !!d && !sameDomain(d, fromDomain) && !isTrusted(d))
      if (other) {
        add('reply_to_differs', 1, 1, 0, `Replies go to ${other}, but the sender is ${fromDomain}`)
      }
    } catch {
      // broken JSON: no signal
    }
  }

  let senderHomoglyph = false
  if (fromDomain && !senderTrusted && isHomoglyphHost(fromDomain)) {
    senderHomoglyph = true
    add(
      'homoglyph_sender',
      1,
      4,
      2,
      `The sender domain ${unicodeHost(fromDomain)} contains look-alike characters from another alphabet (e.g. Cyrillic) that resemble Latin letters`
    )
  }
  const senderLookalike =
    fromDomain && !senderHomoglyph && !senderTrusted ? lookalikeBrand(fromDomain) : null
  if (senderLookalike) {
    add(
      'lookalike_sender',
      1,
      4,
      1,
      `The sender domain ${fromDomain} imitates "${senderLookalike}" with swapped characters`
    )
  }
  const nameBrand = fromName && !senderTrusted ? brandInName(fromName) : null
  if (
    nameBrand &&
    fromDomain &&
    FREEMAIL.has(baseDomain(fromDomain)) &&
    !isOfficial(nameBrand, fromDomain)
  ) {
    add(
      'brand_freemail',
      1,
      3,
      1,
      `The display name claims to be "${nameBrand}", but the email comes from a free email address (${fromDomain})`
    )
  }

  if (
    nameBrand &&
    fromDomain &&
    !FREEMAIL.has(baseDomain(fromDomain)) &&
    !isOfficial(nameBrand, fromDomain) &&
    !senderHomoglyph &&
    !senderLookalike
  ) {
    add(
      'brand_other_domain',
      1,
      2,
      0,
      `The display name claims to be "${nameBrand}", but the email comes from ${fromDomain}, which is not one of its known domains`
    )
  }
  if (
    fromName &&
    !senderTrusted &&
    EXECUTIVE_TITLE.test(fromName) &&
    fromDomain &&
    FREEMAIL.has(baseDomain(fromDomain))
  ) {
    add(
      'executive_freemail',
      1,
      3,
      0,
      `The display name carries an executive title, but the email comes from a free email address (${fromDomain})`
    )
  }
}

export function analyzeAuth(input: MailSignalInput, add: SignalEmitter): void {
  if (input.auth) {
    if (input.auth.dmarc === 'fail') {
      add(
        'dmarc_fail',
        1,
        3,
        2,
        'DMARC check failed: the sender domain did not authorise this email'
      )
    } else if (
      input.auth.spf === 'fail' ||
      input.auth.spf === 'softfail' ||
      input.auth.dkim === 'fail'
    ) {
      add('auth_fail', 1, 1, 1, 'SPF or DKIM check of the sender failed')
    }
  }
  if (input.serverSpamFlag) {
    add('server_spam', 1, 0, 4, 'The mail server marked this email as spam')
  }
}

export function analyzeScriptTricks(
  input: MailSignalInput,
  fromName: string,
  subject: string,
  html: string,
  text: string,
  filenames: string[],
  add: SignalEmitter
): void {
  const mixed = new Set([
    ...findMixedScriptWords(`${fromName} ${subject}`),
    ...findMixedScriptWords(text, 10)
  ])
  if (mixed.size > 0) {
    add(
      'mixed_script',
      mixed.size,
      2,
      2,
      `${plural(mixed.size, 'word mixes', 'words mix')} Latin with Cyrillic/Greek letters (deception or filter evasion)`
    )
  }
  const headerInvisible = countInvisibleChars(`${fromName}${subject}`)
  const bodyInvisible = countInvisibleChars(
    input.text ? text : decodeInvisibleEntities(html).slice(0, MAX_TEXT_SCAN),
    true
  )
  if (headerInvisible > 0 || bodyInvisible >= 2) {
    add(
      'invisible_chars',
      1,
      1,
      2,
      'Invisible characters (zero-width spaces) between letters, typically used to evade spam filters'
    )
  }
  if (hasBidiControls(`${fromName}${subject}${filenames.join('')}`)) {
    add(
      'bidi_control',
      1,
      3,
      1,
      'Text-direction control characters in subject, name or file name (e.g. hiding ".exe")'
    )
  }
}

export function analyzeLinks(
  html: string,
  text: string,
  add: SignalEmitter
): { hrefCount: number } {
  const anchors = html ? extractLinks(html) : []
  const hrefs = anchors.length > 0 ? anchors.map((a) => a.href) : extractTextUrls(text)
  let mismatches = 0
  for (const link of anchors) {
    if (linkHostMismatch(link.text, link.href) && !isTrusted(hostOf(link.href))) mismatches += 1
  }
  let ipLinks = 0
  let puny = 0
  let homoglyph = 0
  let lookalike = 0
  let userinfo = 0
  let script = 0
  let shortener = 0
  for (const href of hrefs) {
    if (/^\s*(?:javascript|vbscript|data):/i.test(href)) {
      script += 1
      continue
    }
    let url: URL
    try {
      url = new URL(href)
    } catch {
      continue
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue
    const host = url.hostname.toLowerCase()
    // Link targets the organisation trusts (its own tools, tracking domains)
    if (isTrusted(host)) continue
    if (url.username) userinfo += 1
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) ipLinks += 1
    // Homoglyph rules out lookalike/punycode – one link, one deception
    if (isHomoglyphHost(host)) homoglyph += 1
    else if (lookalikeBrand(host)) lookalike += 1
    else if (/(?:^|\.)xn--/.test(host)) puny += 1
    if (SHORTENERS.has(host.replace(/^www\./, ''))) shortener += 1
  }
  if (mismatches > 0) {
    add(
      'link_mismatch',
      mismatches,
      3,
      1,
      `${plural(mismatches, 'link', 'links')}: the visible link text shows a different host than the actual target`
    )
  }
  if (homoglyph > 0) {
    add(
      'homoglyph_link',
      homoglyph,
      4,
      1,
      `${plural(homoglyph, 'link leads', 'links lead')} to a domain with look-alike characters from another alphabet`
    )
  }
  if (lookalike > 0) {
    add(
      'lookalike_link',
      lookalike,
      3,
      1,
      `${plural(lookalike, 'link leads', 'links lead')} to a domain imitating a well-known brand with swapped characters`
    )
  }
  if (ipLinks > 0) {
    add(
      'ip_link',
      ipLinks,
      2,
      1,
      `${plural(ipLinks, 'link leads', 'links lead')} to a raw IP address`
    )
  }
  if (puny > 0) {
    add(
      'punycode_link',
      puny,
      1,
      0,
      `${plural(puny, 'link uses', 'links use')} a punycode domain (xn--)`
    )
  }
  if (userinfo > 0) {
    add(
      'userinfo_link',
      userinfo,
      3,
      0,
      `${plural(userinfo, 'link hides', 'links hide')} the real target behind an "@" (https://bank.example@other.example)`
    )
  }
  if (script > 0) {
    add(
      'script_link',
      script,
      3,
      0,
      `${plural(script, 'link contains', 'links contain')} script or data URLs`
    )
  }
  if (shortener > 0) {
    add(
      'shortener_link',
      shortener,
      1,
      1,
      `${plural(shortener, 'link uses', 'links use')} a URL shortener that hides the target`
    )
  }
  return { hrefCount: hrefs.length }
}

export function analyzeFormsAndPressure(
  html: string,
  subject: string,
  text: string,
  hasLinks: boolean,
  add: SignalEmitter
): void {
  if (/<form\b/i.test(html) || /<input\b[^>]*type\s*=\s*["']?password/i.test(html)) {
    add(
      'credential_form',
      1,
      3,
      0,
      'The email contains an input form (possible request for credentials)'
    )
  }
  const urgency = countMatches(`${subject}\n${text}`, URGENCY_PHRASES)
  if (urgency > 0 && hasLinks) {
    add(
      'urgency_language',
      1,
      urgency >= 2 ? 2 : 1,
      0,
      'Typical pressure phrases (account locked, confirm your data, deadline in hours) together with links'
    )
  }

  const requestText = `${subject}\n${text}`
  if (countMatches(requestText, SENSITIVE_REQUEST_PHRASES) > 0) {
    add('sensitive_request', 1, 2, 1, 'Asks for bank details, card data, credentials or a fee')
  }
  if (CONFIDENTIAL_PAYMENT.test(requestText)) {
    add(
      'confidential_payment',
      1,
      2,
      0,
      'Asks for a payment or transfer to be handled confidentially (typical of CEO fraud)'
    )
  }
}

export function analyzeAttachments(filenames: string[], add: SignalEmitter): void {
  let dangerous = 0
  let macro = 0
  let htmlAtt = 0
  let doubleExt = 0
  for (const name of filenames) {
    const clean = name.trim().replace(BIDI_CONTROL_RE, '')
    if (DANGEROUS_EXT.test(clean)) dangerous += 1
    else if (MACRO_EXT.test(clean)) macro += 1
    else if (HTML_EXT.test(clean)) htmlAtt += 1
    if (DOUBLE_EXT.test(clean) && (DANGEROUS_EXT.test(clean) || HTML_EXT.test(clean))) {
      doubleExt += 1
    }
  }
  if (dangerous > 0) {
    add(
      'dangerous_attachment',
      dangerous,
      3,
      1,
      `${plural(dangerous, 'attachment is', 'attachments are')} executable (program, script or disk image)`
    )
  }
  if (macro > 0) {
    add(
      'macro_attachment',
      macro,
      2,
      0,
      `${plural(macro, 'attachment contains', 'attachments contain')} Office macros`
    )
  }
  if (htmlAtt > 0) {
    add(
      'html_attachment',
      htmlAtt,
      2,
      0,
      `${plural(htmlAtt, 'attachment is', 'attachments are')} an HTML/SVG file (a common way to deliver fake login pages)`
    )
  }
  if (doubleExt > 0) {
    add(
      'double_extension',
      doubleExt,
      2,
      0,
      `${plural(doubleExt, 'attachment is', 'attachments are')} disguised with a double extension (e.g. "invoice.pdf.exe")`
    )
  }
}

export function analyzeSpamPatterns(
  html: string,
  subject: string,
  text: string,
  add: SignalEmitter
): void {
  const spamPhrases = countMatches(`${subject}\n${text}`, SPAM_PHRASES)
  if (spamPhrases > 0) {
    add(
      'spam_phrases',
      spamPhrases,
      0,
      Math.min(3, spamPhrases),
      `${plural(spamPhrases, 'typical spam phrase', 'typical spam phrases')} (prizes, crypto returns, inheritance …)`
    )
  }
  if (subject && isShoutingSubject(subject)) {
    add('shouting_subject', 1, 0, 1, 'Subject in capitals or with piled-up !!!/$$$')
  }
  if (html && /<img\b/i.test(html) && text.replace(/\s+/g, ' ').trim().length < 120) {
    add(
      'image_only',
      1,
      0,
      1,
      'The email consists almost entirely of images (text unreadable for filters)'
    )
  }
  const hidden = (
    html.match(/font-size\s*:\s*0(?:px|pt|em)?\s*[;"']|visibility\s*:\s*hidden/gi) ?? []
  ).length
  if (hidden >= 5) {
    add('hidden_text', 1, 0, 1, 'Lots of hidden text in the HTML (filter evasion)')
  }
}
