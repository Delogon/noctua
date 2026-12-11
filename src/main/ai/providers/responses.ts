import { createOpenAiClient } from './openai-factory'
import { fetchOpenAiModels } from './models-list'
import {
  addUsage,
  defaultReasoningEffort,
  estimateStreamUsage,
  mayRejectReasoningEffort,
  needsRetryWithoutThinking,
  transcribeViaWhisper,
  type AdapterOptions
} from './openai-common'
import type { LlmClient, LlmMessage, LlmRequest, LlmResult, LlmUsage } from './types'

interface ResponsesUsage {
  input_tokens?: number
  output_tokens?: number
}

interface ResponsesOutputItem {
  type?: string
  text?: string
  summary?: Array<{ text?: string }>
  content?: Array<{ type?: string; text?: string }>
}

/** Responses usage → unified shape; never any costs here (no OpenRouter path). */
export function mapResponsesUsage(usage: ResponsesUsage | null | undefined): LlmUsage {
  return {
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
    costUsd: 0
  }
}

function responsesFinishReason(
  status?: string | null,
  incompleteReason?: string | null
): string | null {
  if (status === 'incomplete') {
    return incompleteReason === 'max_output_tokens' ? 'length' : 'incomplete'
  }
  if (status === 'completed') return 'stop'
  return null
}

function responsesReasoningChars(output?: ResponsesOutputItem[]): number {
  let chars = 0
  for (const item of output ?? []) {
    if (item.type !== 'reasoning') continue
    if (typeof item.text === 'string') chars += item.text.length
    for (const part of item.summary ?? []) {
      if (typeof part.text === 'string') chars += part.text.length
    }
    for (const part of item.content ?? []) {
      if (typeof part.text === 'string') chars += part.text.length
    }
  }
  return chars
}

function plainText(content: LlmMessage['content']): string {
  if (typeof content === 'string') return content
  return content.map((p) => (p.type === 'text' ? p.text : '')).join('')
}

/**
 * System messages go into `instructions`, the rest as input items.
 * If only a single user message remains, it is passed as a plain string.
 */
export function toResponsesInput(messages: LlmMessage[]): {
  instructions: string | undefined
  input: string | Array<{ role: 'user' | 'assistant'; content: string }>
} {
  const system = messages
    .filter((m) => m.role === 'system')
    .map((m) => plainText(m.content))
    .filter(Boolean)
  const rest = messages.filter((m) => m.role !== 'system')
  const input =
    rest.length === 1 && rest[0].role === 'user'
      ? plainText(rest[0].content)
      : rest.map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: plainText(m.content)
        }))
  return { instructions: system.length > 0 ? system.join('\n\n') : undefined, input }
}

/** Adapter for OpenAI Responses (`responses.create`). */
export function createResponsesClient({ profile, apiKey }: AdapterOptions): LlmClient {
  const client = createOpenAiClient({ baseUrl: profile.baseUrl, apiKey })

  function effortFor(req: LlmRequest): string | undefined {
    if (req.reasoningEffort === null) return undefined
    return req.reasoningEffort ?? defaultReasoningEffort(profile)
  }

  function body(req: LlmRequest, effort: string | undefined): Record<string, unknown> {
    const { instructions, input } = toResponsesInput(req.messages)
    return {
      model: req.model,
      ...(instructions ? { instructions } : {}),
      input,
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.maxTokens !== undefined ? { max_output_tokens: req.maxTokens } : {}),
      ...(req.json ? { text: { format: { type: 'json_object' } } } : {}),
      ...(effort ? { reasoning: { effort } } : {}),
      // No server-side storage of mail contents
      store: false
    }
  }

  /** One call; drops `reasoning` once if the server rejects it with HTTP 400. */
  async function create(params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    try {
      return await client.responses.create(params as never, { signal })
    } catch (error) {
      if (!('reasoning' in params) || !mayRejectReasoningEffort(error)) throw error
      const without = { ...params }
      delete without.reasoning
      return client.responses.create(without as never, { signal })
    }
  }

  return {
    async complete(req, opts) {
      const send = async (effort: string | undefined): Promise<LlmResult> => {
        const response = (await create(body(req, effort), opts?.signal)) as {
          status?: string | null
          incomplete_details?: { reason?: string | null } | null
          output_text?: string
          output?: ResponsesOutputItem[]
          usage?: ResponsesUsage
        }
        // `output_text` is an SDK convenience field; otherwise assemble from the items
        const text =
          response.output_text ??
          (response.output ?? [])
            .filter((item) => item.type === 'message')
            .flatMap((item) => item.content ?? [])
            .filter((part) => part.type === 'output_text')
            .map((part) => part.text ?? '')
            .join('')
        return {
          text,
          usage: mapResponsesUsage(response.usage),
          finishReason: responsesFinishReason(response.status, response.incomplete_details?.reason),
          reasoningChars: responsesReasoningChars(response.output)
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
        const events = (await create(
          { ...body(req, effort), stream: true },
          opts?.signal
        )) as AsyncIterable<{
          type: string
          delta?: string
          message?: string
          response?: {
            status?: string | null
            incomplete_details?: { reason?: string | null } | null
            usage?: ResponsesUsage
            error?: { message?: string } | null
          }
        }>
        let text = ''
        let reasoningChars = 0
        let finishReason: string | null = null
        let usage: LlmUsage | null = null
        for await (const event of events) {
          if (event.type === 'response.output_text.delta' && event.delta) {
            text += event.delta
            onDelta(event.delta)
          } else if (
            (event.type === 'response.reasoning_summary_text.delta' ||
              event.type === 'response.reasoning_text.delta') &&
            event.delta
          ) {
            reasoningChars += event.delta.length
            opts?.onReasoning?.(reasoningChars)
          } else if (event.type === 'response.completed' || event.type === 'response.incomplete') {
            if (event.response?.usage) usage = mapResponsesUsage(event.response.usage)
            finishReason = responsesFinishReason(
              event.response?.status ??
                (event.type === 'response.incomplete' ? 'incomplete' : 'completed'),
              event.response?.incomplete_details?.reason
            )
          } else if (event.type === 'response.failed') {
            throw new Error(event.response?.error?.message ?? 'Responses-Anfrage fehlgeschlagen')
          } else if (event.type === 'error') {
            throw new Error(event.message ?? 'Responses-Stream-Fehler')
          }
        }
        return {
          text,
          usage: usage ?? estimateStreamUsage(text.length, false),
          finishReason,
          reasoningChars
        }
      }

      const effort = effortFor(req)
      const result = await run(effort)
      if (needsRetryWithoutThinking(profile, result.text, result.reasoningChars ?? 0, effort)) {
        const retried = await run('none')
        return { ...retried, usage: addUsage(result.usage, retried.usage) }
      }
      return result
    },

    listModels: () => fetchOpenAiModels(profile.baseUrl, apiKey),

    transcribe: (audioBase64, format, model) =>
      transcribeViaWhisper(client, audioBase64, format, model)
  }
}
