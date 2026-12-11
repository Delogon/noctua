import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BRANDS } from '../../src/main/mail/threat-signals'

/**
 * The demo seed, the dev harnesses and the e2e suite must only hold synthetic data:
 * every address and link points at a reserved domain (RFC 2606/6761), and no sender
 * carries the name of a real company.
 */

const ROOT = join(__dirname, '..', '..')
const SOURCES = ['src/main/dev', 'e2e']

/** Hosts that are not reserved but are XML namespaces, never contacted. */
const NAMESPACE_HOSTS = new Set(['calendarserver.org', 'www.w3.org'])

/** Real companies that are not in the phishing brand list but must not appear either. */
const EXTRA_BRANDS = [
  'github',
  'gitlab',
  'google',
  'microsoft',
  'outlook',
  'gmx',
  'proton',
  'slack'
]

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path)
    return /\.(ts|mjs|md)$/.test(name) ? [path] : []
  })
}

function isReserved(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '')
  return (
    /\.(example|test|invalid|localhost)$/.test(h) ||
    /(^|\.)example\.(com|net|org)$/.test(h) ||
    h === 'localhost' ||
    /^127\.\d+\.\d+\.\d+$/.test(h)
  )
}

const sources = SOURCES.flatMap((dir) => files(join(ROOT, dir))).map((path) => ({
  file: relative(ROOT, path),
  text: readFileSync(path, 'utf8')
}))

describe('test and demo data is synthetic', () => {
  it('covers the seed and the e2e suite', () => {
    expect(sources.some((s) => s.file.endsWith('demo-seed.ts'))).toBe(true)
    expect(sources.some((s) => s.file.startsWith('e2e'))).toBe(true)
  })

  it('uses only reserved domains in addresses and links', () => {
    const real: string[] = []
    for (const { file, text } of sources) {
      const hosts = [
        ...[...text.matchAll(/\bhttps?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]),
        ...[...text.matchAll(/[\w.+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)].map((m) => m[1])
      ]
      for (const host of hosts) {
        if (!isReserved(host) && !NAMESPACE_HOSTS.has(host)) real.push(`${file}: ${host}`)
      }
    }
    expect(real).toEqual([])
  })

  it('names no real company as a sender', () => {
    const brands = [...Object.keys(BRANDS), ...EXTRA_BRANDS]
    const found: string[] = []
    for (const { file, text } of sources) {
      // ['Display Name', 'addr@…'] tuples and "Display Name <addr@…>" headers
      const names = [
        ...[...text.matchAll(/\[\s*'([^']{2,60})',\s*'[^'\s]+@[^'\s]+'\s*\]/g)].map((m) => m[1]),
        ...[...text.matchAll(/['"`]([^'"`<>\n]{2,60}) <[^>\s]+@[^>\s]+>/g)].map((m) => m[1])
      ]
      for (const name of names) {
        const words = name.toLowerCase().split(/[^a-z0-9]+/)
        const brand = brands.find((b) => words.includes(b))
        if (brand) found.push(`${file}: "${name}" (${brand})`)
      }
    }
    expect(found).toEqual([])
  })
})
