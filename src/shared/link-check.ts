/**
 * Detects the phishing pattern "visible link text looks like a URL but leads
 * to a different host" (SEC-12). Pure, no DOM.
 */

const URL_LIKE =
  /^(?:https?:\/\/)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}

/**
 * Returns the hosts if the host shown in the link text differs from the href host
 * (subdomain relationships count as equal), otherwise null.
 */
export function linkHostMismatch(
  text: string,
  href: string
): { shown: string; actual: string } | null {
  const trimmed = text.trim()
  if (!URL_LIKE.test(trimmed) || !/^https?:/i.test(href)) return null
  const shown = hostOf(/^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`)
  const actual = hostOf(href)
  if (!shown || !actual) return null
  if (shown === actual || shown.endsWith(`.${actual}`) || actual.endsWith(`.${shown}`)) return null
  return { shown, actual }
}

export type LinkRisk = 'punycode' | 'ipAddress' | 'credentials'

const IPV4_HOST = /^\d{1,3}(?:\.\d{1,3}){3}$/

/**
 * Click-time checks on the link target alone (independent of the link text):
 * - `punycode`: internationalised host (xn--), the classic look-alike domain
 *   trick ("pаypal.com" with a Cyrillic "а")
 * - `ipAddress`: raw IP instead of a domain — legitimate senders rarely do this
 * - `credentials`: "https://bank.example@evil.example/" puts a fake host in the
 *   user-info part; the browser actually goes to evil.example
 * Returns the risks plus the host the browser will really open.
 */
export function linkRisks(href: string): { host: string; risks: LinkRisk[] } | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.toLowerCase()
  const risks: LinkRisk[] = []
  if (host.split('.').some((label) => label.startsWith('xn--'))) risks.push('punycode')
  if (IPV4_HOST.test(host) || host.startsWith('[')) risks.push('ipAddress')
  if (url.username || url.password) risks.push('credentials')
  return risks.length ? { host, risks } : null
}

/** Query parameters that only exist to track the click (campaign, click IDs). */
const TRACKING_PARAM =
  /^(?:utm_[a-z_]+|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|yclid|igshid|_hsenc|_hsmi|mkt_tok|oly_anon_id|oly_enc_id|vero_id|__s)$/i

/**
 * Removes well-known tracking parameters from a link. Everything else (path,
 * functional parameters, fragment) stays untouched; unparsable input is
 * returned as is.
 */
export function stripTrackingParams(href: string): string {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return href
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return href
  const keys = [...url.searchParams.keys()]
  const tracking = keys.filter((key) => TRACKING_PARAM.test(key))
  if (tracking.length === 0) return href
  for (const key of tracking) url.searchParams.delete(key)
  return url.toString()
}
