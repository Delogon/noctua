import { domainToUnicode } from 'node:url'
import type { OrgConfig } from '@shared/org-config'
import { getOrgConfig } from '../../org-config'
import { domainSkeleton, scriptOf, skeleton } from '@shared/confusables'
import { BRANDS } from './data'

/** Domain, org-policy cache, homoglyph, lookalike, and brand helpers for threat checks. */

/** Rough "registrable domain": last two labels (co.uk & co. deliberately not maintained). */
export function baseDomain(host: string): string {
  const parts = host
    .toLowerCase()
    .replace(/^www\./, '')
    .split('.')
    .filter(Boolean)
  const last = parts.slice(-2).join('.')
  // a handful of common two-label TLDs, otherwise *.co.uk would cause false alarms
  if (/^(?:co|com|org|net|ac|gov)\.[a-z]{2}$/.test(last) && parts.length >= 3) {
    return parts.slice(-3).join('.')
  }
  return last
}

export function domainOfAddr(addr: string | null | undefined): string | null {
  const at = (addr ?? '').lastIndexOf('@')
  if (at < 0) return null
  // Only the host part counts: everything from the first whitespace or
  // structuring character on is trailing garbage from a malformed address and
  // must never become "domain" text that flows into the decision model's
  // security block (prompt-injection hardening, SEC-15).
  const d = (addr ?? '')
    .slice(at + 1)
    .trim()
    .split(/[\s<>()"';\\,]/)[0]
    .toLowerCase()
  return d || null
}

export function sameDomain(a: string, b: string): boolean {
  return baseDomain(a) === baseDomain(b)
}

/** Convert punycode (xn--) back to Unicode; on errors the input value. */
export function unicodeHost(host: string): string {
  try {
    return domainToUnicode(host) || host
  } catch {
    return host
  }
}

/**
 * Host whose labels consist of substitute characters that look like Latin
 * ("pаypal.com" with Cyrillic а, "аррӏе.com" entirely in Cyrillic).
 * Purely Cyrillic domains (пример.рф, яндекс.ru) are inconspicuous.
 */
export function isHomoglyphHost(host: string): boolean {
  const decoded = unicodeHost(host.toLowerCase())
  let hasLatin = false
  let hasLookalike = false
  for (const char of decoded) {
    const script = scriptOf(char)
    if (script === 'latin') hasLatin = true
    else if (script === 'cyrillic' || script === 'greek') hasLookalike = true
  }
  if (!hasLookalike || !hasLatin) return false
  // At least one label in a foreign script becomes pure ASCII in the skeleton:
  // it is built to look like a Latin word.
  return decoded
    .split('.')
    .some((label) => /[^ -~]/.test(label) && /^[ -~]+$/.test(skeleton(label)))
}

interface ThreatPolicy {
  brands: Record<string, string[]>
  trustedDomains: string[]
}

let policyCache: { config: OrgConfig | null; policy: ThreatPolicy } | null = null

/** Built-in brands plus the org configuration's brands and trusted domains. */
function threatPolicy(): ThreatPolicy {
  const config = getOrgConfig()
  if (policyCache?.config === config) return policyCache.policy
  const brands: Record<string, string[]> = { ...BRANDS }
  for (const [brand, domains] of Object.entries(config?.security?.brands ?? {})) {
    brands[brand] = [...new Set([...(brands[brand] ?? []), ...domains])]
  }
  const policy = { brands, trustedDomains: config?.security?.trustedDomains ?? [] }
  policyCache = { config, policy }
  return policy
}

export function hostOf(href: string): string | null {
  try {
    return new URL(href).hostname
  } catch {
    return null
  }
}

/** Trusted by the organisation: the domain itself or a subdomain of it. */
export function isTrusted(host: string | null | undefined): boolean {
  if (!host) return false
  const h = host.toLowerCase()
  return threatPolicy().trustedDomains.some((d) => h === d || h.endsWith(`.${d}`))
}

export function isOfficial(brand: string, domain: string): boolean {
  return (threatPolicy().brands[brand] ?? []).some((d) => sameDomain(d, domain))
}

/**
 * Lookalike domain: a label only becomes the brand through digit/character tricks
 * ("paypa1.com", "rnicrosoft-login.net", "g00gle.de"). Only real obfuscation
 * counts — "paypal-community.com" is not obfuscated and stays inconspicuous.
 */
export function lookalikeBrand(host: string): string | null {
  const domain = unicodeHost(host.toLowerCase())
  const base = baseDomain(domain)
  const labels = base
    .split('.')
    .slice(0, -1)
    .flatMap((label) => label.split('-'))
  for (const label of labels) {
    if (!label) continue
    const skel = domainSkeleton(label)
    if (skel === label) continue
    for (const brand of Object.keys(threatPolicy().brands)) {
      if (skel === brand && !isOfficial(brand, domain)) return brand
    }
  }
  return null
}

/** Brand in the display name (whole word, homoglyphs resolved). */
export function brandInName(name: string): string | null {
  const words: string[] = skeleton(name).match(/[a-z0-9]+/g) ?? []
  return Object.keys(threatPolicy().brands).find((brand) => words.includes(brand)) ?? null
}
