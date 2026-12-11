import type Database from 'better-sqlite3-multiple-ciphers'
import { logUsage } from './budget'
import { answerIssue } from './json-extract'
import type { LlmClient, LlmUsage } from './providers/types'

export type CompleteJsonOutcome<T> =
  | {
      ok: true
      value: T
      lastUsage: LlmUsage
      totalUsage: LlmUsage
      attempts: number
    }
  | {
      ok: false
      lastError: string
      totalUsage: LlmUsage
      attempts: number
    }

/**
 * Runs up to 2 attempts to obtain a validated JSON answer from `client.complete`,
 * logging usage for each call and appending a repair hint on the second attempt
 * if the first answer is missing, truncated, or fails schema/parse validation.
 */
export async function completeJsonWithRepair<T>(params: {
  db: Database.Database
  client: LlmClient
  model: string
  systemPrompt: string
  userPrompt: string
  parse: (raw: string) => T
  temperature?: number
  maxTokens?: number
}): Promise<CompleteJsonOutcome<T>> {
  let lastError = ''
  const totalUsage: LlmUsage = { inputTokens: 0, outputTokens: 0, costUsd: 0 }

  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await params.client.complete({
      model: params.model,
      messages: [
        { role: 'system', content: params.systemPrompt },
        {
          role: 'user',
          content:
            attempt === 0
              ? params.userPrompt
              : `${params.userPrompt}\n\nYour last answer was invalid (${lastError}). Reply exactly according to the schema.`
        }
      ],
      json: true,
      temperature: params.temperature ?? 0.1,
      maxTokens: params.maxTokens ?? 1200
    })

    const { inputTokens, outputTokens, costUsd } = result.usage
    totalUsage.inputTokens += inputTokens
    totalUsage.outputTokens += outputTokens
    totalUsage.costUsd += costUsd
    logUsage(params.db, params.model, inputTokens, outputTokens, costUsd)

    const issue = answerIssue(result.text, result)
    if (issue) {
      lastError = issue
      continue
    }

    try {
      const value = params.parse(result.text)
      return {
        ok: true,
        value,
        lastUsage: result.usage,
        totalUsage,
        attempts: attempt + 1
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message.slice(0, 300) : 'parse error'
    }
  }

  return {
    ok: false,
    lastError,
    totalUsage,
    attempts: 2
  }
}
