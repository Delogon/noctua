import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3-multiple-ciphers'
import * as openpgp from 'openpgp'
import { getSetting } from '../db'
import { isLocalOnly } from '../privacy'
import { keyserverHost } from '../org-policy'
import { encryptionKeyFor, keyAddresses, upsertPeerKey } from './keystore'

/**
 * Finding other people's public keys before sending. Order: keys already on
 * this device (Autocrypt, manual import), then the recipient's own domain via
 * WKD (Web Key Directory), then keys.openpgp.org (only returns keys whose
 * address the owner confirmed). Setting `pgp.keyLookup`:
 *   'wkd+keyserver' (default) | 'wkd' | 'off'.
 * Local only turns every lookup off — no automatic external requests.
 */

export const PGP_KEY_LOOKUP_KEY = 'pgp.keyLookup'
export type KeyLookupMode = 'wkd+keyserver' | 'wkd' | 'off'

/** The setting as chosen (Local only not applied). */
export function configuredKeyLookup(): KeyLookupMode {
  const value = getSetting(PGP_KEY_LOOKUP_KEY)
  return value === 'wkd' || value === 'off' ? value : 'wkd+keyserver'
}

/** What actually happens: Local only turns every lookup off. */
export function keyLookupMode(): KeyLookupMode {
  return isLocalOnly() ? 'off' : configuredKeyLookup()
}

const TIMEOUT_MS = 6000
const MAX_BYTES = 256 * 1024
/** A miss is not asked again for this long (per address, in memory). */
const MISS_TTL_MS = 6 * 60 * 60 * 1000

type FetchFn = (url: string, init: { signal: AbortSignal }) => Promise<Response>
const httpsFetch: FetchFn = (url, init) => fetch(url, { ...init, redirect: 'follow' })
let fetchImpl: FetchFn = httpsFetch
const misses = new Map<string, number>()

/** Tests only: replace the network and forget cached misses. */
export function setLookupFetchForTests(fn: FetchFn | null): void {
  fetchImpl = fn ?? httpsFetch
  misses.clear()
}

const ZBASE32 = 'ybndrfg8ejkmcpqxot1uwisza345h769'

/** z-base-32 (RFC 6189 alphabet) as WKD uses it for the hashed local part. */
export function zbase32(data: Buffer): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of data) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ZBASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ZBASE32[(value << (5 - bits)) & 31]
  return out
}

/** WKD URLs for an address: advanced method first, then direct (draft-koch-openpgp-webkey-service). */
export function wkdUrls(address: string): { advanced: string; direct: string } | null {
  const at = address.lastIndexOf('@')
  if (at <= 0) return null
  const local = address.slice(0, at)
  const domain = address.slice(at + 1).toLowerCase()
  if (!/^[a-z0-9.-]+$/.test(domain) || !domain.includes('.')) return null
  const hash = zbase32(createHash('sha1').update(local.toLowerCase(), 'utf8').digest())
  const l = encodeURIComponent(local)
  return {
    advanced: `https://openpgpkey.${domain}/.well-known/openpgpkey/${domain}/hu/${hash}?l=${l}`,
    direct: `https://${domain}/.well-known/openpgpkey/hu/${hash}?l=${l}`
  }
}

async function getBytes(url: string): Promise<Uint8Array | null> {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  // Redirects are followed, but never down to plain HTTP
  if (!res.ok || (res.url && !res.url.startsWith('https://'))) return null
  const length = Number(res.headers.get('content-length') ?? '0')
  if (length > MAX_BYTES) return null
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      let next = await reader.read()
      while (!next.done) {
        const value = next.value
        if (value) {
          total += value.byteLength
          if (total > MAX_BYTES) {
            await reader.cancel()
            return null
          }
          chunks.push(value)
        }
        next = await reader.read()
      }
    } finally {
      reader.releaseLock()
    }
    if (total === 0) return null
    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      out.set(chunk, offset)
      offset += chunk.byteLength
    }
    return out
  }
  const bytes = new Uint8Array(await res.arrayBuffer())
  return bytes.byteLength > 0 && bytes.byteLength <= MAX_BYTES ? bytes : null
}

async function keysFromBytes(bytes: Uint8Array): Promise<openpgp.PublicKey[]> {
  try {
    const text = new TextDecoder().decode(bytes)
    if (text.includes('-----BEGIN PGP PUBLIC KEY BLOCK-----')) {
      return (await openpgp.readKeys({ armoredKeys: text })).filter((k) => !k.isPrivate())
    }
    return (await openpgp.readKeys({ binaryKeys: new Uint8Array(bytes) })).filter(
      (k) => !k.isPrivate()
    )
  } catch {
    return []
  }
}

async function fromWkd(address: string): Promise<openpgp.PublicKey[]> {
  const urls = wkdUrls(address)
  if (!urls) return []
  let bytes: Uint8Array | null
  try {
    bytes = await getBytes(urls.advanced)
  } catch {
    // The openpgpkey subdomain does not exist (or is unreachable) → direct method
    try {
      bytes = await getBytes(urls.direct)
    } catch {
      return []
    }
  }
  return bytes ? keysFromBytes(bytes) : []
}

async function fromKeyserver(address: string): Promise<openpgp.PublicKey[]> {
  try {
    const bytes = await getBytes(
      `https://${keyserverHost()}/vks/v1/by-email/${encodeURIComponent(address)}`
    )
    return bytes ? keysFromBytes(bytes) : []
  } catch {
    return []
  }
}

const MAX_MISS_CACHE = 1024

function recordMiss(address: string, now: number): void {
  if (misses.size >= MAX_MISS_CACHE && !misses.has(address)) {
    for (const [key, at] of misses) {
      if (now - at >= MISS_TTL_MS) misses.delete(key)
    }
    if (misses.size >= MAX_MISS_CACHE) {
      const oldest = misses.keys().next().value
      if (oldest !== undefined) misses.delete(oldest)
    }
  }
  misses.set(address, now)
}

/**
 * Usable encryption key for an address: local first; with `lookup` the
 * network as configured. Found keys are stored (source wkd / keyserver) so
 * the next mail needs no request.
 */
export async function findRecipientKey(
  db: Database.Database,
  address: string,
  opts: { lookup: boolean }
): Promise<openpgp.PublicKey | null> {
  const lower = address.trim().toLowerCase()
  const local = await encryptionKeyFor(db, lower)
  if (local || !opts.lookup) return local
  const mode = keyLookupMode()
  if (mode === 'off') return null
  const missedAt = misses.get(lower)
  if (missedAt !== undefined && Date.now() - missedAt < MISS_TTL_MS) return null

  const sources: Array<['wkd' | 'keyserver', (a: string) => Promise<openpgp.PublicKey[]>]> = [
    ['wkd', fromWkd]
  ]
  if (mode === 'wkd+keyserver') sources.push(['keyserver', fromKeyserver])
  for (const [source, fetchKeys] of sources) {
    for (const key of await fetchKeys(lower)) {
      if (!keyAddresses(key).includes(lower)) continue
      const stored = await upsertPeerKey(db, { address: lower, key, source })
      if (stored) return encryptionKeyFor(db, lower)
    }
  }
  recordMiss(lower, Date.now())
  return null
}
