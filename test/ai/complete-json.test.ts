import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import { completeJsonWithRepair } from '@main/ai/complete-json'
import type { LlmClient } from '@main/ai/providers/types'
import { closeTestDb, createTestDb } from '../helpers/db'

let db: Database.Database

beforeEach(() => {
  db = createTestDb()
})

afterEach(() => {
  closeTestDb(db)
})

function mockClient(complete: LlmClient['complete']): LlmClient {
  return {
    complete,
    stream: vi.fn(),
    listModels: vi.fn()
  }
}

describe('completeJsonWithRepair', () => {
  it('returns parsed value on first-attempt success and logs single usage', async () => {
    const complete = vi.fn().mockResolvedValueOnce({
      text: '{"ok":true}',
      usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.001 }
    })
    const res = await completeJsonWithRepair({
      db,
      client: mockClient(complete),
      model: 'test/model',
      systemPrompt: 'sys',
      userPrompt: 'usr',
      parse: (raw) => JSON.parse(raw) as { ok: boolean }
    })

    expect(res).toEqual({
      ok: true,
      value: { ok: true },
      lastUsage: { inputTokens: 10, outputTokens: 5, costUsd: 0.001 },
      totalUsage: { inputTokens: 10, outputTokens: 5, costUsd: 0.001 },
      attempts: 1
    })
    expect(complete).toHaveBeenCalledTimes(1)
  })

  it('retries once with repair hint after invalid answer and accumulates usage', async () => {
    const complete = vi
      .fn()
      .mockResolvedValueOnce({
        text: '',
        finishReason: 'length',
        reasoningChars: 42,
        usage: { inputTokens: 12, outputTokens: 20, costUsd: 0.002 }
      })
      .mockResolvedValueOnce({
        text: '{"count":2}',
        usage: { inputTokens: 15, outputTokens: 6, costUsd: 0.003 }
      })

    const res = await completeJsonWithRepair({
      db,
      client: mockClient(complete),
      model: 'test/model',
      systemPrompt: 'sys',
      userPrompt: 'usr',
      parse: (raw) => JSON.parse(raw) as { count: number }
    })

    expect(res).toEqual({
      ok: true,
      value: { count: 2 },
      lastUsage: { inputTokens: 15, outputTokens: 6, costUsd: 0.003 },
      totalUsage: { inputTokens: 27, outputTokens: 26, costUsd: 0.005 },
      attempts: 2
    })
    expect(complete).toHaveBeenCalledTimes(2)
    expect(complete.mock.calls[1][0].messages[1].content).toContain('Your last answer was invalid')
  })

  it('returns failure with lastError and accumulated usage after two failed attempts', async () => {
    const complete = vi
      .fn()
      .mockResolvedValueOnce({
        text: '{"broken":true}',
        usage: { inputTokens: 5, outputTokens: 3, costUsd: 0.001 }
      })
      .mockResolvedValueOnce({
        text: '{"stillBroken":true}',
        usage: { inputTokens: 7, outputTokens: 4, costUsd: 0.002 }
      })

    const res = await completeJsonWithRepair({
      db,
      client: mockClient(complete),
      model: 'test/model',
      systemPrompt: 'sys',
      userPrompt: 'usr',
      parse: () => {
        throw new Error('schema mismatch')
      }
    })

    expect(res).toEqual({
      ok: false,
      lastError: 'schema mismatch',
      totalUsage: { inputTokens: 12, outputTokens: 7, costUsd: 0.003 },
      attempts: 2
    })
    const logged = db
      .prepare('SELECT sum(input_tokens) i, sum(output_tokens) o FROM ai_usage_log')
      .get() as { i: number; o: number }
    expect(logged).toEqual({ i: 12, o: 7 })
  })
})
