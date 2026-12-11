import {
  analyzeAttachments,
  analyzeAuth,
  analyzeFormsAndPressure,
  analyzeLinks,
  analyzeScriptTricks,
  analyzeSender,
  analyzeSpamPatterns,
  extractLinks,
  type MailSignal,
  type MailSignalInput,
  type MailSignals,
  type SignalEmitter
} from './threat/analyzers'
import {
  BRANDS,
  isCountedSignal,
  MAX_HTML_SCAN,
  MAX_TEXT_SCAN,
  SIGNAL_DEFS,
  THREAT_SIGNAL_NAMES,
  type ThreatSignalName
} from './threat/data'
import { baseDomain, domainOfAddr, isHomoglyphHost, lookalikeBrand } from './threat/domains'

// Local, rule-based spam and phishing signals (without AI). Each signal has
// a weight for phishing and for spam; the sums yield the local scores.
// They also go as context into the decision model's `state` (the
// model weighs in) and are shown as warning signs in the mail view.
// Everything runs purely locally on data that is in the database anyway.

export {
  baseDomain,
  BRANDS,
  extractLinks,
  isHomoglyphHost,
  lookalikeBrand,
  SIGNAL_DEFS,
  THREAT_SIGNAL_NAMES,
  type MailSignal,
  type MailSignalInput,
  type MailSignals,
  type ThreatSignalName
}

export function computeMailSignals(input: MailSignalInput): MailSignals {
  const signals: MailSignal[] = []
  const add: SignalEmitter = (name, count, phishing, spam, line): void => {
    signals.push({ name, count, phishing, spam, line })
  }

  const fromDomain = domainOfAddr(input.fromAddr)
  const fromName = input.fromName ?? ''
  const subject = input.subject ?? ''
  const html = (input.html ?? '').slice(0, MAX_HTML_SCAN)
  const text = (input.text ?? '').slice(0, MAX_TEXT_SCAN)
  const filenames = (input.attachments ?? []).map((a) => a.filename ?? '')

  analyzeSender(input, fromDomain, fromName, add)
  analyzeAuth(input, add)
  analyzeScriptTricks(input, fromName, subject, html, text, filenames, add)
  const { hrefCount } = analyzeLinks(html, text, add)
  analyzeFormsAndPressure(html, subject, text, hrefCount > 0, add)
  analyzeAttachments(filenames, add)
  analyzeSpamPatterns(html, subject, text, add)

  let phishingScore = signals.reduce((sum, s) => sum + s.phishing, 0)
  let spamScore = signals.reduce((sum, s) => sum + s.spam, 0)
  // Known contact: spam is unlikely (phishing via hijacked accounts remains possible)
  if (input.knownSender) spamScore = Math.max(0, spamScore - 2)
  phishingScore = Math.min(phishingScore, 20)
  spamScore = Math.min(spamScore, 20)

  return {
    signals,
    codes: signals.map((s) => (isCountedSignal(s.name) ? `${s.name}:${s.count}` : s.name)),
    lines: signals.map((s) => s.line),
    phishingScore,
    spamScore
  }
}
