import { useCallback } from 'react'
import { create } from 'zustand'
import { invoke } from '@renderer/lib/ipc'
import type { Lang, StringKey } from '@renderer/i18n/strings'
import { DE_STRINGS } from '@renderer/i18n/locales/de'

type LocaleTable = Record<StringKey, string>

const loadedLocales: Partial<Record<Lang, LocaleTable>> = {
  de: DE_STRINGS
}

let pendingEnLoad: Promise<void> | null = null

/** Loads the requested locale table (German is eager; English loads lazily on demand). */
export async function loadLocale(lang: Lang): Promise<void> {
  if (loadedLocales[lang]) return
  if (lang === 'en') {
    pendingEnLoad ??= import('@renderer/i18n/locales/en')
      .then((mod) => {
        loadedLocales.en = mod.EN_STRINGS
        useI18n.setState((s) => ({ revision: s.revision + 1 }))
      })
      .finally(() => {
        pendingEnLoad = null
      })
    await pendingEnLoad
  }
}

interface I18nState {
  lang: Lang
  revision: number
  setLang: (lang: Lang) => void
}

export const useI18n = create<I18nState>((set) => ({
  lang: 'de',
  revision: 0,
  setLang: (lang) => {
    void loadLocale(lang)
    set({ lang })
    void invoke('settings:set', { key: 'ui.language', value: lang })
  }
}))

/** Keeps <html lang> in step with the UI language so screen readers pick the right voice. */
function syncDocumentLang(lang: Lang): void {
  if (typeof document !== 'undefined') document.documentElement.lang = lang
}
syncDocumentLang(useI18n.getState().lang)
useI18n.subscribe((s) => {
  syncDocumentLang(s.lang)
  void loadLocale(s.lang)
})

/**
 * Applies the remembered UI language. `prefetched` comes from the startup
 * batch read (`settings:getMany`); without it the key is fetched on its own.
 * The default ('de') stays untouched for missing/foreign values.
 */
export function applyStartupLanguage(prefetched?: string | null): boolean {
  if (prefetched === 'en' || prefetched === 'de') {
    void loadLocale(prefetched)
    if (useI18n.getState().lang !== prefetched) useI18n.setState({ lang: prefetched })
    return true
  }
  return false
}

export function initLanguage(prefetched?: string | null): void {
  if (applyStartupLanguage(prefetched)) return
  void invoke('settings:get', { key: 'ui.language' }).then((r) => {
    applyStartupLanguage(r.value)
  })
}

function translate(
  lang: Lang,
  key: StringKey,
  vars?: Record<string, string | number>
): string {
  const table = loadedLocales[lang] ?? DE_STRINGS
  let s: string = table[key]
  if (vars) {
    for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v))
  }
  return s
}

/** Translates a key; {placeholders} are replaced. */
export function t(key: StringKey, vars?: Record<string, string | number>): string {
  return translate(useI18n.getState().lang, key, vars)
}

/** Hook variant: subscribes to language changes and returns a stable callback per active locale. */
export function useT(): typeof t {
  const lang = useI18n((s) => s.lang)
  const revision = useI18n((s) => s.revision)
  return useCallback(
    (key: StringKey, vars?: Record<string, string | number>): string => {
      void revision
      return translate(lang, key, vars)
    },
    [lang, revision]
  )
}

/** Date line in the masthead: Tue, 7 July 2026 / Di., 7. Juli 2026 */
export function mastheadDate(lang: Lang, now = new Date()): string {
  const s = now.toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  })
  return s
}

/** Relative time for list rows: 09:41 today, otherwise weekday/date. */
export function rowTime(lang: Lang, ts: number | null): string {
  if (!ts) return ''
  const d = new Date(ts)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  if (sameDay) {
    return d.toLocaleTimeString(lang === 'de' ? 'de-DE' : 'en-GB', {
      hour: '2-digit',
      minute: '2-digit'
    })
  }
  const days = (now.getTime() - d.getTime()) / 86_400_000
  if (days < 6) {
    return d.toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-GB', { weekday: 'short' })
  }
  return d.toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-GB', { day: 'numeric', month: 'short' })
}

/** Compact time difference for the thread arrows: "4 T. 5 Std." / "4 d 5 h". */
export function formatGap(lang: Lang, ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60_000))
  const days = Math.floor(mins / 1440)
  const hours = Math.floor((mins % 1440) / 60)
  const rest = mins % 60
  const u = lang === 'de' ? { d: 'T.', h: 'Std.', m: 'Min.' } : { d: 'd', h: 'h', m: 'min' }
  const parts: string[] = []
  if (days > 0) parts.push(`${days} ${u.d}`)
  if (hours > 0) parts.push(`${hours} ${u.h}`)
  if (days === 0 && (hours === 0 || rest > 0)) parts.push(`${rest} ${u.m}`)
  return parts.slice(0, 2).join(' ')
}
