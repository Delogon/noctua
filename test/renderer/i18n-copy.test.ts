import { describe, it, expect } from 'vitest'
import { STRINGS } from '@renderer/i18n/strings'
import { DE_STRINGS } from '@renderer/i18n/locales/de'
import { EN_STRINGS } from '@renderer/i18n/locales/en'
import { CALENDAR_STRINGS } from '@renderer/i18n/domains/calendar'
import { MAIL_STRINGS } from '@renderer/i18n/domains/mail'
import { ONBOARDING_STRINGS } from '@renderer/i18n/domains/onboarding'
import { OWL_STRINGS } from '@renderer/i18n/domains/owl'
import { SECURITY_STRINGS } from '@renderer/i18n/domains/security'
import { SETTINGS_STRINGS } from '@renderer/i18n/domains/settings'
import { TECH_STRINGS } from '@renderer/i18n/domains/tech'

/**
 * Copy hygiene for the string table (see docs/GLOSSARY.md). Not a test of
 * individual word choice, but heuristics against the typical regressions:
 * empty texts, lost placeholders, formal „Sie“ address, „Post“ for email.
 */

const entries = Object.entries(STRINGS) as [string, { en: string; de: string }][]

const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('String-Tabelle: Vollständigkeit', () => {
  it('hat viele Einträge', () => {
    expect(entries.length).toBeGreaterThan(900)
  })

  it('Domänenmodule sind paarweise disjunkt und decken STRINGS vollständig ab', () => {
    const domains = [
      ['mail', MAIL_STRINGS],
      ['calendar', CALENDAR_STRINGS],
      ['owl', OWL_STRINGS],
      ['onboarding', ONBOARDING_STRINGS],
      ['settings', SETTINGS_STRINGS],
      ['tech', TECH_STRINGS],
      ['security', SECURITY_STRINGS]
    ] as const
    const seen = new Map<string, string>()
    let sum = 0
    for (const [domainName, table] of domains) {
      const domainKeys = Object.keys(table)
      sum += domainKeys.length
      for (const key of domainKeys) {
        expect(
          seen.has(key),
          `duplicate i18n key ${key} in ${domainName} and ${seen.get(key)}`
        ).toBe(false)
        seen.set(key, domainName)
      }
    }
    expect(sum).toBe(entries.length)
  })

  it('locales/de.ts und locales/en.ts stimmen exakt mit STRINGS überein', () => {
    expect(DE_STRINGS).toEqual(Object.fromEntries(entries.map(([k, v]) => [k, v.de])))
    expect(EN_STRINGS).toEqual(Object.fromEntries(entries.map(([k, v]) => [k, v.en])))
  })

  it('jeder Eintrag hat nicht-leeres en und de', () => {
    const bad = entries.filter(([, v]) => v.en.trim() === '' || v.de.trim() === '').map(([k]) => k)
    expect(bad).toEqual([])
  })

  it('en und de verwenden dieselben {Platzhalter}', () => {
    const bad = entries
      .filter(([, v]) => placeholders(v.en).join() !== placeholders(v.de).join())
      .map(([k]) => k)
    expect(bad).toEqual([])
  })
})

describe('Deutsche Texte: Glossar-Heuristiken', () => {
  const de = entries.map(([k, v]) => [k, v.de] as const)

  it('duzt: keine förmliche Anrede („Sie“ mitten im Satz, Ihr/Ihre/Ihnen)', () => {
    const formal = /(?<=[a-zäöüß,;:]\s)Sie\b|\bIhr(?:e[nmrs]?)?\b|\bIhnen\b/
    const bad = de.filter(([, s]) => formal.test(s)).map(([k]) => k)
    expect(bad).toEqual([])
  })

  it('nennt E-Mail nie „Post“ und nie „Mail(s)“ allein', () => {
    const bad = de
      .filter(([, s]) => /\bPost\b|\bPostfach|(?<![-\w])(?:Mails?|MAILS?)\b/.test(s))
      .map(([k]) => k)
    expect(bad).toEqual([])
  })

  it('meidet Anglizismen aus dem Glossar (Account, Thread, Local only, Intelligenz, Vault)', () => {
    const bad = de
      .filter(
        ([k, s]) =>
          !k.startsWith('cmdLanguage') &&
          /\bAccounts?\b|\bThreads?\b|Local only|Intelligenz|\bVault\b/i.test(s)
      )
      .map(([k]) => k)
    expect(bad).toEqual([])
  })

  it('setzt „–“ statt „ — “ und typografische Anführungszeichen', () => {
    const bad = de.filter(([, s]) => / — /.test(s) || /„[^“"]*"/.test(s)).map(([k]) => k)
    expect(bad).toEqual([])
  })
})

describe('Englische Texte: Glossar-Heuristiken', () => {
  const en = entries.map(([k, v]) => [k, v.en] as const)

  it('nutzt „email“ statt „mail“, „account“ statt „mailbox“, US-Schreibweise', () => {
    const bad = en
      .filter(([, s]) =>
        /(?<![\w.-])mails?\b(?![-\s]?servers?\b)|\bmailbox(?!\.org)|colour|organis|cancell(?:ed|ing)/i.test(
          s.replace(/mail\.yourdomain\.com/g, '')
        )
      )
      .map(([k]) => k)
    expect(bad).toEqual([])
  })
})
