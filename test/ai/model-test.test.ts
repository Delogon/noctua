import { describe, expect, it, afterEach } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import { evaluateTestReply } from '@main/ai/model-test'
import { providerBody, zdrOnly } from '@main/ai/openrouter'
import { setSetting } from '@main/db'
import { createTestDb, closeTestDb } from '../helpers/db'

// M86: function test for custom OpenRouter models + ZDR routing.

describe('evaluateTestReply', () => {
  it('akzeptiert sauberes Triage-JSON', () => {
    const verdict = evaluateTestReply('{"category":"work","priority":3}')
    expect(verdict).toMatchObject({ ok: true, detail: null, reason: 'ok', hint: null })
  })

  it('toleriert Codefences und Umgebungstext', () => {
    const raw = 'Gerne!\n```json\n{"category":"personal","priority":2}\n```'
    expect(evaluateTestReply(raw).ok).toBe(true)
  })

  // The old non-greedy regex stopped at the first `}` and called valid JSON broken.
  it('akzeptiert verschachteltes JSON', () => {
    const raw = '{"category":"work","priority":3,"meta":{"signals":{"bulk":false}}}'
    expect(evaluateTestReply(raw).ok).toBe(true)
  })

  it('lehnt Antworten ohne JSON ab — mit Auszug im Detail', () => {
    const verdict = evaluateTestReply('Ich bin ein hilfreiches Sprachmodell.')
    expect(verdict.ok).toBe(false)
    expect(verdict.detail).toContain('kein JSON')
    expect(verdict.reason).toBe('no-json')
    expect(verdict.hint).not.toBeNull()
  })

  it('lehnt JSON ohne category oder mit unbrauchbarer priority ab', () => {
    expect(evaluateTestReply('{"priority":3}').ok).toBe(false)
    expect(evaluateTestReply('{"category":"work","priority":9}').ok).toBe(false)
    expect(evaluateTestReply('{"category":"","priority":1}').ok).toBe(false)
    expect(evaluateTestReply('{"priority":3}').reason).toBe('invalid-fields')
  })

  it('lehnt kaputtes JSON ab', () => {
    expect(evaluateTestReply('{"category": "work", priority: }').ok).toBe(false)
  })

  // Regression (bonsai-2:9b): content leer, Denken hat das Budget verbraucht.
  it('erkennt ein Modell, das nur gedacht hat, statt „kein JSON“', () => {
    const verdict = evaluateTestReply('', { finishReason: 'length', reasoningChars: 756 })
    expect(verdict.ok).toBe(false)
    expect(verdict.reason).toBe('thinking-only')
    expect(verdict.detail).toContain('gedacht')
    expect(verdict.hint).toContain('reasoning_effort')
  })

  it('unterscheidet leere Antwort, abgeschnittene Antwort und Prosa ohne Denken', () => {
    expect(evaluateTestReply('', {}).reason).toBe('empty')
    expect(evaluateTestReply('', { finishReason: 'length' }).reason).toBe('truncated')
    expect(evaluateTestReply('{"category":', { finishReason: 'length' }).reason).toBe('truncated')
    expect(evaluateTestReply('{"category":', {}).reason).toBe('no-json')
  })

  it('verzeiht einen trailing comma (typischer Fehler kleiner Modelle)', () => {
    expect(evaluateTestReply('{"category":"work","priority":3,}').ok).toBe(true)
  })
})

describe('ZDR-Routing (providerBody)', () => {
  let db: Database.Database
  afterEach(() => closeTestDb(db))

  it('standardmäßig an: data_collection deny', () => {
    db = createTestDb()
    expect(zdrOnly()).toBe(true)
    expect(providerBody()).toEqual({ provider: { data_collection: 'deny' } })
  })

  it('abschaltbar über ai.zdrOnly = 0', () => {
    db = createTestDb()
    setSetting('ai.zdrOnly', '0')
    expect(zdrOnly()).toBe(false)
    expect(providerBody()).toEqual({})
    setSetting('ai.zdrOnly', '1')
    expect(zdrOnly()).toBe(true)
  })
})
