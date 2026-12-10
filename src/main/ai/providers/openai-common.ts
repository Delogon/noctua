import { toFile } from 'openai'
import { extractUsage } from '../openrouter'
import type { createOpenAiClient } from './openai-factory'
import type { AiProfile, LlmResult, LlmUsage } from './types'

export interface AdapterOptions {
  profile: AiProfile
  apiKey: string | null
}

/**
 * Default reasoning effort for OpenAI-compatible adapters: disables thinking
 * for local profiles where Noctua performs single-question classification or
 * short extraction. Callers can override per request via `reasoningEffort`.
 */
export function defaultReasoningEffort(profile: AiProfile): 'none' | undefined {
  return profile.preset !== 'openrouter' && profile.isLocal ? 'none' : undefined
}

/**
 * Servers that don't understand reasoning effort parameters respond with HTTP 400.
 * One retry without the field keeps them working; 400 means no tokens generated.
 */
export function mayRejectReasoningEffort(error: unknown): boolean {
  const e = error as { status?: unknown } | null
  return e?.status === 400
}

/** Reasoning text of an OpenAI-compatible message (`reasoning` or `reasoning_content`). */
export function reasoningOf(message: { reasoning?: unknown; reasoning_content?: unknown }): string {
  for (const value of [message.reasoning, message.reasoning_content]) {
    if (typeof value === 'string' && value.length > 0) return value
  }
  return ''
}

/** Fallback estimate if a stream returns no usage (~4 chars/token). */
export function estimateStreamUsage(chars: number, priced: boolean): LlmUsage {
  const outputTokens = Math.ceil(chars / 4)
  return { inputTokens: 0, outputTokens, costUsd: priced ? (outputTokens * 25) / 1_000_000 : 0 }
}

/** Whisper-compatible: POST /audio/transcriptions (whisper.cpp, faster-whisper, LocalAI …). */
export async function transcribeViaWhisper(
  client: ReturnType<typeof createOpenAiClient>,
  audioBase64: string,
  format: 'wav' | 'mp3',
  model: string
): Promise<LlmResult> {
  const file = await toFile(Buffer.from(audioBase64, 'base64'), `audio.${format}`, {
    type: format === 'wav' ? 'audio/wav' : 'audio/mpeg'
  })
  const res = await client.audio.transcriptions.create({ file, model })
  return { text: (res.text ?? '').trim(), usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 } }
}

export function addUsage(a: LlmUsage | null, b: LlmUsage): LlmUsage {
  return a === null
    ? b
    : {
        inputTokens: a.inputTokens + b.inputTokens,
        outputTokens: a.outputTokens + b.outputTokens,
        costUsd: a.costUsd + b.costUsd
      }
}

/**
 * Returns true when a local model spent its budget thinking with zero output text,
 * so retrying once with reasoning `'none'` yields an answer instead of an empty string.
 */
export function needsRetryWithoutThinking(
  profile: AiProfile,
  text: string,
  reasoningChars: number,
  effort: string | undefined
): boolean {
  if (effort === 'none' || reasoningChars === 0 || text.length > 0) return false
  return profile.preset !== 'openrouter' && profile.isLocal
}

export { extractUsage }
