import { describe, it, expect, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const SCRIPT = resolve('scripts/update-feed.py')
// Parse with the YAML library electron-updater itself uses
const requireFromUpdater = createRequire(createRequire(import.meta.url).resolve('electron-updater'))
const yaml = requireFromUpdater('js-yaml') as { load: (text: string) => unknown }

let dir: string | null = null
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = null
})

function run(args: string[]): { status: number; stderr: string } {
  try {
    execFileSync('python3', ['-I', '-B', SCRIPT, ...args], { stdio: 'pipe' })
    return { status: 0, stderr: '' }
  } catch (error) {
    const e = error as { status: number; stderr: Buffer }
    return { status: e.status, stderr: e.stderr.toString() }
  }
}

describe('scripts/update-feed.py (latest-mac.yml)', () => {
  it('writes the feed electron-updater expects for the zip', () => {
    dir = mkdtempSync(join(tmpdir(), 'update-feed-'))
    const zip = join(dir, 'noctua-1.2.3-arm64-mac.zip')
    const bytes = Buffer.from('synthetic zip bytes')
    writeFileSync(zip, bytes)
    const out = join(dir, 'latest-mac.yml')
    expect(run(['--version', '1.2.3', '--zip', zip, '--out', out]).status).toBe(0)

    const sha512 = createHash('sha512').update(bytes).digest('base64')
    const feed = yaml.load(readFileSync(out, 'utf8')) as Record<string, unknown>
    expect(feed).toMatchObject({
      version: '1.2.3',
      files: [{ url: 'noctua-1.2.3-arm64-mac.zip', sha512, size: bytes.length }],
      path: 'noctua-1.2.3-arm64-mac.zip',
      sha512
    })
    expect(typeof feed.releaseDate).toBe('string')
    expect(new Date(feed.releaseDate as string).getTime()).not.toBeNaN()
  })

  it('refuses a bad version or file name', () => {
    dir = mkdtempSync(join(tmpdir(), 'update-feed-'))
    const zip = join(dir, 'noctua 1.zip')
    writeFileSync(zip, 'x')
    const out = join(dir, 'latest-mac.yml')
    expect(run(['--version', '1.2', '--zip', zip, '--out', out]).stderr).toMatch(/invalid version/)
    expect(run(['--version', '1.2.3', '--zip', zip, '--out', out]).stderr).toMatch(
      /unexpected zip file name/
    )
  })
})
