#!/usr/bin/env node
/**
 * Isolated synthetic foreground observability smoke / repro runner.
 *
 * Launches the built Electron app against a throwaway --user-data-dir with:
 * - all inherited NOCTUA_* and ELECTRON_RENDERER_URL env vars scrubbed
 * - deliberate synthetic smoke config only (NOCTUA_DEV=1, NOCTUA_DEMO_SEED=1)
 * - pre-openDb() verification that app.getPath('userData') equals the scratch dir
 * - --use-mock-keychain on macOS (zero real Keychain or installed profile access)
 *
 * Usage:
 *   node scripts/perf-smoke.mjs [--out /path/to/summary.json]
 *          [--recovery-ms 90000] [--workload-ms 0]
 *          [--user-data-dir /scratch/dir] [--local-only]
 *
 * --recovery-ms   Synthetic post-start recovery window sampled after the first
 *                 actionable inbox paint (default 90000 = the 0–90 s window).
 * --workload-ms   Optional dev-only synthetic main-thread workload used to
 *                 demonstrate background-start staging (default 0 = off).
 * --threads       Extra synthetic inbox rows seeded into the scratch profile
 *                 (default 0 = the plain demo mailbox). Use 300 to measure a
 *                 mailbox of the size the renderer really lists.
 * --user-data-dir Reuse one scratch profile across runs (second launch then
 *                 exercises an existing, already migrated DB). Still isolated:
 *                 the directory must be a temp scratch dir, never a real profile.
 * --local-only    Start with "Local only" on (no external provider calls).
 *
 * Integrated foreground + background contention run (one isolated launch per
 * scenario; scripts/perf-contention.mjs runs the whole matrix and aggregates):
 *   --scenario idle|triage|embed|ai|sync_ai
 *                 idle = no background AI; triage = loopback text-model mock
 *                 through the production AiQueue; embed = stub embedding batches
 *                 through the production EmbeddingIndexer; ai = both; sync_ai =
 *                 both plus a replayed sync burst (production ingest + push path).
 *                 Always launched with "Local only" on (no download is possible)
 *                 and without the idle recovery window.
 *   --rounds N            action-script rounds per launch (default 6)
 *   --messages N          synthetic inbox messages with full bodies (default 1500)
 *   --triage-ms MS        service time of the loopback text-model mock (default 300)
 *   --embed-ms MS         service time of one stub embedding batch (default 500)
 *   --ingest-ms MS        interval of the replayed sync bursts (default 2000)
 *   --ingest-batch N      messages per replayed burst (default 3)
 *   --settle-ms MS        settle time after the seeded inbox painted (default 1500)
 *   --real-model DIR      opt-in real local-model route: the production ONNX
 *                         embedding worker reads only this offline cache (absolute
 *                         path, never an installed Noctua profile). Without a
 *                         cached model the launch reports `unavailable` (exit 3).
 *
 * Prerequisite:
 *   ./node_modules/.bin/electron-vite build
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildScrubbedSmokeEnv } from './perf-smoke-env.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const mainEntry = join(root, 'out', 'main', 'index.js')
if (!existsSync(mainEntry)) {
  console.error(
    '[perf-smoke] Missing out/main/index.js — run `./node_modules/.bin/electron-vite build` first.'
  )
  process.exit(2)
}

const require = createRequire(import.meta.url)
const electronBinary = require('electron')
if (typeof electronBinary !== 'string') {
  console.error('[perf-smoke] Could not resolve Electron binary path.')
  process.exit(2)
}

let outPath = ''
let recoveryMs = Number(process.env.NOCTUA_PERF_SMOKE_RECOVERY_MS ?? 90_000)
let workloadMs = Number(process.env.NOCTUA_PERF_STARTUP_WORKLOAD_MS ?? 0)
let threads = Number(process.env.NOCTUA_PERF_SMOKE_THREADS ?? 0)
let reuseDir = ''
let localOnly = false
// Contention knobs also listed in the app's pre-DB smoke guard.
const contention = {
  scenario: '',
  rounds: 6,
  messages: 1500,
  triageMs: 300,
  embedMs: 500,
  ingestMs: 2000,
  ingestBatch: 3,
  settleMs: 1500,
  realModel: ''
}
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === '--out' && process.argv[i + 1]) {
    outPath = resolve(process.argv[i + 1])
    i += 1
  } else if (process.argv[i] === '--recovery-ms' && process.argv[i + 1]) {
    recoveryMs = Number(process.argv[i + 1])
    i += 1
  } else if (process.argv[i] === '--workload-ms' && process.argv[i + 1]) {
    workloadMs = Number(process.argv[i + 1])
    i += 1
  } else if (process.argv[i] === '--threads' && process.argv[i + 1]) {
    threads = Number(process.argv[i + 1])
    i += 1
  } else if (process.argv[i] === '--user-data-dir' && process.argv[i + 1]) {
    reuseDir = resolve(process.argv[i + 1])
    i += 1
  } else if (process.argv[i] === '--local-only') {
    localOnly = true
  } else if (process.argv[i] === '--scenario' && process.argv[i + 1]) {
    contention.scenario = process.argv[i + 1]
    i += 1
  } else if (process.argv[i] === '--rounds' && process.argv[i + 1]) {
    contention.rounds = Number(process.argv[i + 1])
    i += 1
  } else if (process.argv[i] === '--messages' && process.argv[i + 1]) {
    contention.messages = Number(process.argv[i + 1])
    i += 1
  } else if (process.argv[i] === '--triage-ms' && process.argv[i + 1]) {
    contention.triageMs = Number(process.argv[i + 1])
    i += 1
  } else if (process.argv[i] === '--embed-ms' && process.argv[i + 1]) {
    contention.embedMs = Number(process.argv[i + 1])
    i += 1
  } else if (process.argv[i] === '--ingest-ms' && process.argv[i + 1]) {
    contention.ingestMs = Number(process.argv[i + 1])
    i += 1
  } else if (process.argv[i] === '--ingest-batch' && process.argv[i + 1]) {
    contention.ingestBatch = Number(process.argv[i + 1])
    i += 1
  } else if (process.argv[i] === '--settle-ms' && process.argv[i + 1]) {
    contention.settleMs = Number(process.argv[i + 1])
    i += 1
  } else if (process.argv[i] === '--real-model' && process.argv[i + 1]) {
    contention.realModel = resolve(process.argv[i + 1])
    i += 1
  }
}

const inContentionMode = contention.scenario !== ''
if (inContentionMode) {
  if (reuseDir) {
    console.error('[perf-smoke] Contention needs a fresh scratch profile for each launch.')
    process.exit(2)
  }
  if (contention.realModel && contention.scenario !== 'embed') {
    console.error('[perf-smoke] --real-model requires the embedding-only scenario.')
    process.exit(2)
  }
  // The contention launch is always Local only: no download, no update check,
  // no model catalog — the embedding stub or the verified offline cache is all
  // the indexer may ever use.
  localOnly = true
  recoveryMs = 0
  workloadMs = 0
  threads = 0
}

const timeoutMs = Number(
  process.env.NOCTUA_PERF_SMOKE_TIMEOUT_MS ||
    (inContentionMode ? 35_000 + Math.max(6, Math.min(20, contention.rounds || 6)) * 10_000 : 45_000)
)
// Scratch profile only: a fresh temp dir, or a reused temp dir the caller owns
// (second launch then runs against an existing, already migrated DB).
const scratchRoot = realpathSync(tmpdir())
const ownsUserDataDir = !reuseDir
let userDataDir
if (reuseDir) {
  const scratchPrefix = scratchRoot + sep
  let scratchParent = dirname(reuseDir)
  while (!existsSync(scratchParent) && scratchParent !== dirname(scratchParent)) {
    scratchParent = dirname(scratchParent)
  }
  const canonicalParent = realpathSync(scratchParent)
  if (canonicalParent !== scratchRoot && !canonicalParent.startsWith(scratchPrefix)) {
    console.error(`[perf-smoke] --user-data-dir must live inside ${scratchRoot} (scratch only)`)
    process.exit(2)
  }
  mkdirSync(reuseDir, { recursive: true })
  const canonical = realpathSync(reuseDir)
  if (!canonical.startsWith(scratchRoot + sep) || canonical === scratchRoot) {
    console.error(`[perf-smoke] --user-data-dir must live inside ${scratchRoot} (scratch only)`)
    process.exit(2)
  }
  userDataDir = canonical
} else {
  userDataDir = realpathSync(mkdtempSync(join(scratchRoot, 'noctua-perf-smoke-')))
}

// Inherit only OS, session and locale settings needed to launch Electron.
// Credentials, dev seeding/self-test flags and renderer overrides stay out.
const env = buildScrubbedSmokeEnv(process.env)
env.NOCTUA_DEV = '1'
env.NOCTUA_DEMO_SEED = '1'
env.NOCTUA_DEMO_LANG = 'en'
if (localOnly) env.NOCTUA_DEMO_LOCAL_ONLY = '1'
env.NOCTUA_PERF_SMOKE = '1'
env.NOCTUA_PERF_SMOKE_USER_DATA_DIR = userDataDir
env.NOCTUA_PERF_SMOKE_RECOVERY_MS = String(recoveryMs)
env.NOCTUA_PERF_STARTUP_WORKLOAD_MS = String(workloadMs)
env.NOCTUA_PERF_SMOKE_THREADS = String(threads)
if (outPath) env.NOCTUA_PERF_SMOKE_OUT = outPath
if (inContentionMode) {
  env.NOCTUA_PERF_SMOKE_CONTENTION = '1'
  env.NOCTUA_PERF_SMOKE_CONTENTION_SCENARIO = contention.scenario
  env.NOCTUA_PERF_SMOKE_CONTENTION_ROUNDS = String(contention.rounds)
  env.NOCTUA_PERF_SMOKE_CONTENTION_MESSAGES = String(contention.messages)
  env.NOCTUA_PERF_SMOKE_CONTENTION_TRIAGE_MS = String(contention.triageMs)
  env.NOCTUA_PERF_SMOKE_CONTENTION_EMBED_MS = String(contention.embedMs)
  env.NOCTUA_PERF_SMOKE_CONTENTION_INGEST_MS = String(contention.ingestMs)
  env.NOCTUA_PERF_SMOKE_CONTENTION_INGEST_BATCH = String(contention.ingestBatch)
  env.NOCTUA_PERF_SMOKE_CONTENTION_SETTLE_MS = String(contention.settleMs)
  if (contention.realModel) {
    // The app validates the cache and writes a labelled unavailable report
    // before loading a model when the supplied files cannot be used.
    env.NOCTUA_PERF_SMOKE_CONTENTION_REAL = 'production_onnx'
    env.NOCTUA_PERF_SMOKE_CONTENTION_MODEL_CACHE_DIR = contention.realModel
  }
}

const args = [root, `--user-data-dir=${userDataDir}`]
if (process.platform === 'darwin') {
  args.push('--use-mock-keychain')
} else if (process.platform === 'linux') {
  args.push('--password-store=basic')
}

const child = spawn(electronBinary, args, {
  cwd: root,
  stdio: 'inherit',
  env
})

let timedOut = false
let forceKillTimer
const timer = setTimeout(() => {
  timedOut = true
  console.error(`[perf-smoke] Timed out after ${timeoutMs} ms`)
  child.kill('SIGTERM')
  forceKillTimer = setTimeout(() => child.kill('SIGKILL'), 3_000)
}, timeoutMs)

child.on('exit', (code, signal) => {
  clearTimeout(timer)
  clearTimeout(forceKillTimer)
  if (ownsUserDataDir) rmSync(userDataDir, { recursive: true, force: true })
  if (timedOut) process.exit(124)
  if (signal) process.exit(1)
  process.exit(code ?? 1)
})
child.on('error', (error) => {
  clearTimeout(timer)
  if (ownsUserDataDir) rmSync(userDataDir, { recursive: true, force: true })
  console.error('[perf-smoke] Could not launch Electron:', error.message)
  process.exit(1)
})
