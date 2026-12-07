import { readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, relative, sep } from 'node:path'

/**
 * Only these NOCTUA_* environment variables are permitted inside an isolated
 * perf-smoke run. Any inherited credential/test env vars (e.g.
 * NOCTUA_SEED_GMAIL_USER/PASS, NOCTUA_SEED_OPENROUTER_KEY, NOCTUA_TEST_SELF_SEND)
 * are scrubbed by the launcher and rejected before openDb() / Keychain access.
 */
export const PERF_SMOKE_ALLOWED_NOCTUA_ENV = new Set([
  'NOCTUA_DEV',
  'NOCTUA_DEMO_SEED',
  'NOCTUA_DEMO_LANG',
  'NOCTUA_DEMO_LOCAL_ONLY',
  'NOCTUA_PERF_SMOKE',
  'NOCTUA_PERF_SMOKE_USER_DATA_DIR',
  'NOCTUA_PERF_SMOKE_OUT',
  'NOCTUA_PERF_SMOKE_RECOVERY_MS',
  'NOCTUA_PERF_SMOKE_THREADS',
  'NOCTUA_PERF_STARTUP_WORKLOAD_MS',
  'NOCTUA_PERF_SMOKE_CONTENTION',
  'NOCTUA_PERF_SMOKE_CONTENTION_SCENARIO',
  'NOCTUA_PERF_SMOKE_CONTENTION_ROUNDS',
  'NOCTUA_PERF_SMOKE_CONTENTION_MESSAGES',
  'NOCTUA_PERF_SMOKE_CONTENTION_TRIAGE_MS',
  'NOCTUA_PERF_SMOKE_CONTENTION_EMBED_MS',
  'NOCTUA_PERF_SMOKE_CONTENTION_INGEST_MS',
  'NOCTUA_PERF_SMOKE_CONTENTION_INGEST_BATCH',
  'NOCTUA_PERF_SMOKE_CONTENTION_SETTLE_MS',
  'NOCTUA_PERF_SMOKE_CONTENTION_REAL',
  'NOCTUA_PERF_SMOKE_CONTENTION_MODEL_CACHE_DIR'
])

export interface PerfSmokeIsolationInput {
  env: Record<string, string | undefined>
  actualUserDataDir: string
  platform: NodeJS.Platform
  hasMockKeychain: boolean
}

/**
 * Verifies BEFORE openDb() / Keychain / seedFromEnv() that an isolated
 * perf-smoke launch is strictly bound to its scratch userData directory,
 * synthetic demo mode, scrubbed NOCTUA_* env, and mock keychain on macOS.
 */
export function assertPerfSmokeIsolation(input: PerfSmokeIsolationInput): void {
  if (input.env.NOCTUA_DEMO_SEED !== '1') {
    throw new Error('perf-smoke requires NOCTUA_DEMO_SEED=1 (synthetic demo data only)')
  }
  const contention = input.env.NOCTUA_PERF_SMOKE_CONTENTION === '1'
  if (contention && input.env.NOCTUA_DEMO_LOCAL_ONLY !== '1') {
    throw new Error('perf-smoke contention requires NOCTUA_DEMO_LOCAL_ONLY=1')
  }
  if (input.env.ELECTRON_RENDERER_URL !== undefined) {
    throw new Error('perf-smoke requires the built renderer (ELECTRON_RENDERER_URL must be unset)')
  }

  const unexpectedNoctuaKeys = Object.keys(input.env).filter(
    (key) => key.startsWith('NOCTUA_') && !PERF_SMOKE_ALLOWED_NOCTUA_ENV.has(key)
  )
  if (unexpectedNoctuaKeys.length > 0) {
    throw new Error(
      `perf-smoke refused unexpected inherited NOCTUA_* env vars: ${unexpectedNoctuaKeys.sort().join(', ')}`
    )
  }

  const expectedDir = input.env.NOCTUA_PERF_SMOKE_USER_DATA_DIR
  if (!expectedDir || !isAbsolute(expectedDir)) {
    throw new Error('perf-smoke requires an absolute NOCTUA_PERF_SMOKE_USER_DATA_DIR')
  }
  if (!input.actualUserDataDir || !isAbsolute(input.actualUserDataDir)) {
    throw new Error('perf-smoke could not resolve an absolute Electron userData path')
  }

  const expectedCanonical = realpathSync(expectedDir)
  const actualCanonical = realpathSync(input.actualUserDataDir)
  if (actualCanonical !== expectedCanonical) {
    throw new Error(
      `perf-smoke userData mismatch: Electron resolved "${actualCanonical}", expected scratch profile "${expectedCanonical}"`
    )
  }
  const scratchRelative = relative(realpathSync(tmpdir()), actualCanonical)
  if (
    !scratchRelative ||
    scratchRelative === '..' ||
    scratchRelative.startsWith(`..${sep}`) ||
    isAbsolute(scratchRelative)
  ) {
    throw new Error('perf-smoke userData must be a child of the system temp directory')
  }
  if (contention && readdirSync(actualCanonical).some((name) => /^noctua\.(sqlite|dbkey)/i.test(name))) {
    throw new Error('perf-smoke contention requires a fresh scratch profile')
  }

  if (input.platform === 'darwin' && !input.hasMockKeychain) {
    throw new Error('perf-smoke on macOS requires --use-mock-keychain (no real Keychain access)')
  }
}

/** Scrubs inherited NOCTUA_* and ELECTRON_RENDERER_URL vars from an env object. */
export function buildScrubbedSmokeEnv(
  baseEnv: Record<string, string | undefined>,
  smokeVars: Record<string, string>
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const key of Object.keys(baseEnv)) {
    if (key.startsWith('NOCTUA_')) continue
    if (key === 'ELECTRON_RENDERER_URL') continue
    const value = baseEnv[key]
    if (value !== undefined) out[key] = value
  }
  return { ...out, ...smokeVars }
}
