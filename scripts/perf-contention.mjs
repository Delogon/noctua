#!/usr/bin/env node
/**
 * Integrated foreground + background contention matrix (isolated, synthetic).
 *
 * Runs the SAME real input script in one isolated Electron launch per scenario
 * and aggregates idle-vs-active deltas:
 *
 *   idle     no background AI (baseline)
 *   triage   production AiQueue against a loopback chat mock
 *   embed    production EmbeddingIndexer against a stub embedding backend
 *   ai       both
 *   sync_ai  both plus replayed sync bursts (production ingest + push path)
 *
 * Every launch goes through scripts/perf-smoke.mjs --scenario <name>: throwaway
 * --user-data-dir, scrubbed NOCTUA_* / ELECTRON_RENDERER_URL env, pre-openDb()
 * scratch-path guard, --use-mock-keychain on macOS, always Local only (no
 * download possible). Nothing here reads or touches an installed profile.
 *
 * Usage:
 *   node scripts/perf-contention.mjs [--scenarios idle,triage,embed,ai,sync_ai]
 *        [--repeats 3] [--out <dir>] [--label <text>] [--real-model <offline cache dir>]
 *        [--rounds N] [--messages N] [--triage-ms MS] [--embed-ms MS]
 *        [--ingest-ms MS] [--ingest-batch N] [--settle-ms MS]
 *
 * --real-model is the separate opt-in real local-model route (production ONNX
 * embedding worker, verified offline cache, never an installed profile). It
 * adds a separate embedding-only launch per repeat, after all mock launches.
 * A missing cache produces a labelled `unavailable` result (exit 3).
 *
 * Prerequisite: ./node_modules/.bin/electron-vite build
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { aggregateLaunches, CONTENTION_SCENARIOS, launchEntry, renderMarkdown } from './perf-contention-lib.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const mainEntry = join(root, 'out', 'main', 'index.js')
if (!existsSync(mainEntry)) {
  console.error(
    '[perf-contention] Missing out/main/index.js — run `./node_modules/.bin/electron-vite build` first.'
  )
  process.exit(2)
}

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}
const scenarios = String(option('--scenarios', CONTENTION_SCENARIOS.join(',')))
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
const repeats = Math.max(1, Math.floor(Number(option('--repeats', '3')) || 3))
const outDir = resolve(option('--out', join(root, 'test', 'local', 'out', `contention-${Date.now()}`)))
const label = option('--label', '')
const realModel = option('--real-model', null)
const cooldownMs = Math.max(0, Number(option('--cooldown-ms', '3000')) || 0)
const passthrough = []
for (const flag of [
  '--rounds',
  '--messages',
  '--triage-ms',
  '--embed-ms',
  '--ingest-ms',
  '--ingest-batch',
  '--settle-ms'
]) {
  const value = option(flag, null)
  if (value !== null) passthrough.push(flag, value)
}
for (const s of scenarios) {
  if (!CONTENTION_SCENARIOS.includes(s)) {
    console.error(`[perf-contention] Unknown scenario "${s}" (expected ${CONTENTION_SCENARIOS.join(' | ')})`)
    process.exit(2)
  }
}
if (!scenarios.includes('idle')) {
  console.error('[perf-contention] The idle baseline scenario is required (it is the delta reference).')
  process.exit(2)
}

mkdirSync(join(outDir, 'launches'), { recursive: true })
if (readdirSync(join(outDir, 'launches')).length > 0) {
  console.error('[perf-contention] Choose a new --out directory to preserve the previous launches.')
  process.exit(2)
}
const startedAt = new Date()
const launches = []
for (let repeat = 1; repeat <= repeats; repeat++) {
  // Rotate the order so thermal/background drift does not always hit the same scenario.
  const order = scenarios.map((_, i) => scenarios[(i + repeat - 1) % scenarios.length])
  for (const scenario of order) launches.push({ base: `${scenario}-${repeat}`, scenario, modelArgs: [] })
}
if (realModel) {
  for (let repeat = 1; repeat <= repeats; repeat++) {
    launches.push({ base: `embed-real-${repeat}`, scenario: 'embed', modelArgs: ['--real-model', realModel] })
  }
}
console.log(
  `[perf-contention] ${launches.length} launches → ${outDir}${label ? ` (label: ${label})` : ''}`
)

const entries = []
for (const [index, { base, scenario, modelArgs }] of launches.entries()) {
  const outPath = join(outDir, 'launches', `${base}.json`)
  const logPath = join(outDir, 'launches', `${base}.log`)
  process.stdout.write(`[${index + 1}/${launches.length}] ${base} … `)
  const started = Date.now()
  const result = spawnSync(
    process.execPath,
    [
      join(root, 'scripts', 'perf-smoke.mjs'),
      '--scenario', scenario, '--out', outPath,
      ...passthrough, ...modelArgs
    ],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  )
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  writeFileSync(logPath, output, { mode: 0o600 })
  let report = null
  try {
    report = JSON.parse(readFileSync(outPath, 'utf8'))
  } catch {
    // Missing or unreadable report → stays null, launchEntry records it as
    // "missing" below.
  }
  const entry = launchEntry(base, report, result.status ?? result.signal ?? null, scenario)
  entries.push(entry)
  console.log(
    `${entry.status}${entry.reason ? ` (${entry.reason})` : ''} in ${((Date.now() - started) / 1000).toFixed(1)} s, exit ${entry.exitCode}`
  )
  if (entry.status !== 'completed') {
    const tail = output
      .split('\n')
      .filter((line) => line.includes('[contention]') || line.includes('[perf-smoke]'))
      .slice(-5)
      .join('\n')
    if (tail) console.log(`    ${tail.replace(/\n/g, '\n    ')}`)
  }
  if (cooldownMs > 0 && index < launches.length - 1) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, cooldownMs)
  }
}

const agg = aggregateLaunches(entries)
const summary = {
  format: 'noctua-foreground-contention-run/1',
  label,
  startedAt: startedAt.toISOString(),
  finishedAt: new Date().toISOString(),
  scenarios,
  repeats,
  realModelRequested: realModel !== null,
  outDir,
  launchCount: agg.launchCount,
  completedLaunches: agg.completedLaunches,
  failedLaunches: agg.failedLaunches,
  launchFiles: readdirSync(join(outDir, 'launches')).filter((f) => f.endsWith('.json')).sort()
}
writeFileSync(join(outDir, 'report.json'), JSON.stringify({ ...summary, aggregate: agg }, null, 2), {
  mode: 0o600
})
const markdown = renderMarkdown(agg, { generatedAt: summary.finishedAt })
writeFileSync(join(outDir, 'REPORT.md'), `<!-- ${label ? `label: ${label} · ` : ''}source: synthetic isolated Electron launches only -->\n${markdown}`)

console.log('')
console.log(markdown)
console.log(`[perf-contention] Report: ${join(outDir, 'REPORT.md')}`)
// A run counts as measured when the baseline and at least one active scenario
// completed; everything else is reported above, never hidden.
const activeDone = agg.comparisons.some((c) => c.launches.active > 0)
process.exit(agg.completedLaunches > 0 && activeDone ? 0 : 1)
