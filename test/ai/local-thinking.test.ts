import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import {
  localThinkingForDrafts,
  THINKING_DRAFT_MAX_TOKENS,
  writingRequestOptions
} from '@main/ai/local-thinking'
import { setSetting } from '@main/db'
import { closeTestDb, createTestDb } from '../helpers/db'

// ai.localThinking = 'writing' lets local models reason while drafting replies.
// Measured price on a 9B model: 50–90 s and 3,800–6,500 tokens per draft instead
// of 0.3 s and 14 tokens — so off by default, local only, and the budget has to
// grow with the reasoning (otherwise the answer itself gets cut off).

const local = { isLocal: true, preset: 'custom' as const }
const external = { isLocal: false, preset: 'custom' as const }
const openrouter = { isLocal: false, preset: 'openrouter' as const }

describe('Denken für Entwürfe (ai.localThinking)', () => {
  let db: Database.Database
  beforeEach(() => {
    db = createTestDb()
  })
  afterEach(() => closeTestDb(db))

  it('ist standardmäßig aus', () => {
    expect(localThinkingForDrafts(local)).toBe(false)
    expect(writingRequestOptions(local, 1500)).toEqual({ maxTokens: 1500 })
  })

  it('„writing“ erlaubt Denken nur für lokale Anbieter', () => {
    setSetting('ai.localThinking', 'writing')
    expect(localThinkingForDrafts(local)).toBe(true)
    expect(localThinkingForDrafts(external)).toBe(false)
    expect(localThinkingForDrafts(openrouter)).toBe(false)
  })

  it('erlaubtes Denken lässt das Feld weg (Server-Default) und hebt das Budget', () => {
    setSetting('ai.localThinking', 'writing')
    expect(writingRequestOptions(local, 1500)).toEqual({
      reasoningEffort: null,
      maxTokens: THINKING_DRAFT_MAX_TOKENS
    })
    // ~6,500 tokens measured for reasoning + answer, so the answer still fits
    expect(THINKING_DRAFT_MAX_TOKENS).toBeGreaterThanOrEqual(8000)
  })

  it('externe Anbieter behalten das Basis-Budget und kein reasoning_effort', () => {
    setSetting('ai.localThinking', 'writing')
    expect(writingRequestOptions(external, 1800)).toEqual({ maxTokens: 1800 })
    expect(writingRequestOptions(openrouter, 1800)).toEqual({ maxTokens: 1800 })
  })

  it('andere Werte als „writing“ bedeuten aus', () => {
    setSetting('ai.localThinking', 'off')
    expect(localThinkingForDrafts(local)).toBe(false)
    setSetting('ai.localThinking', 'irgendwas')
    expect(localThinkingForDrafts(local)).toBe(false)
  })
})
