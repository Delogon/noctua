import { describe, expect, it } from 'vitest'
import {
  answerIssue,
  extractJsonValue,
  JsonExtractError,
  parseJsonLoose
} from '@main/ai/json-extract'

// Model answers in the wild: prose before/after, code fences, nesting, and
// answers cut off by the token limit. The old regexes (`/\{[\s\S]*?\}/` and
// `/\{[\s\S]*\}/`) each got half of this wrong.

describe('extractJsonValue', () => {
  it('findet ein flaches Objekt', () => {
    expect(extractJsonValue('{"a":1}').json).toBe('{"a":1}')
  })

  it('findet verschachtelte Objekte vollständig (non-greedy brach hier ab)', () => {
    const raw = '{"a":{"b":1},"c":[{"d":2}]}'
    expect(extractJsonValue(raw).json).toBe(raw)
    expect(parseJsonLoose<{ a: { b: number } }>(raw).a.b).toBe(1)
  })

  it('ignoriert Klammern in Strings und Escapes', () => {
    const raw = '{"a":"} nicht das Ende {","b":"\\" }"}'
    expect(extractJsonValue(raw).json).toBe(raw)
    expect(parseJsonLoose<{ a: string }>(raw).a).toContain('nicht das Ende')
  })

  it('toleriert Prosa und Code-Zäune', () => {
    const fenced = 'Hier bitte:\n```json\n{"category":"work","priority":3}\n```\nViel Erfolg!'
    expect(parseJsonLoose<{ category: string }>(fenced).category).toBe('work')
  })

  it('nimmt das erste Objekt, wenn mehrere vorkommen', () => {
    expect(parseJsonLoose<{ a: number }>('{"a":1} und dann {"b":2}').a).toBe(1)
  })

  it('findet auch ein reines Array', () => {
    expect(parseJsonLoose<number[]>('[1,2,3]')).toEqual([1, 2, 3])
  })

  it('meldet kein JSON, wenn nichts Klammerndes da ist', () => {
    expect(extractJsonValue('Kein JSON, nur Prosa.').json).toBeNull()
    expect(() => parseJsonLoose('Kein JSON, nur Prosa.')).toThrow(JsonExtractError)
  })

  it('meldet kein JSON bei abgeschnittener Antwort (Token-Limit)', () => {
    const { json } = extractJsonValue('{"category":"work","priority":')
    expect(json).toBeNull()
    try {
      parseJsonLoose('{"category":"work","priority":')
      expect.unreachable()
    } catch (error) {
      expect((error as JsonExtractError).kind).toBe('no-json')
    }
  })

  it('unterscheidet unlesbares von fehlendem JSON', () => {
    try {
      parseJsonLoose('{"category": work}')
      expect.unreachable()
    } catch (error) {
      expect((error as JsonExtractError).kind).toBe('invalid')
    }
  })

  it('repariert einen trailing comma', () => {
    expect(parseJsonLoose<{ a: number[] }>('{"a":[1,2,3,],}')).toEqual({ a: [1, 2, 3] })
  })
})

describe('answerIssue', () => {
  it('ist still, wenn ein vollständiges JSON da ist', () => {
    expect(answerIssue('{"a":1}', { finishReason: 'stop' })).toBeNull()
  })

  it('sagt bei leerer Antwort mit Denken, dass nur gedacht wurde', () => {
    const issue = answerIssue('', { finishReason: 'length', reasoningChars: 756 })
    expect(issue).toContain('nur gedacht')
    expect(issue).toContain('756')
  })

  it('sagt bei abgeschnittener Antwort, dass das Token-Limit schuld ist', () => {
    expect(answerIssue('{"a":', { finishReason: 'length' })).toContain('Token-Limit')
  })

  it('nennt bei Prosa einen Auszug', () => {
    expect(answerIssue('Gern! Hier die Einordnung …')).toContain('kein JSON')
  })

  it('unterscheidet leere Antwort ohne Denken', () => {
    expect(answerIssue('', {})).toBe('Antwort war leer')
  })
})
