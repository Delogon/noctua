import { providerBody } from '../openrouter'
import { listOpenRouterCatalog } from '../models'
import { createOpenAiClient } from './openai-factory'
import { fetchOpenAiModels } from './models-list'
import {
  addUsage,
  defaultReasoningEffort,
  estimateStreamUsage,
  extractUsage,
  mayRejectReasoningEffort,
  needsRetryWithoutThinking,
  reasoningOf,
  transcribeViaWhisper,
  type AdapterOptions
} from './openai-common'
import {
  OPENROUTER_BASE_URL,
  type LlmClient,
  type LlmRequest,
  type LlmResult,
  type LlmUsage
} from './types'

export {
  defaultReasoningEffort,
  mayRejectReasoningEffort,
  reasoningOf,
  estimateStreamUsage,
  transcribeViaWhisper,
  type AdapterOptions
}

/** OpenRouter extra headers (attribution) — only for the OpenRouter preset. */
export const OPENROUTER_HEADERS = {
  'HTTP-Referer': 'https://github.com/Schereo/noctua',
  'X-Title': 'Noctua'
}

/** Costs only for OpenRouter (including price fallback); otherwise always 0. */
export function mapUsage(usage: unknown, priced: boolean): LlmUsage {
  const u = extractUsage(usage)
  return priced ? u : { inputTokens: u.inputTokens, outputTokens: u.outputTokens, costUsd: 0 }
}

const TRANSCRIBE_PROMPT =
  'Transkribiere diese Sprachaufnahme wortgetreu in ihrer Originalsprache. Gib AUSSCHLIESSLICH das Transkript aus — keine Anführungszeichen, keine Kommentare, keine Übersetzung. Ist keine oder nur unverständliche Sprache zu hören, gib exakt [LEER] aus.'

/** Adapter for OpenAI Chat Completions (`chat.completions.create`). */
export function createChatCompletionsClient({ profile, apiKey }: AdapterOptions): LlmClient {
  const openrouter = profile.preset === 'openrouter'
  const client = createOpenAiClient({
    baseUrl: profile.baseUrl || OPENROUTER_BASE_URL,
    apiKey,
    headers: openrouter ? OPENROUTER_HEADERS : undefined
  })

  function effortFor(req: LlmRequest): string | undefined {
    // `null` = explicit "use the server/model default" (thinking allowed)
    if (req.reasoningEffort === null) return undefined
    return req.reasoningEffort ?? defaultReasoningEffort(profile)
  }

  function body(req: LlmRequest, effort: string | undefined): Record<string, unknown> {
    return {
      // ZDR routing (`provider`) is an OpenRouter extension
      ...(openrouter ? providerBody() : {}),
      model: req.model,
      messages: req.messages,
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.maxTokens !== undefined ? { max_tokens: req.maxTokens } : {}),
      ...(req.json ? { response_format: { type: 'json_object' } } : {}),
      ...(effort ? { reasoning_effort: effort } : {})
    }
  }

  /** One completion; drops `reasoning_effort` once if the server rejects it. */
  async function create(params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    try {
      return await client.chat.completions.create(params as never, { signal })
    } catch (error) {
      if (!('reasoning_effort' in params) || !mayRejectReasoningEffort(error)) throw error
      const without = { ...params }
      delete without.reasoning_effort
      return client.chat.completions.create(without as never, { signal })
    }
  }

  return {
    async complete(req, opts) {
      const send = async (effort: string | undefined): Promise<LlmResult> => {
        const response = await create(
          {
            ...body(req, effort),
            // OpenRouter: include costs in the response
            ...(openrouter ? { usage: { include: true } } : {})
          },
          opts?.signal
        )
        const r = response as {
          choices?: Array<{
            finish_reason?: string | null
            message?: { content?: string | null; reasoning?: unknown; reasoning_content?: unknown }
          }>
          usage?: unknown
        }
        const choice = r.choices?.[0]
        return {
          text: typeof choice?.message?.content === 'string' ? choice.message.content : '',
          usage: mapUsage(r.usage, openrouter),
          finishReason: choice?.finish_reason ?? null,
          reasoningChars: reasoningOf(choice?.message ?? {}).length
        }
      }

      const effort = effortFor(req)
      let result = await send(effort)
      if (needsRetryWithoutThinking(profile, result.text, result.reasoningChars ?? 0, effort)) {
        const retried = await send('none')
        result = { ...retried, usage: addUsage(result.usage, retried.usage) }
      }
      return result
    },

    async stream(req, onDelta, opts) {
      const run = async (effort: string | undefined): Promise<LlmResult> => {
        const stream = (await create(
          { ...body(req, effort), stream: true, stream_options: { include_usage: true } },
          opts?.signal
        )) as unknown as AsyncIterable<{
          choices?: Array<{
            finish_reason?: string | null
            delta?: { content?: string | null; reasoning?: unknown; reasoning_content?: unknown }
          }>
          usage?: unknown
        }>
        let text = ''
        let reasoningChars = 0
        let finishReason: string | null = null
        let usage: LlmUsage | null = null
        for await (const part of stream) {
          const choice = part.choices?.[0]
          const delta = choice?.delta?.content ?? ''
          if (delta) {
            text += delta
            onDelta(delta)
          }
          const reasoning = reasoningOf(choice?.delta ?? {})
          if (reasoning) {
            reasoningChars += reasoning.length
            opts?.onReasoning?.(reasoningChars)
          }
          if (choice?.finish_reason) finishReason = choice.finish_reason
          if (part.usage) usage = mapUsage(part.usage, openrouter)
        }
        return {
          text,
          usage: usage ?? estimateStreamUsage(text.length, openrouter),
          finishReason,
          reasoningChars
        }
      }

      const effort = effortFor(req)
      const result = await run(effort)
      // Safe to re-run: without text no delta reached the caller.
      if (needsRetryWithoutThinking(profile, result.text, result.reasoningChars ?? 0, effort)) {
        const retried = await run('none')
        return { ...retried, usage: addUsage(result.usage, retried.usage) }
      }
      return result
    },

    async listModels() {
      return openrouter ? listOpenRouterCatalog() : fetchOpenAiModels(profile.baseUrl, apiKey)
    },

    async transcribe(audioBase64, format, model) {
      if (!openrouter) return transcribeViaWhisper(client, audioBase64, format, model)
      // OpenRouter has no /audio/transcriptions — audio-input chat as before
      const completion = await client.chat.completions.create({
        ...providerBody(),
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: TRANSCRIBE_PROMPT },
              { type: 'input_audio', input_audio: { data: audioBase64, format } }
            ] as never
          }
        ],
        temperature: 0,
        max_tokens: 2000
      })
      return {
        text: completion.choices[0]?.message?.content?.trim() ?? '',
        usage: mapUsage(completion.usage, true)
      }
    }
  }
}
