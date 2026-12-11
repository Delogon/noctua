// String table of the Letterpress design (from the original design handoff).
// ("Noctua Mail.dc.html" = EN canonical, "Noctua Mail DE.dc.html" = DE).
// Placeholders in {braces} are replaced by t().

import { CALENDAR_STRINGS } from './domains/calendar'
import { MAIL_STRINGS } from './domains/mail'
import { ONBOARDING_STRINGS } from './domains/onboarding'
import { OWL_STRINGS } from './domains/owl'
import { SECURITY_STRINGS } from './domains/security'
import { SETTINGS_STRINGS } from './domains/settings'
import { TECH_STRINGS } from './domains/tech'

export type Lang = 'de' | 'en'

const table = {
  ...MAIL_STRINGS,
  ...CALENDAR_STRINGS,
  ...OWL_STRINGS,
  ...ONBOARDING_STRINGS,
  ...SETTINGS_STRINGS,
  ...TECH_STRINGS,
  ...SECURITY_STRINGS
} as const

export type StringKey = keyof typeof table
export const STRINGS: Record<StringKey, { en: string; de: string }> = table
