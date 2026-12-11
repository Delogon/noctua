import { DavClient, DavHttpError, type DavClientOptions } from './client'
import {
  buildDiscoveryCandidates,
  candidateUrlsForDomain as buildCandidateUrlsForDomain,
  cleanEtag,
  collectionUrl,
  extractEtagEntries,
  looksLikeBareDomain,
  looksLikeEmail,
  multigetResources,
  probeDiscoveryStart,
  PROPFIND_ETAG,
  propEtag,
  runDiscoveryLoop,
  sameCollection,
  supportsSyncCollectionReport,
  systemDns,
  XML_HEAD,
  type DnsResolver,
  type EtagEntry,
  type SrvRecord
} from './discovery'
import { childNames, okProp, okPropText, okPropUrl, type DavResponse } from './multistatus'
import { syncCollection, SyncTokenInvalidError, type SyncCollectionResult } from './sync-collection'
import { isRelatedHost } from './url'
import { children, escapeXml, NS, textOf } from './xml'

/**
 * CalDAV layer (RFC 4791, 6764, 6578, 6638 detection) on top of the DavClient:
 * discovery, calendar list, reports (calendar-query, multiget, sync-collection).
 */

export {
  cleanEtag,
  collectionUrl,
  looksLikeBareDomain,
  looksLikeEmail,
  propEtag,
  sameCollection,
  syncCollection,
  SyncTokenInvalidError,
  systemDns,
  type DnsResolver,
  type EtagEntry,
  type SrvRecord,
  type SyncCollectionResult
}

export interface DavCalendarInfo {
  /** Absolute, normalized collection URL (with trailing slash) */
  url: string
  displayName: string | null
  /** #RRGGBB or null */
  color: string | null
  /** e.g. ['VEVENT', 'VTODO'] */
  components: string[]
  ctag: string | null
  syncToken: string | null
  readOnly: boolean
  supportsSyncCollection: boolean
  description: string | null
  order: number | null
}

export interface DiscoveryResult {
  /** URL at which discovery succeeded (after redirects) */
  serverUrl: string
  principalUrl: string | null
  homeUrl: string
  scheduleInboxUrl: string | null
  scheduleOutboxUrl: string | null
  /** calendar-user-address-set (mailto:…) */
  userAddresses: string[]
  /** Normalized tokens of the DAV header */
  davCapabilities: string[]
  autoSchedule: boolean
  calendars: DavCalendarInfo[]
}

// --- Request bodies ------------------------------------------------------------

const ALL_NS =
  'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:a="http://apple.com/ns/ical/"'

const PROPFIND_PRINCIPAL = `${XML_HEAD}<d:propfind ${ALL_NS}><d:prop><d:current-user-principal/><d:resourcetype/><c:calendar-home-set/></d:prop></d:propfind>`

const PROPFIND_PRINCIPAL_PROPS = `${XML_HEAD}<d:propfind ${ALL_NS}><d:prop><d:displayname/><c:calendar-home-set/><c:schedule-inbox-URL/><c:schedule-outbox-URL/><c:calendar-user-address-set/></d:prop></d:propfind>`

const PROPFIND_CALENDARS = `${XML_HEAD}<d:propfind ${ALL_NS}><d:prop><d:resourcetype/><d:displayname/><a:calendar-color/><a:calendar-order/><c:calendar-description/><c:supported-calendar-component-set/><cs:getctag/><d:sync-token/><d:current-user-privilege-set/><d:supported-report-set/></d:prop></d:propfind>`

const PROPFIND_STATE = `${XML_HEAD}<d:propfind ${ALL_NS}><d:prop><cs:getctag/><d:sync-token/></d:prop></d:propfind>`

const QUERY_ETAGS = `${XML_HEAD}<c:calendar-query ${ALL_NS}><d:prop><d:getetag/></d:prop><c:filter><c:comp-filter name="VCALENDAR"/></c:filter></c:calendar-query>`

function multigetBody(hrefs: string[]): string {
  const list = hrefs.map((h) => `<d:href>${escapeXml(h)}</d:href>`).join('')
  return `${XML_HEAD}<c:calendar-multiget ${ALL_NS}><d:prop><d:getetag/><c:calendar-data/></d:prop>${list}</c:calendar-multiget>`
}

// --- Helpers --------------------------------------------------------------------

/** Reduce "#RRGGBBAA"/"#RGB"/"red" values to #RRGGBB; otherwise null. */
export function normalizeCalendarColor(raw: string | null): string | null {
  if (!raw) return null
  const v = raw.trim()
  const long = /^#([0-9a-fA-F]{6})(?:[0-9a-fA-F]{2})?$/.exec(v)
  if (long) return `#${long[1].toLowerCase()}`
  const short = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/.exec(v)
  if (short)
    return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase()
  return null
}

function parsePrivileges(r: DavResponse): { known: boolean; writable: boolean } {
  const set = okProp(r, NS.dav, 'current-user-privilege-set')
  if (!set) return { known: false, writable: true }
  const names = new Set<string>()
  for (const priv of children(set, NS.dav, 'privilege')) {
    for (const c of priv.children) names.add(c.name)
  }
  const writable =
    names.has('all') || names.has('write') || names.has('write-content') || names.has('bind')
  return { known: true, writable }
}

function parseCalendarResponse(r: DavResponse): DavCalendarInfo | null {
  const types = childNames(okProp(r, NS.dav, 'resourcetype'))
  const resourceType = okProp(r, NS.dav, 'resourcetype')
  const isCalendar = (resourceType?.children ?? []).some(
    (c) => c.ns === NS.caldav && c.name === 'calendar'
  )
  if (!isCalendar) return null
  // Subscribed calendars (Nextcloud/Apple) are read-only
  const subscribed = types.has('subscribed')

  const compSet = okProp(r, NS.caldav, 'supported-calendar-component-set')
  const components = compSet
    ? children(compSet, NS.caldav, 'comp')
        .map((c) => (c.attrs.name ?? '').toUpperCase())
        .filter(Boolean)
    : ['VEVENT', 'VTODO']
  // Pure journal/freebusy calendars are of no interest
  if (!components.includes('VEVENT') && !components.includes('VTODO')) return null

  const orderRaw = okPropText(r, NS.apple, 'calendar-order')
  const order = orderRaw !== null && Number.isFinite(Number(orderRaw)) ? Number(orderRaw) : null
  const priv = parsePrivileges(r)

  return {
    url: collectionUrl(r.url),
    displayName: okPropText(r, NS.dav, 'displayname'),
    color: normalizeCalendarColor(okPropText(r, NS.apple, 'calendar-color')),
    components,
    ctag: okPropText(r, NS.cs, 'getctag'),
    syncToken: okPropText(r, NS.dav, 'sync-token'),
    readOnly: subscribed || (priv.known && !priv.writable),
    supportsSyncCollection: supportsSyncCollectionReport(r),
    description: okPropText(r, NS.caldav, 'calendar-description'),
    order
  }
}

// --- Discovery ------------------------------------------------------------------

/** Known providers whose servers cannot be guessed via SRV/well-known. */
const KNOWN_PROVIDERS: Record<string, string> = {
  'mailbox.org': 'https://dav.mailbox.org/',
  'fastmail.com': 'https://caldav.fastmail.com/dav/',
  'fastmail.fm': 'https://caldav.fastmail.com/dav/',
  'posteo.de': 'https://posteo.de:8443/',
  'posteo.net': 'https://posteo.de:8443/',
  'icloud.com': 'https://caldav.icloud.com/',
  'me.com': 'https://caldav.icloud.com/',
  'mac.com': 'https://caldav.icloud.com/'
}

/** CalDAV URL of a known provider for a mail domain, or null. */
export function knownCalDavProvider(domain: string): string | null {
  return KNOWN_PROVIDERS[domain.trim().toLowerCase()] ?? null
}

/** Derive candidate URLs from a mail address or domain (RFC 6764 + provider table). */
export function candidateUrlsForDomain(
  domain: string,
  resolver: DnsResolver = systemDns,
  service: 'caldav' | 'carddav' = 'caldav',
  providers: Record<string, string> = KNOWN_PROVIDERS
): Promise<string[]> {
  return buildCandidateUrlsForDomain(domain, resolver, service, providers)
}

export interface DiscoverOptions {
  fetch?: DavClientOptions['fetch']
  timeoutMs?: number
  dns?: DnsResolver
}

/**
 * Find the server and list calendars. `input` may be a URL (Nextcloud base
 * or DAV endpoint), a domain or a mail address.
 */
export async function discoverCalDav(
  input: string,
  username: string,
  password: string,
  options: DiscoverOptions = {}
): Promise<DiscoveryResult> {
  const candidates = await buildDiscoveryCandidates(input, {
    service: 'caldav',
    providers: KNOWN_PROVIDERS,
    dns: options.dns
  })

  const client = new DavClient({
    username,
    password,
    fetch: options.fetch,
    timeoutMs: options.timeoutMs,
    followCrossOrigin: true
  })

  return runDiscoveryLoop(
    candidates,
    client,
    discoverFrom,
    'Keinen CalDAV-Dienst gefunden — bitte die vollständige Server-Adresse angeben (bei Nextcloud z. B. https://cloud.example.com)'
  )
}

async function discoverFrom(client: DavClient, startUrl: string): Promise<DiscoveryResult | null> {
  const start = await probeDiscoveryStart(client, startUrl, PROPFIND_PRINCIPAL)
  if (!start) return null
  const { base, self, principalUrl, trusted } = start

  let homeUrl: string | null = trusted(okPropUrl(self, NS.caldav, 'calendar-home-set', base))
  let scheduleInboxUrl: string | null = null
  let scheduleOutboxUrl: string | null = null
  let userAddresses: string[] = []

  if (principalUrl) {
    const pms = await client.propfind(principalUrl, PROPFIND_PRINCIPAL_PROPS, '0').catch(() => null)
    const pr = pms?.responses[0]
    if (pr && pms) {
      homeUrl = trusted(okPropUrl(pr, NS.caldav, 'calendar-home-set', pms.baseUrl)) ?? homeUrl
      scheduleInboxUrl = trusted(okPropUrl(pr, NS.caldav, 'schedule-inbox-URL', pms.baseUrl))
      scheduleOutboxUrl = trusted(okPropUrl(pr, NS.caldav, 'schedule-outbox-URL', pms.baseUrl))
      const addrSet = okProp(pr, NS.caldav, 'calendar-user-address-set')
      userAddresses = children(addrSet, NS.dav, 'href')
        .map((h) => textOf(h))
        .filter((h): h is string => !!h)
    }
  }

  // The entered URL could itself be the calendar home
  if (!homeUrl) homeUrl = collectionUrl(self.url)

  const calendars = await listCalendars(client, homeUrl)
  if (calendars.length === 0 && !principalUrl) return null

  let dav: string[] = []
  try {
    dav = (await client.optionsRequest(homeUrl)).dav
  } catch {
    // OPTIONS is only for capability detection
  }

  return {
    serverUrl: base,
    principalUrl,
    homeUrl,
    scheduleInboxUrl,
    scheduleOutboxUrl,
    userAddresses,
    davCapabilities: dav,
    autoSchedule: dav.includes('calendar-auto-schedule'),
    calendars
  }
}

// --- Calendar list & state --------------------------------------------------------

export async function listCalendars(
  client: DavClient,
  homeUrl: string
): Promise<DavCalendarInfo[]> {
  const ms = await client.propfind(homeUrl, PROPFIND_CALENDARS, '1')
  const out: DavCalendarInfo[] = []
  for (const r of ms.responses) {
    if (r.status !== null && r.status >= 400) continue
    const info = parseCalendarResponse(r)
    if (!info || sameCollection(info.url, homeUrl)) continue
    if (!isRelatedHost(new URL(homeUrl), new URL(info.url))) continue
    out.push(info)
  }
  return out
}

/** ctag + sync-token of a calendar (cheap change check). */
export async function getCalendarState(
  client: DavClient,
  calendarUrl: string
): Promise<{ ctag: string | null; syncToken: string | null }> {
  const ms = await client.propfind(calendarUrl, PROPFIND_STATE, '0')
  const r = ms.responses[0]
  return {
    ctag: r ? okPropText(r, NS.cs, 'getctag') : null,
    syncToken: r ? okPropText(r, NS.dav, 'sync-token') : null
  }
}

// --- Reports ----------------------------------------------------------------------

/** All objects of a calendar with ETag (calendar-query without data). */
export async function queryEtags(client: DavClient, calendarUrl: string): Promise<EtagEntry[]> {
  const ms = await client.report(calendarUrl, QUERY_ETAGS, '1').catch((error) => {
    // Some servers reject the empty comp-filter: PROPFIND Depth 1 as a fallback
    if (error instanceof DavHttpError && [400, 403, 501].includes(error.status)) {
      return client.propfind(calendarUrl, PROPFIND_ETAG, '1')
    }
    throw error
  })
  return extractEtagEntries(ms.responses, calendarUrl)
}

export interface FetchedObject {
  href: string
  etag: string | null
  ics: string
}

/** calendar-multiget in chunks. Missing hrefs (404) are absent from the result. */
export async function multiget(
  client: DavClient,
  calendarUrl: string,
  hrefs: string[],
  batchSize = 40
): Promise<FetchedObject[]> {
  return multigetResources({
    client,
    collectionUrl: calendarUrl,
    hrefs,
    batchSize,
    buildBody: multigetBody,
    parseResponse: (r) => {
      const data = okPropText(r, NS.caldav, 'calendar-data')
      return data ? { href: r.href, etag: propEtag(r), ics: data } : null
    }
  })
}

/** Fetch the ETag via PROPFIND (PUT returned none). */
export async function fetchEtag(client: DavClient, objectUrl: string): Promise<string | null> {
  const ms = await client.propfind(objectUrl, PROPFIND_ETAG, '0')
  const r = ms.responses[0]
  return r ? propEtag(r) : null
}
