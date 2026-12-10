import { DavClient, type DavClientOptions } from './client'
import {
  buildDiscoveryCandidates,
  collectionUrl,
  extractEtagEntries,
  multigetResources,
  probeDiscoveryStart,
  PROPFIND_ETAG,
  propEtag,
  runDiscoveryLoop,
  sameCollection,
  supportsSyncCollectionReport,
  XML_HEAD,
  type DnsResolver,
  type EtagEntry
} from './discovery'
import { okProp, okPropText, okPropUrl } from './multistatus'
import { isRelatedHost } from './url'
import { escapeXml, NS } from './xml'

/**
 * CardDAV layer (RFC 6352) on top of the DavClient: discovery (.well-known/carddav,
 * `_carddavs._tcp` SRV only within the domain), address book list, reports
 * (addressbook-multiget; sync-collection lives in sync-collection.ts).
 */

export interface DavAddressBookInfo {
  /** Absolute, normalized collection URL (with trailing slash) */
  url: string
  displayName: string | null
  ctag: string | null
  syncToken: string | null
  supportsSyncCollection: boolean
}

export interface CardDavDiscovery {
  serverUrl: string
  principalUrl: string | null
  homeUrl: string
  addressBooks: DavAddressBookInfo[]
}

const NS_ATTRS =
  'xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav" xmlns:cs="http://calendarserver.org/ns/"'

const PROPFIND_PRINCIPAL = `${XML_HEAD}<d:propfind ${NS_ATTRS}><d:prop><d:current-user-principal/><d:resourcetype/><card:addressbook-home-set/></d:prop></d:propfind>`
const PROPFIND_PRINCIPAL_HOME = `${XML_HEAD}<d:propfind ${NS_ATTRS}><d:prop><card:addressbook-home-set/></d:prop></d:propfind>`
const PROPFIND_BOOKS = `${XML_HEAD}<d:propfind ${NS_ATTRS}><d:prop><d:resourcetype/><d:displayname/><cs:getctag/><d:sync-token/><d:supported-report-set/></d:prop></d:propfind>`

function multigetBody(hrefs: string[]): string {
  const list = hrefs.map((h) => `<d:href>${escapeXml(h)}</d:href>`).join('')
  return `${XML_HEAD}<card:addressbook-multiget ${NS_ATTRS}><d:prop><d:getetag/><card:address-data/></d:prop>${list}</card:addressbook-multiget>`
}

/** CardDAV servers of large providers that cannot be guessed via SRV/well-known. */
const KNOWN_CARDDAV_PROVIDERS: Record<string, string> = {
  'mailbox.org': 'https://dav.mailbox.org/',
  'fastmail.com': 'https://carddav.fastmail.com/dav/',
  'fastmail.fm': 'https://carddav.fastmail.com/dav/',
  'posteo.de': 'https://posteo.de:8843/',
  'posteo.net': 'https://posteo.de:8843/',
  'icloud.com': 'https://contacts.icloud.com/',
  'me.com': 'https://contacts.icloud.com/',
  'mac.com': 'https://contacts.icloud.com/'
}

export interface CardDavDiscoverOptions {
  fetch?: DavClientOptions['fetch']
  timeoutMs?: number
  dns?: DnsResolver
  /** Additional start URLs before the derived ones (e.g. the calendar account's principal) */
  hints?: string[]
}

/**
 * Find the server and list address books. `input` may be a URL, domain or
 * mail address; credentials only go to the origin of the respective
 * candidate URL, hrefs to foreign hosts are discarded.
 */
export async function discoverCardDav(
  input: string,
  username: string,
  password: string,
  options: CardDavDiscoverOptions = {}
): Promise<CardDavDiscovery> {
  const candidates = await buildDiscoveryCandidates(input, {
    service: 'carddav',
    providers: KNOWN_CARDDAV_PROVIDERS,
    dns: options.dns,
    hints: options.hints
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
    'Keinen CardDAV-Dienst gefunden — der Server bietet für dieses Konto keine Kontakte an'
  )
}

async function discoverFrom(client: DavClient, startUrl: string): Promise<CardDavDiscovery | null> {
  const start = await probeDiscoveryStart(client, startUrl, PROPFIND_PRINCIPAL)
  if (!start) return null
  const { base, self, principalUrl, trusted } = start

  let homeUrl = trusted(okPropUrl(self, NS.carddav, 'addressbook-home-set', base))
  if (!homeUrl && principalUrl) {
    const pms = await client.propfind(principalUrl, PROPFIND_PRINCIPAL_HOME, '0').catch(() => null)
    const pr = pms?.responses[0]
    if (pr && pms) homeUrl = trusted(okPropUrl(pr, NS.carddav, 'addressbook-home-set', pms.baseUrl))
  }
  // The entered URL could itself be the address book home
  if (!homeUrl) homeUrl = collectionUrl(self.url)

  const addressBooks = await listAddressBooks(client, homeUrl)
  if (addressBooks.length === 0) return null
  return { serverUrl: base, principalUrl, homeUrl, addressBooks }
}

export async function listAddressBooks(
  client: DavClient,
  homeUrl: string
): Promise<DavAddressBookInfo[]> {
  const ms = await client.propfind(homeUrl, PROPFIND_BOOKS, '1')
  const out: DavAddressBookInfo[] = []
  for (const r of ms.responses) {
    if (r.status !== null && r.status >= 400) continue
    const type = okProp(r, NS.dav, 'resourcetype')
    if (!(type?.children ?? []).some((c) => c.ns === NS.carddav && c.name === 'addressbook'))
      continue
    const url = collectionUrl(r.url)
    if (sameCollection(url, homeUrl)) continue
    if (!isRelatedHost(new URL(homeUrl), new URL(url))) continue
    out.push({
      url,
      displayName: okPropText(r, NS.dav, 'displayname'),
      ctag: okPropText(r, NS.cs, 'getctag'),
      syncToken: okPropText(r, NS.dav, 'sync-token'),
      supportsSyncCollection: supportsSyncCollectionReport(r)
    })
  }
  return out
}

/** All cards of an address book with ETag (PROPFIND Depth 1; collections have no ETag). */
export async function queryCardEtags(client: DavClient, bookUrl: string): Promise<EtagEntry[]> {
  const ms = await client.propfind(bookUrl, PROPFIND_ETAG, '1')
  return extractEtagEntries(ms.responses, bookUrl)
}

export interface FetchedCard {
  href: string
  etag: string | null
  vcard: string
}

/**
 * addressbook-multiget in chunks. Full cards (photos are embedded
 * inline) can bloat responses: on DavResponseTooLargeError the chunk is
 * halved, a single oversized card is skipped.
 */
export async function multigetCards(
  client: DavClient,
  bookUrl: string,
  hrefs: string[],
  batchSize = 25
): Promise<FetchedCard[]> {
  return multigetResources({
    client,
    collectionUrl: bookUrl,
    hrefs,
    batchSize,
    buildBody: multigetBody,
    parseResponse: (r) => {
      const data = okPropText(r, NS.carddav, 'address-data')
      return data ? { href: r.href, etag: propEtag(r), vcard: data } : null
    },
    splitOnTooLarge: true
  })
}
