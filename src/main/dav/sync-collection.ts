import { DavClient, DavError, DavHttpError } from './client'
import { propEtag, sameCollection, XML_HEAD, type EtagEntry } from './discovery'
import type { Multistatus } from './multistatus'
import { escapeXml } from './xml'

export const DEFAULT_MAX_SYNC_PAGES = 50

export class SyncTokenInvalidError extends DavError {
  constructor() {
    super('Sync-Token ungültig — vollständiger Neuabgleich nötig')
    this.name = 'SyncTokenInvalidError'
  }
}

export interface SyncCollectionResult {
  changed: EtagEntry[]
  removed: string[]
  syncToken: string | null
  /** Server truncated (507): request again with the new token */
  truncated: boolean
}

export interface CollectedChanges {
  mode: 'full' | 'delta'
  entries: Map<string, string | null>
  removed: Set<string>
  syncToken: string | null
}

function syncBody(token: string | null): string {
  const t = token ? `<d:sync-token>${escapeXml(token)}</d:sync-token>` : '<d:sync-token/>'
  return `${XML_HEAD}<d:sync-collection xmlns:d="DAV:">${t}<d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`
}

/**
 * sync-collection (RFC 6578). `token = null` → initial sync (all members).
 * Invalid token (403/409 valid-sync-token) → SyncTokenInvalidError.
 */
export async function syncCollection(
  client: DavClient,
  collectionUrl: string,
  token: string | null
): Promise<SyncCollectionResult> {
  let ms: Multistatus
  try {
    ms = await client.report(collectionUrl, syncBody(token), '0')
  } catch (error) {
    if (
      error instanceof DavHttpError &&
      (error.davError === 'valid-sync-token' ||
        error.status === 409 ||
        (error.status === 403 && token !== null) ||
        (error.status === 400 && token !== null))
    ) {
      throw new SyncTokenInvalidError()
    }
    throw error
  }
  const changed: EtagEntry[] = []
  const removed: string[] = []
  let truncated = false
  for (const r of ms.responses) {
    const isSelf = sameCollection(new URL(r.href, collectionUrl).toString(), collectionUrl)
    if (r.status === 507) {
      // RFC 6578 §3.6: result truncated, the token covers what was delivered so far
      if (isSelf) truncated = true
      continue
    }
    if (isSelf) continue
    if (r.status === 404) {
      removed.push(r.href)
      continue
    }
    if (r.status !== null && r.status >= 400) continue
    const etag = propEtag(r)
    // An entry without Etag (e.g. a sub-collection) is not a syncable object
    if (etag === null && r.propstats.some((p) => p.status === 404)) continue
    changed.push({ href: r.href, etag })
  }
  return { changed, removed, syncToken: ms.syncToken, truncated }
}

export async function collectCollectionChanges(opts: {
  client: DavClient
  collectionUrl: string
  supportsSync: boolean
  syncToken: string | null
  maxPages?: number
  onSyncUnsupported: () => void
  queryEtagsFallback: () => Promise<EtagEntry[]>
}): Promise<CollectedChanges> {
  const maxPages = opts.maxPages ?? DEFAULT_MAX_SYNC_PAGES
  if (opts.supportsSync) {
    let token = opts.syncToken
    for (let attempt = 0; attempt < 2; attempt++) {
      const entries = new Map<string, string | null>()
      const removed = new Set<string>()
      const mode: 'full' | 'delta' = token ? 'delta' : 'full'
      try {
        for (let page = 0; page < maxPages; page++) {
          const res = await syncCollection(opts.client, opts.collectionUrl, token)
          for (const e of res.changed) {
            entries.set(e.href, e.etag)
            removed.delete(e.href)
          }
          for (const href of res.removed) {
            removed.add(href)
            entries.delete(href)
          }
          if (res.syncToken) token = res.syncToken
          if (!res.truncated) return { mode, entries, removed, syncToken: token }
        }
        // Too many pages: reconcile cleanly via ETag
        break
      } catch (error) {
        if (error instanceof SyncTokenInvalidError && opts.syncToken && attempt === 0) {
          token = null // Token invalid → full resync
          continue
        }
        if (
          error instanceof DavHttpError &&
          [400, 403, 404, 405, 415, 501].includes(error.status)
        ) {
          // Server cannot do sync-collection: switch to ETag reconciliation permanently
          opts.onSyncUnsupported()
          break
        }
        throw error
      }
    }
  }
  const list = await opts.queryEtagsFallback()
  return {
    mode: 'full',
    entries: new Map<string, string | null>(list.map((e) => [e.href, e.etag])),
    removed: new Set(),
    syncToken: null
  }
}

export function isCollectionUnchanged(
  remote: { ctag: string | null; syncToken: string | null },
  local: { ctag: string | null; sync_token: string | null }
): boolean {
  return (
    (remote.ctag !== null && remote.ctag === local.ctag) ||
    (remote.ctag === null && remote.syncToken !== null && remote.syncToken === local.sync_token)
  )
}

export function lastUrlSegment(url: string, fallback: string): string {
  const parts = new URL(url).pathname.split('/').filter(Boolean)
  return decodeURIComponent(parts[parts.length - 1] ?? fallback)
}
