import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3-multiple-ciphers'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runModelTest, type ModelTestResult } from '@main/ai/model-test'
import { createProfile } from '@main/ai/providers/registry'
import { createChatCompletionsClient } from '@main/ai/providers/chat-completions'
import { THINKING_DRAFT_MAX_TOKENS, writingRequestOptions } from '@main/ai/local-thinking'
import { setSetting } from '@main/db'
import { closeTestDb, createTestDb } from '../helpers/db'

// Checks the model test itself against a real local model server — the path a
// user walks in Settings → AI → "TESTEN". It answers one question: does the
// model deliver usable JSON under the same request shape as the scanner?
//
//   NOCTUA_LOCAL_LLM_EVAL=1 NOCTUA_OLLAMA_URL=http://127.0.0.1:11434 \
//   NOCTUA_LOCAL_MODELS=bonsai-2:9b npm run test:local-llm
//
// History: `bonsai-2:9b` is a thinking model. Its reasoning went into a separate
// field, the token budget was spent on thinking, `content` stayed empty and the
// test reported "answer was not JSON" — while the model was fine. With
// `reasoning_effort: none` the same prompt answers correct JSON in ~10 tokens.
// This test fails if that regression comes back (empty content, no JSON,
// reasoningChars > 0).

const enabled = process.env.NOCTUA_LOCAL_LLM_EVAL === '1'
const localDescribe = enabled ? describe : describe.skip
const BASE_URL = (process.env.NOCTUA_OLLAMA_URL ?? 'http://127.0.0.1:11434').replace(/\/+$/, '')
const MODELS = (process.env.NOCTUA_LOCAL_MODELS ?? 'bonsai-2:9b')
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean)
const OUT_DIR = join(__dirname, 'out')

interface Report {
  model: string
  at: string
  result?: ModelTestResult
  thinking?: boolean
  draft?: { latencyMs: number; reasoningChars: number; text: string }
}

localDescribe('model test against a real local model', () => {
  let db: Database.Database
  const reports: Report[] = []

  beforeAll(() => {
    db = createTestDb()
  })
  afterAll(() => {
    if (reports.length > 0) {
      mkdirSync(OUT_DIR, { recursive: true })
      writeFileSync(
        join(OUT_DIR, `local-model-test-${Date.now()}.json`),
        JSON.stringify({ baseUrl: BASE_URL, reports }, null, 2)
      )
    }
    closeTestDb(db)
  })

  for (const model of MODELS) {
    it(`${model}: liefert JSON statt nur zu denken`, async () => {
      const profile = createProfile({
        name: 'Ollama (local model test)',
        baseUrl: `${BASE_URL}/v1`,
        apiStyle: 'chat',
        isLocal: true
      })
      const result = await runModelTest(profile.id, model)
      reports.push({ model, at: new Date().toISOString(), result })

      // The verdict, plus the parts that used to be invisible in the settings UI
      expect({
        ok: result.ok,
        reason: result.reason,
        detail: result.detail,
        excerpt: result.excerpt
      }).toMatchObject({ ok: true, reason: 'ok', detail: null })
      // Thinking must be off: otherwise the answer only arrived by luck
      expect(result.reasoningChars).toBe(0)
      expect(result.finishReason).toBe('stop')
      expect(result.attempts).toBeLessThanOrEqual(2)
    })

    // Counter-example: a profile that is *not* marked local gets no
    // `reasoning_effort`, i.e. the old request shape. Measured with
    // `bonsai-2:9b`: either the thinking eats the whole budget (empty answer)
    // or it barely finishes — 14 s and ~4,000 characters of reasoning for an
    // answer that takes 0.2 s with thinking off. When it fails, the verdict must
    // name the cause instead of claiming the model "answered non-JSON".
    it(`${model}: ohne Denk-Abschaltung langsam oder unbrauchbar (Gegenprobe)`, async () => {
      const profile = createProfile({
        name: 'Ollama (thinking, negative control)',
        baseUrl: `${BASE_URL}/v1`,
        apiStyle: 'chat',
        isLocal: false
      })
      const result = await runModelTest(profile.id, model)
      reports.push({ model, at: new Date().toISOString(), result, thinking: true })

      if (result.ok) {
        // Finished by luck — but only after spending the budget on thinking
        expect(result.reasoningChars).toBeGreaterThan(0)
        return
      }
      expect(result.reason).toBe('thinking-only')
      expect(result.detail).toContain('gedacht')
      expect(result.reasoningChars).toBeGreaterThan(0)
      expect(result.hint).toContain('reasoning_effort')
      // Deliberately slow: the model spends its whole budget thinking
    }, 180_000)

    // The guarantee that makes thinking-for-writing safe later: even with
    // thinking allowed and a budget that is certainly too small, the caller gets
    // an answer because the adapter repeats the request with reasoning off.
    it(`${model}: Denken erlaubt, Budget zu klein → Antwort per Wiederholung`, async () => {
      const profile = {
        id: 'p_local_thinking',
        name: 'Ollama (thinking allowed)',
        baseUrl: `${BASE_URL}/v1`,
        apiStyle: 'chat' as const,
        isLocal: true,
        preset: 'custom' as const,
        managed: false,
        hasKey: false
      }
      const client = createChatCompletionsClient({ profile, apiKey: null })
      const result = await client.complete({
        model,
        messages: [
          { role: 'system', content: 'Reply ONLY with JSON: {"category":"work","priority":3}' },
          {
            role: 'user',
            content: 'From: anna@example.org\nSubject: Quote\n\nPlease send it by Friday.'
          }
        ],
        // Thinking allowed (server default) + a budget thinking cannot fit into
        reasoningEffort: null,
        json: true,
        temperature: 0.1,
        maxTokens: 200
      })
      expect(result.text.length).toBeGreaterThan(0)
      expect(() => JSON.parse(result.text)).not.toThrow()
      // Both attempts were sent, so both are accounted for
      expect(result.usage.outputTokens).toBeGreaterThan(200)
    }, 180_000)

    // The opt-in itself, through the real request path: `ai.localThinking` +
    // `writingRequestOptions` + the adapter. Measured with thinking on: a draft
    // costs 50–90 s, so this test is slow on purpose.
    it(`${model}: Entwurf mit Denken (ai.localThinking) liefert Text`, async () => {
      setSetting('ai.localThinking', 'writing')
      const profile = createProfile({
        name: 'Ollama (thinking drafts)',
        baseUrl: `${BASE_URL}/v1`,
        apiStyle: 'chat',
        isLocal: true
      })
      const writing = writingRequestOptions(profile, 1500)
      expect(writing.reasoningEffort).toBeNull()
      expect(writing.maxTokens).toBe(THINKING_DRAFT_MAX_TOKENS)

      const client = createChatCompletionsClient({ profile, apiKey: null })
      let reasoningChars = 0
      const started = Date.now()
      const result = await client.stream(
        {
          model,
          messages: [
            {
              role: 'system',
              content:
                'You write replies in the style of the user: concise, concrete, German, no sign-off. ' +
                'Only facts from the thread.'
            },
            {
              role: 'user',
              content:
                'Conversation (oldest first):\n\nFrom: anna@example.org — Subject: Angebot\n' +
                'Hallo, kannst du mir das überarbeitete Angebot bis Freitag schicken?\n\n' +
                'Write a reply to the last message from Anna.'
            }
          ],
          temperature: 0.7,
          ...writing
        },
        () => {},
        { onReasoning: (chars) => (reasoningChars = chars) }
      )
      reports.push({
        model,
        at: new Date().toISOString(),
        thinking: true,
        draft: { latencyMs: Date.now() - started, reasoningChars, text: result.text.slice(0, 200) }
      })
      // Whatever the model does with the budget, a draft must arrive
      expect(result.text.trim().length).toBeGreaterThan(0)
    }, 300_000)
  }
})
