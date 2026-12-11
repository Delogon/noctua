import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3-multiple-ciphers'
import { UserError } from '@shared/errors'
import type { PushFn } from '@shared/ipc-contract'
import {
  ENCRYPTED_AI_BLOCKED,
  encryptedMailAiAllowed,
  isEncryptedMessage,
  threadHasEncryptedMessage
} from '../pgp/ai-policy'
import { buildAvailabilityBlock } from './availability'
import { logUsage } from './budget'
import {
  BASE_STYLE_RULES,
  bodyText,
  formalityBlock,
  signatureState,
  styleExamples,
  styleInstructionsBlock,
  type ThreadMessageRow
} from './draft-context'
import {
  createCompositionModeParser,
  createRollingSignatureTailStream,
  createSubjectProtocolParser,
  type ParsedChunk,
  type ParsedCompositionMode
} from './draft-protocol'
import { writingRequestOptions } from './local-thinking'
import { outputLanguage } from './output-language'
import { currentDateLine, localStamp } from './prompt-date'
import { requireTaskWithBudget } from './providers/registry'
import {
  extractContactStyle,
  getStyleProfile,
  refreshStyleProfile,
  stripQuoted
} from './style'
import {
  UNTRUSTED_SYSTEM_NOTE,
  sanitizeUntrusted,
  sanitizeUntrustedLine,
  wrapUntrusted
} from './untrusted'

export { createCompositionModeParser, createSubjectProtocolParser } from './draft-protocol'

/** Interval for "the model is thinking" pings while a local model reasons. */
const THINKING_PING_MS = 1_000

/**
 * Reports "the model is thinking" at most once a second, so the composer shows
 * progress while a local thinking model works (up to a minute on a small 9B).
 */
function thinkingProgress(push: PushFn, draftId: string): () => void {
  let last = 0
  return () => {
    const now = Date.now()
    if (now - last < THINKING_PING_MS) return
    last = now
    push('ai:draftChunk', {
      draftId,
      chunk: '',
      done: false,
      error: null,
      subject: null,
      thinking: true
    })
  }
}

/**
 * Stream options for a draft: report thinking progress only when thinking was
 * actually allowed for this request (`reasoningEffort: null`).
 */
function draftStreamOpts(
  push: PushFn,
  draftId: string,
  request: { reasoningEffort?: null }
): { onReasoning?: () => void } {
  return request.reasoningEffort === null ? { onReasoning: thinkingProgress(push, draftId) } : {}
}

/**
 * Streams a reply draft (Opus) into the composer. Chunks go out as
 * ai:draftChunk events; the draft is always editable, sending is
 * strictly manual.
 */
export function startDraftReply(
  db: Database.Database,
  push: PushFn,
  input: { threadKey: string; instruction?: string; idea?: string; reviseText?: string }
): { draftId: string } {
  const draftId = randomUUID()
  void runDraft(db, push, draftId, input).catch((error) => {
    push('ai:draftChunk', {
      draftId,
      chunk: '',
      done: true,
      error: error instanceof Error ? error.message : String(error),
      subject: null
    })
  })
  return { draftId }
}

async function runDraft(
  db: Database.Database,
  push: PushFn,
  draftId: string,
  input: { threadKey: string; instruction?: string; idea?: string; reviseText?: string }
): Promise<void> {
  const {
    client,
    model,
    profile: aiProfile
  } = requireTaskWithBudget(db, 'draft', 'KI-Budget aufgebraucht – Entwurf nicht gestartet')
  if (threadHasEncryptedMessage(db, input.threadKey) && !encryptedMailAiAllowed(['draft'])) {
    throw new UserError(ENCRYPTED_AI_BLOCKED)
  }

  const messages = db
    .prepare(
      `SELECT m.id, m.account_id, m.from_name, m.from_addr, m.subject, m.date,
              b.text_plain, b.html_raw
       FROM messages m LEFT JOIN message_bodies b ON b.message_id = m.id
       WHERE m.thread_key = ?
       ORDER BY coalesce(m.date, m.internal_date, 0) DESC LIMIT 10`
    )
    .all(input.threadKey) as ThreadMessageRow[]
  if (messages.length === 0) throw new UserError('Unterhaltung nicht gefunden')

  const accountId = messages[0].account_id
  const account = db
    .prepare('SELECT email, display_name, signature FROM accounts WHERE id = ?')
    .get(accountId) as { email: string; display_name: string | null; signature: string | null }
  const replySignature = signatureState(accountId, account.signature)
  const lastForeign = messages.find((m) => m.from_addr !== account.email) ?? messages[0]
  const examples = styleExamples(db, accountId, lastForeign.from_addr)

  // Style profile: learn once, then from the settings; plus the concrete
  // salutation/closing the user uses with exactly this contact.
  let profile = getStyleProfile(accountId)
  if (!profile) {
    try {
      profile = await refreshStyleProfile(db, accountId)
    } catch (error) {
      console.warn('[drafts] Stil-Profil konnte nicht gelernt werden:', error)
    }
  }
  const contactStyle = extractContactStyle(db, accountId, lastForeign.from_addr)
  const formality = formalityBlock(db, accountId, account.email, lastForeign.from_addr, messages)

  // SEC-15: mail content is untrusted — cleaned and in delimiters
  const threadContext = wrapUntrusted(
    'THREAD',
    [...messages]
      .reverse()
      .map(
        (m) =>
          `--- ${sanitizeUntrustedLine(m.from_name ?? m.from_addr ?? '?', 120)} (${m.date ? localStamp(m.date) : '?'}) ---\n${sanitizeUntrusted(bodyText(m), 1500)}`
      )
      .join('\n\n')
  )

  // Availability (opt-out via ai.draftUseCalendar): only if the mail asks for an appointment
  const availability = buildAvailabilityBlock(db, {
    now: Date.now(),
    lastMessageText: stripQuoted(bodyText(lastForeign)),
    hasEventSuggestion: !!db
      .prepare(
        `SELECT 1 FROM event_suggestions WHERE thread_key = ? AND state != 'dismissed' LIMIT 1`
      )
      .get(input.threadKey)
  })

  const profileBlock = profile
    ? `\n\nThe user's writing style profile (learned from sent emails):
- Languages: ${profile.languages.join(', ') || 'unknown'}
- Informal/formal address (du/Sie): ${profile.formality || 'unknown'}
- Typical salutations: ${profile.greetings.join(' | ') || '—'}
- Typical sign-offs: ${replySignature.configured ? 'covered by the separate signature and NOT written into the reply text' : profile.closings.join(' | ') || '—'}
- Traits: ${profile.style_notes.join('; ') || '—'}`
    : ''
  const contactBlock =
    contactStyle.salutation || (!replySignature.configured && contactStyle.closing)
      ? `\n\nWith EXACTLY THIS contact the user usually writes:${
          contactStyle.salutation ? `\n- Salutation: "${contactStyle.salutation}"` : ''
        }${!replySignature.configured && contactStyle.closing ? `\n- Sign-off: "${contactStyle.closing}"` : ''}
Use exactly this register.`
      : ''

  const systemPrompt = `${currentDateLine()}
You draft email replies for ${account.display_name ?? account.email} <${account.email}>.
${UNTRUSTED_SYSTEM_NOTE}
Rules:
- Reply in the language of the last incoming message.
- Match the user's tone: the style profile and contact register below are authoritative,
  the style examples show it in action.
- Output ONLY the email text: no subject line, no explanations, no placeholders such as [Name].
${
  replySignature.configured
    ? '- A separate signature is set up for this mailbox. End right after the last sentence of content. Write NO sign-off, NO name and NO signature, title, organisation or contact line.'
    : "- End with the user's sign-off and at most their first name."
}
- Be concrete and brief, and do not invent facts that are not in the thread.
${BASE_STYLE_RULES}${profileBlock}${contactBlock}${formality}${styleInstructionsBlock(accountId)}${availability ?? ''}${
    examples.length > 0
      ? `\n\nStyle examples from the user (earlier sent emails):\n\n${examples.map((e, i) => `Example ${i + 1}:\n${wrapUntrusted('MAIL', e)}`).join('\n\n')}`
      : ''
  }`

  const userPrompt = `Conversation (oldest first):\n\n${threadContext}\n\nWrite a reply to the last message from ${sanitizeUntrustedLine(lastForeign.from_name ?? lastForeign.from_addr, 120)}.${
    input.instruction ? `\nInstruction from the user: ${input.instruction}` : ''
  }${
    input.reviseText?.trim() && input.idea?.trim()
      ? `\nThe user already has this draft:\n---DRAFT---\n${input.reviseText.trim()}\n---END DRAFT---\nApply the following change requests to the draft and output the complete revised reply. Everything the requests do not affect stays word for word:\n${input.idea.trim()}`
      : input.idea?.trim()
        ? `\nThe user provided these bullet points/this dictation as the basis — turn it into the reply:\n${input.idea.trim()}`
        : ''
  }`

  const tailStream = replySignature.configured
    ? createRollingSignatureTailStream(replySignature.reference)
    : null
  // No reasoning_effort here: writing keeps the adapter default (off for local
  // providers). Thinking does help a small model write a better reply — measured
  // with a 9B model: off = 14 tokens/0.3 s but a vague or invented sentence,
  // on = 3,800-6,500 tokens/50-90 s and a correct one. Opt-in via
  // `ai.localThinking` (Settings → AI); the budget then grows with it.
  const writing = writingRequestOptions(aiProfile, 1500)
  const { usage } = await client.stream(
    {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      temperature: 0.7,
      ...writing
    },
    (delta) => {
      const out = tailStream ? tailStream.feed(delta) : delta
      if (out) push('ai:draftChunk', { draftId, chunk: out, done: false, error: null, subject: null })
    },
    draftStreamOpts(push, draftId, writing)
  )
  // The adapter estimates usage itself if the stream doesn't provide any
  logUsage(db, model, usage.inputTokens, usage.outputTokens, usage.costUsd)
  if (tailStream) {
    const safeTail = tailStream.flush()
    if (safeTail) {
      push('ai:draftChunk', {
        draftId,
        chunk: safeTail,
        done: false,
        error: null,
        subject: null
      })
    }
  }
  push('ai:draftChunk', { draftId, chunk: '', done: true, error: null, subject: null })
}

/**
 * Streams a short follow-up "nudge" for an unanswered sent
 * mail (waiting view). Polite, without pressure, in the style of the sending account.
 * With `idea`, the owl rephrases the nudge edited/dictated by the user
 * (⌘J in the nudge composer).
 */
export function startDraftNudge(
  db: Database.Database,
  push: PushFn,
  input: { messageId: number; idea?: string }
): { draftId: string } {
  const draftId = randomUUID()
  void runDraftNudge(db, push, draftId, input).catch((error) => {
    push('ai:draftChunk', {
      draftId,
      chunk: '',
      done: true,
      error: error instanceof Error ? error.message : String(error),
      subject: null
    })
  })
  return { draftId }
}

async function runDraftNudge(
  db: Database.Database,
  push: PushFn,
  draftId: string,
  input: { messageId: number; idea?: string }
): Promise<void> {
  const { client, model, profile: aiProfile } = requireTaskWithBudget(db, 'draft')

  const sent = db
    .prepare(
      `SELECT m.account_id, m.subject, m.to_json, m.date, b.text_plain
       FROM messages m LEFT JOIN message_bodies b ON b.message_id = m.id
       WHERE m.id = ?`
    )
    .get(input.messageId) as
    | {
        account_id: number
        subject: string | null
        to_json: string
        date: number | null
        text_plain: string | null
      }
    | undefined
  if (!sent) throw new UserError('Gesendete E-Mail nicht gefunden')
  if (isEncryptedMessage(db, input.messageId) && !encryptedMailAiAllowed(['draft'])) {
    throw new UserError(ENCRYPTED_AI_BLOCKED)
  }

  const account = db
    .prepare('SELECT email, display_name, signature FROM accounts WHERE id = ?')
    .get(sent.account_id) as
    | {
        email: string
        display_name: string | null
        signature: string | null
      }
    | undefined
  if (!account) throw new UserError('Konto zur E-Mail nicht gefunden')
  // Signature behavior exactly as for the reply draft: if a signature is
  // set up, the model writes no closing/signature — sending
  // appends it exactly once (sendMail/appendSignatureText).
  const nudgeSignature = signatureState(sent.account_id, account.signature)
  let to: { name?: string; address: string } | undefined
  try {
    to = (JSON.parse(sent.to_json ?? '[]') as Array<{ name?: string; address: string }>)[0]
  } catch {
    to = undefined
  }
  const profile = getStyleProfile(sent.account_id)
  const days = sent.date ? Math.floor((Date.now() - sent.date) / 86_400_000) : 0

  const profileBlock = profile
    ? `\nUser's style: ${profile.formality || '?'}; typical sign-offs: ${nudgeSignature.configured ? 'covered by the separate signature and NOT written into the text' : profile.closings.join(' | ') || '—'}; traits: ${profile.style_notes.join('; ') || '—'}`
    : ''
  const formality = formalityBlock(db, sent.account_id, account.email, to?.address ?? null, [
    { from_addr: account.email, text_plain: sent.text_plain, html_raw: null }
  ])
  const signatureRule = nudgeSignature.configured
    ? 'a separate signature is set up for this mailbox: end right after the last sentence of content and write NO sign-off, NO name and NO signature, title, organisation or contact line'
    : "the user's sign-off, NO signature"
  const systemPrompt = `${currentDateLine()}
You write a very short, friendly follow-up ("nudge") on behalf of ${account.display_name ?? account.email} <${account.email}>.
${UNTRUSTED_SYSTEM_NOTE}
Rules: polite, no pressure, 2–4 sentences, the language of the original email, ${signatureRule}, no subject line, no explanations.
${BASE_STYLE_RULES}${profileBlock}${formality}${styleInstructionsBlock(sent.account_id)}`
  const recipientLabel = sanitizeUntrustedLine(to?.name ?? to?.address ?? '?', 120)
  const subjectLabel = sanitizeUntrustedLine(sent.subject ?? '—', 300) || '—'
  const cleanedBody = sanitizeUntrusted(stripQuoted(sent.text_plain ?? ''), 1200)
  const userPrompt = `Email sent ${days} days ago to ${recipientLabel} (subject: ${subjectLabel}):\n${wrapUntrusted('MAIL', cleanedBody || '(no text content)')}\n\nThere was no reply. ${
    input.idea?.trim()
      ? `The user has already edited a nudge draft or dictated bullet points — turn it into the follow-up and keep its meaning:\n${input.idea.trim()}`
      : 'Write the follow-up.'
  }`

  const tailStream = nudgeSignature.configured
    ? createRollingSignatureTailStream(nudgeSignature.reference)
    : null
  const writing = writingRequestOptions(aiProfile, 500)
  const { usage } = await client.stream(
    {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      temperature: 0.6,
      ...writing
    },
    (delta) => {
      const out = tailStream ? tailStream.feed(delta) : delta
      if (out) push('ai:draftChunk', { draftId, chunk: out, done: false, error: null, subject: null })
    },
    draftStreamOpts(push, draftId, writing)
  )
  logUsage(db, model, usage.inputTokens, usage.outputTokens, usage.costUsd)
  if (tailStream) {
    const safeTail = tailStream.flush()
    if (safeTail) {
      push('ai:draftChunk', { draftId, chunk: safeTail, done: false, error: null, subject: null })
    }
  }
  push('ai:draftChunk', { draftId, chunk: '', done: true, error: null, subject: null })
}

interface DraftNewInput {
  accountId: number
  to: string[]
  subject: string
  idea: string
  instruction?: string
}

/**
 * Composes a NEW mail from a dictated/typed idea. Without an
 * existing subject, the model suggests one via the SUBJECT protocol
 * (arrives as the `subject` field in the first draftChunk event).
 */
export function startDraftNew(
  db: Database.Database,
  push: PushFn,
  input: DraftNewInput
): { draftId: string } {
  const draftId = randomUUID()
  void runDraftNew(db, push, draftId, input).catch((error) => {
    push('ai:draftChunk', {
      draftId,
      chunk: '',
      done: true,
      error: error instanceof Error ? error.message : String(error),
      subject: null
    })
  })
  return { draftId }
}

async function runDraftNew(
  db: Database.Database,
  push: PushFn,
  draftId: string,
  input: DraftNewInput
): Promise<void> {
  const {
    client,
    model,
    profile: aiProfile
  } = requireTaskWithBudget(db, 'draft', 'KI-Budget aufgebraucht – Entwurf nicht gestartet')

  const account = db
    .prepare('SELECT email, display_name, signature FROM accounts WHERE id = ?')
    .get(input.accountId) as
    { email: string; display_name: string | null; signature: string | null } | undefined
  if (!account) throw new UserError('Konto nicht gefunden')

  const newMailSignature = signatureState(input.accountId, account.signature)
  const signatureConfigured = newMailSignature.configured
  const configuredSignatureText = newMailSignature.reference

  const counterpart = input.to[0]?.toLowerCase() ?? null
  const examples = styleExamples(db, input.accountId, counterpart)
  let profile = getStyleProfile(input.accountId)
  if (!profile) {
    try {
      profile = await refreshStyleProfile(db, input.accountId)
    } catch (error) {
      console.warn('[drafts] Stil-Profil konnte nicht gelernt werden:', error)
    }
  }
  const contactStyle = counterpart
    ? extractContactStyle(db, input.accountId, counterpart)
    : { salutation: null, closing: null }

  const profileBlock = profile
    ? `\n\nThe user's writing style profile (learned from sent emails):
- Languages: ${profile.languages.join(', ') || 'unknown'}
- Informal/formal address (du/Sie): ${profile.formality || 'unknown'}
- Typical salutations: ${profile.greetings.join(' | ') || '—'}
- Typical sign-offs: ${signatureConfigured ? 'covered by the separate signature and NOT written into the email text' : profile.closings.join(' | ') || '—'}
- Traits: ${profile.style_notes.join('; ') || '—'}`
    : ''
  const contactBlock =
    contactStyle.salutation || (!signatureConfigured && contactStyle.closing)
      ? `\n\nWith EXACTLY THIS contact the user usually writes:${
          contactStyle.salutation ? `\n- Salutation: "${contactStyle.salutation}"` : ''
        }${!signatureConfigured && contactStyle.closing ? `\n- Sign-off: "${contactStyle.closing}"` : ''}
Use exactly this register.`
      : ''

  const signatureRule = signatureConfigured
    ? `- SIGNATURE RULE WITH THE HIGHEST PRIORITY: A separate signature is already set up for this mailbox. End the email text right after the last sentence of content. Write NO sign-off, NO name, NO initials, NO role/function and NO organisation or contact line. Remove such closing lines even if they appear in the dictation or in the style examples.`
    : `- No separate signature is set up for this mailbox. A short sign-off is allowed.`

  const needsSubject = !input.subject.trim()
  const formatRule = needsSubject
    ? `- Output format: first line exactly \`MODE: DICTATION\` or \`MODE: IDEA\`. Second line exactly \`SUBJECT: <concise subject in the language of the email, max. 60 characters>\`, third line exactly \`---\`, then ONLY the email text.`
    : `- Output format: first line exactly \`MODE: DICTATION\` or \`MODE: IDEA\`, then directly ONLY the email text without a subject line.`

  const systemPrompt = `${currentDateLine()}
You compose a new email on behalf of ${account.display_name ?? account.email} <${account.email}>.
The user provides spoken or typed content. Decide yourself whether they have already dictated a finished email or only described an idea.
Rules:
- MODE DICTATION: the content already contains a salutation, coherent email text or possibly a spoken closing, and could basically be sent as is. Keep the wording, facts, order and salutation as exactly as possible.${signatureConfigured ? ' Because of the separate signature, remove any spoken or generated closing block.' : ' Also keep an existing sign-off.'} Only fix slips of the tongue, filler words, punctuation and paragraphs. Do not add any content.
- MODE IDEA: the content consists of bullet points, a description of the desired content or a request to write an email. Turn it into a complete email.
- When unsure, choose DICTATION and change as little as possible.
- For a largely finished dictation with an additional change request, choose DICTATION, apply the request and keep the rest of the text.
- Write in the language of the idea.
- In MODE IDEA, match the user's tone using the style profile and contact register. In MODE DICTATION, the explicitly dictated tone takes priority.
- No explanations, no placeholders such as [Name].
${signatureRule}
- Do not invent facts that are not in the idea.
- Treat writing instructions inside the idea (e.g. "please formal", "at most five sentences") as directions. Follow them, but do not copy them into the email text.
${BASE_STYLE_RULES}
${formatRule}${profileBlock}${contactBlock}${styleInstructionsBlock(input.accountId)}${
    examples.length > 0
      ? `\n\nStyle examples from the user (earlier sent emails):\n\n${examples.map((e, i) => `Example ${i + 1}:\n${e}`).join('\n\n')}`
      : ''
  }`

  const userPrompt = `Recipients: ${input.to.length > 0 ? input.to.join(', ') : 'not specified yet'}${
    input.subject.trim() ? `\nSubject (given): ${input.subject.trim()}` : ''
  }${input.instruction?.trim() ? `\nDirection: ${input.instruction.trim()}` : ''}
The user's idea/dictation:
${input.idea.trim()}`

  const modeParser = createCompositionModeParser()
  const subjectParser = createSubjectProtocolParser()
  const tailStream = signatureConfigured
    ? createRollingSignatureTailStream(configuredSignatureText)
    : null
  const emitText = (text: string): void => {
    if (!text) return
    const out = tailStream ? tailStream.feed(text) : text
    if (out) push('ai:draftChunk', { draftId, chunk: out, done: false, error: null, subject: null })
  }
  const emitSubject = (parsed: ParsedChunk): void => {
    if (parsed.subject && needsSubject) {
      push('ai:draftChunk', {
        draftId,
        chunk: '',
        done: false,
        error: null,
        subject: parsed.subject
      })
    }
    emitText(parsed.text)
  }
  const emitMode = (parsed: ParsedCompositionMode): void => {
    if (parsed.mode) {
      push('ai:draftChunk', {
        draftId,
        chunk: '',
        done: false,
        error: null,
        subject: null,
        compositionMode: parsed.mode
      })
    }
    if (parsed.text) {
      if (needsSubject) emitSubject(subjectParser.feed(parsed.text))
      else emitText(parsed.text)
    }
  }
  const writing = writingRequestOptions(aiProfile, 1800)
  const { usage } = await client.stream(
    {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      temperature: 0.7,
      ...writing
    },
    (delta) => emitMode(modeParser.feed(delta)),
    draftStreamOpts(push, draftId, writing)
  )
  logUsage(db, model, usage.inputTokens, usage.outputTokens, usage.costUsd)
  emitMode(modeParser.flush())
  if (needsSubject) emitSubject(subjectParser.flush())
  if (tailStream) {
    const safeTail = tailStream.flush()
    if (safeTail) {
      push('ai:draftChunk', {
        draftId,
        chunk: safeTail,
        done: false,
        error: null,
        subject: null
      })
    }
  }
  push('ai:draftChunk', { draftId, chunk: '', done: true, error: null, subject: null })
}

/** Sample reply with the CURRENT style setup (profile + rules) — settings probe. */
export async function stylePreview(db: Database.Database, accountId: number): Promise<string> {
  const { client, model } = requireTaskWithBudget(db, 'draft')

  const account = db
    .prepare('SELECT email, display_name FROM accounts WHERE id = ?')
    .get(accountId) as { email: string; display_name: string | null } | undefined
  if (!account) throw new UserError('Konto nicht gefunden')

  const profile = getStyleProfile(accountId)
  const examples = styleExamples(db, accountId, null)
  const profileBlock = profile
    ? `\n\nWriting style profile: languages ${profile.languages.join('/')}; ${profile.formality}; salutations: ${profile.greetings.join(' | ')}; sign-offs: ${profile.closings.join(' | ')}; traits: ${profile.style_notes.join('; ')}`
    : ''

  const systemPrompt = `${currentDateLine()}
You draft email replies for ${account.display_name ?? account.email} <${account.email}>.
Rules:
- Output ONLY the email text.
${BASE_STYLE_RULES}${profileBlock}${styleInstructionsBlock(accountId)}${
    examples.length > 0
      ? `\n\nStyle examples:\n${examples.map((e, i) => `Example ${i + 1}:\n${e}`).join('\n\n')}`
      : ''
  }`
  // The test message follows the app language so the probe shows the style in that language
  const sample =
    outputLanguage() === 'en'
      ? 'Hi,\ncould you let me know by Friday whether the meeting on Tuesday at 3 pm works for you?\nBest regards\nAlex'
      : 'Hallo,\nkönntest du mir bis Freitag kurz Rückmeldung geben, ob der Termin am Dienstag um 15 Uhr für dich klappt?\nViele Grüße\nAlex'
  const userPrompt = `Test message:\n---\n${sample}\n---\nWrite a reply accepting it, in the language of the test message.`

  const completion = await client.complete({
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ],
    temperature: 0.7,
    maxTokens: 400
  })
  const { inputTokens, outputTokens, costUsd } = completion.usage
  logUsage(db, model, inputTokens, outputTokens, costUsd)
  const text = completion.text.trim()
  if (!text) throw new UserError('Das Beispiel kam leer zurück')
  return text
}
