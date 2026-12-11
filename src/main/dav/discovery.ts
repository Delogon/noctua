import { promises as dns } from 'node:dns'
import { mapConcurrent } from '../util/async'
import {
  DavAuthError,
  DavClient,
  DavError,
  DavHttpError,
  DavResponseTooLargeError,
  DavTransportError
} from './client'
import { childNames, okProp, okPropText, okPropUrl, type DavResponse } from './multistatus'
import { isRelatedHost, normalizeCollectionHref, parseServerInput } from './url'
import { NS } from './xml'

export const XML_HEAD = '<?xml version="1.0" encoding="utf-8"?>'
export const PROPFIND_ETAG = `${XML_HEAD}<d:propfind xmlns:d="DAV:"><d:prop><d:getetag/></d:prop></d:propfind>`

export interface SrvRecord {
  name: string
  port: number
  priority: number
  weight: number
}

export interface DnsResolver {
  resolveSrv(name: string): Promise<SrvRecord[]>
  resolveTxt(name: string): Promise<string[][]>
}

export const systemDns: DnsResolver = {
  resolveSrv: (name) => dns.resolveSrv(name),
  resolveTxt: (name) => dns.resolveTxt(name)
}

export interface EtagEntry {
  href: string
  etag: string | null
}

/** Absolute URL with trailing slash (collections). */
export function collectionUrl(url: string): string {
  const u = new URL(url)
  u.pathname = normalizeCollectionHref(u.pathname, u)
  return u.toString()
}

export function sameCollection(a: string, b: string): boolean {
  return a.replace(/\/+$/, '') === b.replace(/\/+$/, '')
}

/** Normalize an Etag header value: quotes stay (for If-Match), as does the W/ prefix. */
export function cleanEtag(raw: string | null): string | null {
  if (!raw) return null
  const t = raw.trim()
  return t === '' ? null : t
}

/** Etag from <getetag> (property text): servers deliver it with quotes. */
export function propEtag(r: DavResponse): string | null {
  return cleanEtag(okPropText(r, NS.dav, 'getetag'))
}

export function supportsSyncCollectionReport(r: DavResponse): boolean {
  const reports = okProp(r, NS.dav, 'supported-report-set')
  return (reports ? reports.children : []).some((sr) =>
    sr.children.some((rep) =>
      rep.children.some((x) => x.ns === NS.dav && x.name === 'sync-collection')
    )
  )
}

export function looksLikeEmail(v: string): boolean {
  return /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(v.trim())
}

export function looksLikeBareDomain(v: string): boolean {
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(v.trim())
}

/** Derive candidate URLs from a mail address or domain (RFC 6764 + provider table). */
export async function candidateUrlsForDomain(
  domain: string,
  resolver: DnsResolver = systemDns,
  service: 'caldav' | 'carddav' = 'caldav',
  providers: Record<string, string> = {}
): Promise<string[]> {
  const lower = domain.toLowerCase()
  const out: string[] = []
  const known = providers[lower]
  if (known) out.push(known)
  out.push(`https://${lower}/.well-known/${service}`)
  try {
    const srv = (await resolver.resolveSrv(`_${service}s._tcp.${lower}`))
      .slice()
      .sort((a, b) => a.priority - b.priority || b.weight - a.weight)[0]
    const srvHost = srv?.name?.replace(/\.$/, '').toLowerCase()
    // RFC 6764 §8: unsigned DNS must not silently redirect credentials to a
    // foreign host — only use SRV targets within the own domain,
    // otherwise the user must enter the server address manually.
    if (srvHost && (srvHost === lower || srvHost.endsWith(`.${lower}`))) {
      const host = srvHost
      const port = srv.port && srv.port !== 443 ? `:${srv.port}` : ''
      let path = `/.well-known/${service}`
      try {
        const txt = await resolver.resolveTxt(`_${service}s._tcp.${lower}`)
        for (const rec of txt) {
          const entry = rec.join('').match(/^path=(\/.*)$/)
          if (entry) path = entry[1]
        }
      } catch {
        // no TXT → default path
      }
      out.push(`https://${host}${port}${path}`)
    }
  } catch {
    // no SRV record
  }
  out.push(`https://${lower}/`)
  return [...new Set(out)]
}

export async function buildDiscoveryCandidates(
  input: string,
  opts: {
    service: 'caldav' | 'carddav'
    providers: Record<string, string>
    dns?: DnsResolver
    hints?: string[]
  }
): Promise<string[]> {
  const trimmed = input.trim()
  const candidates: string[] = []
  if (looksLikeEmail(trimmed)) {
    candidates.push(
      ...(await candidateUrlsForDomain(
        trimmed.split('@')[1],
        opts.dns,
        opts.service,
        opts.providers
      ))
    )
  } else if (looksLikeBareDomain(trimmed)) {
    candidates.push(
      ...(await candidateUrlsForDomain(trimmed, opts.dns, opts.service, opts.providers))
    )
  } else {
    const url = parseServerInput(trimmed)
    const path = url.pathname.replace(/\/+$/, '')
    if (path !== '') candidates.push(url.toString())
    candidates.push(`${url.origin}/.well-known/${opts.service}`)
    // Nextcloud/ownCloud/Baïkal without a working well-known
    candidates.push(`${url.origin}/remote.php/dav/`, `${url.origin}/dav.php/`)
    candidates.push(`${url.origin}/`)
  }
  const hints = (opts.hints ?? []).filter((h) => {
    try {
      parseServerInput(h)
      return true
    } catch {
      return false
    }
  })
  return [...new Set([...hints, ...candidates])]
}

export interface DiscoveryStart {
  base: string
  self: DavResponse
  principalUrl: string | null
  trusted: (url: string | null) => string | null
}

const IGNORED_DISCOVERY_STATUSES = new Set([404, 405, 403, 400, 501, 502, 503])

export async function probeDiscoveryStart(
  client: DavClient,
  startUrl: string,
  propfindBody: string
): Promise<DiscoveryStart | null> {
  // 1. Context: current-user-principal / home-set (Depth 0)
  const first = await client.propfind(startUrl, propfindBody, '0').catch((error) => {
    if (error instanceof DavHttpError && IGNORED_DISCOVERY_STATUSES.has(error.status)) {
      return null
    }
    throw error
  })
  if (!first) return null

  // Final URL (after redirects) as the base for relative hrefs
  const base = first.baseUrl
  const self = first.responses[0]
  if (!self) return null

  const anchor = new URL(base)
  // Hrefs to foreign hosts are ignored: a server must not redirect the credentials
  // to another provider.
  const trusted = (url: string | null): string | null => {
    if (!url) return null
    try {
      return isRelatedHost(anchor, new URL(url)) ? collectionUrl(url) : null
    } catch {
      return null
    }
  }

  let principalUrl: string | null = trusted(okPropUrl(self, NS.dav, 'current-user-principal', base))
  if (!principalUrl && childNames(okProp(self, NS.dav, 'resourcetype')).has('principal')) {
    principalUrl = trusted(self.url)
  }

  return { base, self, principalUrl, trusted }
}

export async function runDiscoveryLoop<T>(
  candidates: string[],
  client: DavClient,
  probe: (client: DavClient, candidate: string) => Promise<T | null>,
  notFoundMessage: string
): Promise<T> {
  let lastError: unknown = null
  for (const candidate of candidates) {
    try {
      const result = await probe(client, candidate)
      if (result) return result
    } catch (error) {
      if (error instanceof DavAuthError) throw error
      lastError = error
    }
  }
  if (lastError instanceof DavTransportError) throw lastError
  throw new DavError(notFoundMessage)
}

export function extractEtagEntries(responses: DavResponse[], baseUrl: string): EtagEntry[] {
  const out: EtagEntry[] = []
  for (const r of responses) {
    if (r.status !== null && r.status >= 400) continue
    if (sameCollection(r.url, baseUrl)) continue
    if (sameCollection(new URL(r.href, baseUrl).toString(), baseUrl)) continue
    const etag = propEtag(r)
    // PROPFIND fallback also returns non-resource children without ETag → skip
    if (!etag) continue
    out.push({ href: r.href, etag })
  }
  return out
}

export async function multigetResources<T>(opts: {
  client: DavClient
  collectionUrl: string
  hrefs: string[]
  batchSize: number
  buildBody: (batch: string[]) => string
  parseResponse: (r: DavResponse) => T | null
  splitOnTooLarge?: boolean
}): Promise<T[]> {
  const fetchBatch = async (batch: string[]): Promise<T[]> => {
    try {
      const ms = await opts.client.report(opts.collectionUrl, opts.buildBody(batch), '1')
      const items: T[] = []
      for (const r of ms.responses) {
        if (r.status !== null && r.status >= 400) continue
        const item = opts.parseResponse(r)
        if (item !== null) items.push(item)
      }
      return items
    } catch (error) {
      if (opts.splitOnTooLarge && error instanceof DavResponseTooLargeError) {
        if (batch.length === 1) return []
        const mid = Math.ceil(batch.length / 2)
        const [left, right] = await Promise.all([
          fetchBatch(batch.slice(0, mid)),
          fetchBatch(batch.slice(mid))
        ])
        return [...left, ...right]
      }
      throw error
    }
  }
  const batches: string[][] = []
  for (let i = 0; i < opts.hrefs.length; i += opts.batchSize) {
    batches.push(opts.hrefs.slice(i, i + opts.batchSize))
  }
  return (await mapConcurrent(batches, 3, fetchBatch)).flat()
}
