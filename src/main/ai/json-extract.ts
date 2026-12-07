/**
 * Robust extraction of a JSON value from a model answer.
 *
 * Small models (especially local ones) wrap their JSON in prose, code fences or
 * a lead-in sentence, and the `/\\{[\\s\\S]*?\\}/` regex used at several call
 * sites was wrong in both directions: non-greedy stops at the first `}` (so a
 * nested object like `{"a":{"b":1}}` came back truncated) and greedy swallows
 * everything up to the last `}` in the text.
 *
 * This scans for the first *balanced* `{…}` / `[…]` instead, ignoring braces
 * inside strings and escapes, and tolerates the two most common small-model
 * syntax slips (trailing commas) on a second attempt.
 */

/** Why an answer could not be used. */
export type JsonExtractErrorKind =
  /** No `{`/`[` at all, or the value never closes (e.g. truncated). */
  | 'no-json'
  /** A balanced value was found but is not valid JSON even after repair. */
  | 'invalid'

export class JsonExtractError extends Error {
  readonly kind: JsonExtractErrorKind
  constructor(kind: JsonExtractErrorKind, message: string) {
    super(message)
    this.name = 'JsonExtractError'
    this.kind = kind
  }
}

export interface ExtractedJson {
  /** First balanced JSON object/array in the text, or null. */
  json: string | null
  /** Index in `raw` right after the extracted value (0 when nothing found). */
  end: number
}

/**
 * First balanced `{…}` or `[…]`, whichever starts first in the text.
 * Braces inside JSON strings do not count, so nested objects stay intact.
 */
export function extractJsonValue(raw: string): ExtractedJson {
  const text = raw ?? ''
  const firstObj = text.indexOf('{')
  const firstArr = text.indexOf('[')
  let start: number
  if (firstObj === -1) start = firstArr
  else if (firstArr === -1) start = firstObj
  else start = Math.min(firstObj, firstArr)
  if (start === -1) return { json: null, end: 0 }

  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{' || ch === '[') depth++
    else if (ch === '}' || ch === ']') {
      depth--
      if (depth === 0) return { json: text.slice(start, i + 1), end: i + 1 }
      if (depth < 0) return { json: null, end: 0 }
    }
  }
  // Unbalanced: the answer was cut off (token limit) or the model lost track.
  return { json: null, end: 0 }
}

/** Remove trailing commas before `}` / `]` — the usual slip of small models. */
function repairJson(json: string): string {
  return json.replace(/,(\s*[}\]])/g, '$1')
}

/** What the server said about the answer, when known. */
export interface AnswerMeta {
  finishReason?: string | null
  /** Reasoning characters the model produced that are not part of the answer. */
  reasoningChars?: number
}

/**
 * Plain-language reason why an answer cannot be used, or null when it contains a
 * complete JSON value. Call sites use it for their retry/error text so a
 * thinking model that never answered is not reported as "answered non-JSON".
 */
export function answerIssue(raw: string, meta: AnswerMeta = {}): string | null {
  const text = (raw ?? '').trim()
  const reasoningChars = meta.reasoningChars ?? 0
  const truncated = meta.finishReason === 'length'
  if (text.length === 0) {
    if (reasoningChars > 0)
      return `Modell hat nur gedacht (${reasoningChars} Zeichen), keine Antwort`
    return truncated ? 'Antwort war leer und abgeschnitten (Token-Limit)' : 'Antwort war leer'
  }
  if (extractJsonValue(text).json !== null) return null
  const excerpt = text.slice(0, 120)
  if (truncated) {
    const thinking = reasoningChars > 0 ? `, davon ${reasoningChars} Zeichen Denken` : ''
    return `Antwort abgeschnitten, kein vollständiges JSON (Token-Limit${thinking}): „${excerpt}“`
  }
  return `kein JSON: „${excerpt}“`
}

/**
 * Parses the first JSON value of a model answer. Throws `JsonExtractError` with
 * `kind: 'no-json'` when nothing balanced was found (empty answer, prose, or a
 * truncated one) and `kind: 'invalid'` when it is balanced but unparseable.
 */
export function parseJsonLoose<T = unknown>(raw: string): T {
  const { json } = extractJsonValue(raw)
  if (json === null) {
    const trimmed = (raw ?? '').trim()
    throw new JsonExtractError(
      'no-json',
      trimmed
        ? `kein vollständiges JSON in der Antwort (${trimmed.length} Zeichen)`
        : 'leere Antwort'
    )
  }
  try {
    return JSON.parse(json) as T
  } catch {
    try {
      return JSON.parse(repairJson(json)) as T
    } catch {
      throw new JsonExtractError('invalid', `JSON nicht lesbar: ${json.slice(0, 160)}`)
    }
  }
}
