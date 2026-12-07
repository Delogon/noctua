import { isLocalOnly } from '../privacy'
import { extractJsonValue } from './json-extract'
import { getClient, getProfile } from './providers/registry'

// Function test for freely chosen / local models (M86): sends a sample mail
// through a triage-shaped prompt and checks whether structured JSON comes back.
// Deliberately the same task shape as the real scanner — if a model passes the
// test, it can also sort the inbox. That is only true if the request really is
// the same, so JSON mode, temperature and token budget match triage.ts, and a
// failed attempt is retried once with the same repair hint.

const TEST_SYSTEM =
  'You sort emails. Reply ONLY with a JSON object of the form ' +
  '{"category":"work|personal|newsletter|other","priority":1-5} — no other text.'

const TEST_MAIL =
  'From: anna@example.org\nSubject: Quote by Friday\n\n' +
  'Hi, could you send me the revised quote by Friday? Thanks!'

/** Same repair wording as the scanner's second attempt. */
const REPAIR_HINT =
  '\n\nYour last answer was not valid. Reply now with ONLY the JSON object — no prose, no code fences.'

/** Same shape and budget as the real scanner (triage.ts). */
const TEST_TEMPERATURE = 0.1
const TEST_MAX_TOKENS = 1200

/** Longest verbatim answer excerpt kept for the settings UI. */
const MAX_EXCERPT = 600

export type ModelTestReason =
  | 'ok'
  /** Answer was cut off by the token limit. */
  | 'truncated'
  /** Nothing in `content`, but the model spent its budget thinking. */
  | 'thinking-only'
  /** Empty answer without any reasoning. */
  | 'empty'
  /** Prose answer without a JSON object. */
  | 'no-json'
  /** Something JSON-shaped that does not parse. */
  | 'invalid-json'
  /** Parses, but `category`/`priority` are missing or out of range. */
  | 'invalid-fields'
  | 'request-failed'

export interface ModelTestResult {
  ok: boolean
  latencyMs: number
  costUsd: number | null
  /** Failure reason or excerpt of the unusable answer — null on success. */
  detail: string | null
  /** Machine-readable classification of `detail`, for the UI and for tests. */
  reason: ModelTestReason
  /** Verbatim model answer (trimmed, at most MAX_EXCERPT chars) — for debugging. */
  excerpt: string
  /** `finish_reason` of the last attempt (null if the server sent none). */
  finishReason: string | null
  /** Reasoning characters of the last attempt that are not part of the answer. */
  reasoningChars: number
  attempts: number
  /** What to do about it — null on success. */
  hint: string | null
}

export interface TestReplyMeta {
  finishReason?: string | null
  reasoningChars?: number
}

const HINT_THINKING =
  'Das Modell denkt, statt zu antworten. Noctua schaltet bei lokalen Anbietern ' +
  '„reasoning_effort: none“; ignoriert der Server das, im Server den Denk-Modus ' +
  'abschalten oder ein Instruct-Modell ohne Denk-Modus wählen.'
const HINT_TRUNCATED =
  'Die Antwort war abgeschnitten (Token-Limit). Ein Modell mit kürzerer Denk-' +
  'Ausgabe oder ohne Denk-Modus wählen.'
const HINT_NO_JSON =
  'Das Modell antwortet in Prosa statt mit JSON. Für die Vorsortierung braucht ' +
  'Noctua reines JSON – JSON-Modus des Servers prüfen oder ein Modell mit ' +
  'zuverlässiger JSON-Ausgabe wählen.'
const HINT_FIELDS =
  'JSON kam an, passt aber nicht zum Schema: „category“ muss eine der Kategorien ' +
  'sein, „priority“ eine Zahl von 1 bis 5.'
/**
 * The scanner always asks for JSON mode (`response_format`). A model that
 * rejects it fails here *and* in the scanner — say that, instead of leaving the
 * raw provider error as the only clue.
 */
const HINT_JSON_UNSUPPORTED =
  'Dieses Modell akzeptiert keinen JSON-Modus (response_format) – die ' +
  'Vorsortierung braucht ihn aber. Ein Modell mit JSON-Modus wählen.'

/** First JSON object of the answer, tolerant of code fences and surrounding text. */
function firstJson(raw: string): string | null {
  return extractJsonValue(raw).json
}

function excerptOf(raw: string): string {
  const trimmed = raw.trim()
  return trimmed.length > MAX_EXCERPT ? `${trimmed.slice(0, MAX_EXCERPT)}…` : trimmed
}

/**
 * Pure verdict on the model answer — testable separately.
 * `meta` carries the server's `finish_reason` and reasoning size, which is what
 * separates "the model does not speak JSON" from "the model never got to answer".
 */
export function evaluateTestReply(
  raw: string,
  meta: TestReplyMeta = {}
): { ok: boolean; detail: string | null; reason: ModelTestReason; hint: string | null } {
  const text = (raw ?? '').trim()
  const reasoningChars = meta.reasoningChars ?? 0
  const truncated = meta.finishReason === 'length'
  const thinking = reasoningChars > 0 ? `, davon ${reasoningChars} Zeichen Denken` : ''

  // Nothing to parse: say *why* instead of pretending the model answered prose.
  if (text.length === 0) {
    if (reasoningChars > 0) {
      return {
        ok: false,
        detail: `Modell hat nur gedacht (${reasoningChars} Zeichen) und keine Antwort geliefert`,
        reason: 'thinking-only',
        hint: HINT_THINKING
      }
    }
    if (truncated) {
      return {
        ok: false,
        detail: 'Antwort war leer und wurde vom Token-Limit abgeschnitten',
        reason: 'truncated',
        hint: HINT_TRUNCATED
      }
    }
    return {
      ok: false,
      detail: 'Antwort war leer',
      reason: 'empty',
      hint: HINT_NO_JSON
    }
  }

  const json = firstJson(text)
  if (!json) {
    if (truncated) {
      return {
        ok: false,
        detail: `Antwort abgeschnitten, kein vollständiges JSON (Token-Limit${thinking})`,
        reason: 'truncated',
        hint: HINT_TRUNCATED
      }
    }
    return {
      ok: false,
      detail: `Antwort war kein JSON: „${text.slice(0, 160)}“`,
      reason: 'no-json',
      hint: HINT_NO_JSON
    }
  }

  let parsed: { category?: unknown; priority?: unknown }
  try {
    // Trailing commas before a closing brace are a common small-model slip.
    parsed = JSON.parse(json.replace(/,(\s*[}\]])/g, '$1')) as typeof parsed
  } catch {
    return {
      ok: false,
      detail: `JSON nicht parsebar: „${json.slice(0, 160)}“`,
      reason: 'invalid-json',
      hint: HINT_FIELDS
    }
  }

  const priority = Number(parsed.priority)
  if (typeof parsed.category !== 'string' || !parsed.category.trim()) {
    return {
      ok: false,
      detail: `JSON ohne brauchbares category-Feld: „${json.slice(0, 160)}“`,
      reason: 'invalid-fields',
      hint: HINT_FIELDS
    }
  }
  if (!Number.isFinite(priority) || priority < 1 || priority > 5) {
    return {
      ok: false,
      detail: `JSON ohne priority zwischen 1 und 5: „${json.slice(0, 160)}“`,
      reason: 'invalid-fields',
      hint: HINT_FIELDS
    }
  }
  return { ok: true, detail: null, reason: 'ok', hint: null }
}

export async function runModelTest(profileId: string, model: string): Promise<ModelTestResult> {
  const failed = (detail: string, hint: string | null = null): ModelTestResult => ({
    ok: false,
    latencyMs: 0,
    costUsd: null,
    detail,
    reason: 'request-failed',
    excerpt: '',
    finishReason: null,
    reasoningChars: 0,
    attempts: 0,
    hint
  })
  const profile = getProfile(profileId)
  if (!profile) return failed('Anbieter nicht gefunden')
  if (isLocalOnly() && !profile.isLocal) {
    return failed('„Nur lokal“ ist aktiv – externe Anbieter werden nicht angefragt')
  }
  if (profile.preset === 'openrouter' && !profile.hasKey) {
    return failed('Kein OpenRouter-Schlüssel hinterlegt')
  }
  const started = Date.now()
  let costUsd: number | null = profile.preset === 'openrouter' ? 0 : null
  let last: ModelTestResult | null = null

  for (let attempt = 0; attempt < 2; attempt++) {
    let raw: string
    let finishReason: string | null = null
    let reasoningChars = 0
    try {
      const result = await getClient(profile).complete({
        model,
        messages: [
          { role: 'system', content: TEST_SYSTEM },
          { role: 'user', content: attempt === 0 ? TEST_MAIL : `${TEST_MAIL}${REPAIR_HINT}` }
        ],
        json: true,
        temperature: TEST_TEMPERATURE,
        maxTokens: TEST_MAX_TOKENS
      })
      raw = result.text
      finishReason = result.finishReason ?? null
      reasoningChars = result.reasoningChars ?? 0
      if (costUsd !== null) costUsd += result.usage.costUsd
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return {
        ...failed(
          message,
          /response_format|json_object|json mode/i.test(message) ? HINT_JSON_UNSUPPORTED : null
        ),
        latencyMs: Date.now() - started,
        costUsd,
        attempts: attempt + 1
      }
    }

    const verdict = evaluateTestReply(raw, { finishReason, reasoningChars })
    last = {
      ok: verdict.ok,
      latencyMs: Date.now() - started,
      costUsd,
      detail: verdict.detail,
      reason: verdict.reason,
      excerpt: excerptOf(raw),
      finishReason,
      reasoningChars,
      attempts: attempt + 1,
      hint: verdict.hint
    }
    if (verdict.ok) return last
  }
  // Both attempts failed: report the second one (with its answer excerpt).
  return last ?? failed('Keine Antwort erhalten')
}

export interface ConnectionTestResult {
  ok: boolean
  latencyMs: number
  modelCount: number
  detail: string | null
}

/**
 * Connection test: fetch the profile's model list. Deliberately allowed for
 * external profiles even under Local only — it is an explicit user action without
 * mail contents, not an automatic request.
 */
export async function testProfileConnection(profileId: string): Promise<ConnectionTestResult> {
  const profile = getProfile(profileId)
  if (!profile) return { ok: false, latencyMs: 0, modelCount: 0, detail: 'Anbieter nicht gefunden' }
  const started = Date.now()
  try {
    const models = await getClient(profile).listModels()
    return { ok: true, latencyMs: Date.now() - started, modelCount: models.length, detail: null }
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      modelCount: 0,
      detail: err instanceof Error ? err.message : String(err)
    }
  }
}
