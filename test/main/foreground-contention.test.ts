import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CONTENTION_SCENARIOS,
  contentionConfigFromEnv,
  dist,
  labelsFor,
  loopbackDelta,
  MIN_SAMPLES_P50_P95,
  MIN_SAMPLES_P99,
  parseScenario,
  scenarioSpec,
  sufficientSamples,
  summarizeResources,
  type ResourceSample
} from '@main/dev/foreground-contention'
import { assertPerfSmokeIsolation } from '@main/dev/perf-smoke-guard'
import { buildScrubbedSmokeEnv } from '../../scripts/perf-smoke-env.mjs'
import {
  aggregateLaunches,
  compareScenarios,
  dist as distLib,
  launchEntry,
  percentile,
  poolScenario,
  renderMarkdown
} from '../../scripts/perf-contention-lib.mjs'

const scratchDirs: string[] = []
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'noctua-contention-test-'))
  scratchDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('foreground contention harness: scenarios and labels', () => {
  it('parses known scenarios strictly', () => {
    for (const s of CONTENTION_SCENARIOS) expect(parseScenario(s)).toBe(s)
    expect(parseScenario(' triage ')).toBe('triage')
    expect(() => parseScenario('bogus')).toThrow(/Unknown NOCTUA_PERF_SMOKE_CONTENTION_SCENARIO/)
    expect(() => parseScenario(undefined)).toThrow()
  })

  it('labels every launch with explicit idle/load and mock/real markers', () => {
    expect(labelsFor(scenarioSpec('idle'), null)).toEqual({
      scenario: 'idle',
      background: 'idle',
      model: 'none',
      triage: 'none',
      embedding: 'none',
      sync: 'none'
    })
    expect(labelsFor(scenarioSpec('triage'), null)).toMatchObject({
      background: 'load',
      model: 'mock',
      triage: 'loopback_chat_mock',
      embedding: 'none'
    })
    expect(labelsFor(scenarioSpec('embed'), 'in_process_stub')).toMatchObject({
      model: 'mock',
      embedding: 'in_process_stub',
      triage: 'none'
    })
    expect(labelsFor(scenarioSpec('embed'), 'production_onnx_worker')).toMatchObject({
      model: 'real',
      embedding: 'production_onnx_worker'
    })
    expect(labelsFor(scenarioSpec('sync_ai'), 'in_process_stub')).toMatchObject({
      background: 'load',
      sync: 'ingest_replay',
      triage: 'loopback_chat_mock',
      embedding: 'in_process_stub'
    })
  })

  it('reads the config from the guard-accepted namespace with clamps', () => {
    const config = contentionConfigFromEnv({
      NOCTUA_PERF_SMOKE_CONTENTION_SCENARIO: 'sync_ai',
      NOCTUA_PERF_SMOKE_CONTENTION_ROUNDS: '99',
      NOCTUA_PERF_SMOKE_CONTENTION_MESSAGES: '1',
      NOCTUA_PERF_SMOKE_CONTENTION_TRIAGE_MS: '-5',
      NOCTUA_PERF_SMOKE_CONTENTION_REAL: 'production_onnx',
      NOCTUA_PERF_SMOKE_CONTENTION_MODEL_CACHE_DIR: ' /tmp/cache '
    })
    expect(config).toMatchObject({
      scenario: 'sync_ai',
      rounds: 20,
      messages: 50,
      triageMs: 0,
      embedMs: 500,
      ingestMs: 2000,
      ingestBatch: 3,
      settleMs: 1500,
      realModel: 'production_onnx',
      modelCacheDir: '/tmp/cache'
    })
    expect(contentionConfigFromEnv({ NOCTUA_PERF_SMOKE_CONTENTION_SCENARIO: 'idle' })).toMatchObject({
      rounds: 6,
      messages: 1500,
      realModel: 'none',
      modelCacheDir: null
    })
  })
})

describe('foreground contention harness: isolation contract', () => {
  it('accepts documented contention knobs alongside the plain smoke variables', () => {
    const dir = scratch()
    const env = buildScrubbedSmokeEnv(
      {
        PATH: '/usr/bin',
        NOCTUA_SEED_GMAIL_USER: 'real@gmail.com',
        NOCTUA_SEED_GMAIL_PASS: 'app-password',
        NOCTUA_SEED_OPENROUTER_KEY: 'sk-real',
        NOCTUA_TEST_SELF_SEND: '1',
        NOCTUA_AI_CONTENTION: '1',
        NOCTUA_MODEL_CACHE_DIR: '/some/real/profile/models',
        ELECTRON_RUN_AS_NODE: '1',
        ELECTRON_RENDERER_URL: 'http://localhost:5173'
      },
      {
        NOCTUA_DEV: '1',
        NOCTUA_DEMO_SEED: '1',
        NOCTUA_DEMO_LOCAL_ONLY: '1',
        NOCTUA_PERF_SMOKE: '1',
        NOCTUA_PERF_SMOKE_USER_DATA_DIR: dir,
        NOCTUA_PERF_SMOKE_CONTENTION: '1',
        NOCTUA_PERF_SMOKE_CONTENTION_SCENARIO: 'triage',
        NOCTUA_PERF_SMOKE_CONTENTION_MESSAGES: '1500'
      }
    )
    // inherited dev seeding / self-test / other-harness variables never arrive
    for (const key of [
      'NOCTUA_SEED_GMAIL_USER',
      'NOCTUA_SEED_GMAIL_PASS',
      'NOCTUA_SEED_OPENROUTER_KEY',
      'NOCTUA_TEST_SELF_SEND',
      'NOCTUA_AI_CONTENTION',
      'NOCTUA_MODEL_CACHE_DIR',
      'ELECTRON_RUN_AS_NODE',
      'ELECTRON_RENDERER_URL'
    ]) {
      expect(env[key]).toBeUndefined()
    }
    expect(() =>
      assertPerfSmokeIsolation({
        env,
        actualUserDataDir: dir,
        platform: 'darwin',
        hasMockKeychain: true
      })
    ).not.toThrow()
  })

  it('refuses inherited seeding/self-test env, a foreign profile path and a missing mock keychain before openDb', () => {
    const dir = scratch()
    const other = scratch()
    const base = {
      NOCTUA_DEV: '1',
      NOCTUA_DEMO_SEED: '1',
      NOCTUA_DEMO_LOCAL_ONLY: '1',
      NOCTUA_PERF_SMOKE: '1',
      NOCTUA_PERF_SMOKE_USER_DATA_DIR: dir,
      NOCTUA_PERF_SMOKE_CONTENTION: '1',
      NOCTUA_PERF_SMOKE_CONTENTION_SCENARIO: 'idle'
    }
    const check = (
      env: Record<string, string>,
      overrides: Partial<Parameters<typeof assertPerfSmokeIsolation>[0]> = {}
    ): void =>
      assertPerfSmokeIsolation({
        env,
        actualUserDataDir: dir,
        platform: 'darwin',
        hasMockKeychain: true,
        ...overrides
      })
    expect(() => check({ ...base, NOCTUA_TEST_SELF_SEND: '1' })).toThrow(/refused unexpected inherited/)
    expect(() => check({ ...base, NOCTUA_SEED_OPENROUTER_KEY: 'sk' })).toThrow(/refused unexpected inherited/)
    expect(() => check({ ...base, NOCTUA_AI_CONTENTION_EMBED_MODE: 'production_onnx' })).toThrow(
      /refused unexpected inherited/
    )
    expect(() => check({ ...base, NOCTUA_PERF_SMOKE_CONTENTION_UNKNOWN: '1' })).toThrow(
      /refused unexpected inherited/
    )
    expect(() => check({ ...base, ELECTRON_RENDERER_URL: 'http://localhost:5173' })).toThrow(
      /requires the built renderer/
    )
    expect(() => check({ ...base, NOCTUA_DEMO_LOCAL_ONLY: '0' })).toThrow(/requires NOCTUA_DEMO_LOCAL_ONLY=1/)
    expect(() => check({ ...base, NOCTUA_PERF_SMOKE_CONTENTION_SCENARIO: 'x' }, { actualUserDataDir: other })).toThrow(
      /userData mismatch/
    )
    expect(() => check({ ...base, NOCTUA_PERF_SMOKE_USER_DATA_DIR: tmpdir() }, { actualUserDataDir: tmpdir() })).toThrow(
      /must be a child of the system temp directory/
    )
    expect(() => check(base, { hasMockKeychain: false })).toThrow(/use-mock-keychain/)
    writeFileSync(join(dir, 'noctua.sqlite'), '')
    expect(() => check(base)).toThrow(/requires a fresh scratch profile/)
  })
})

describe('foreground contention harness: statistics', () => {
  it('computes exact nearest-rank percentiles and flags small samples', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1)
    const d = dist(values)
    expect(d).toMatchObject({ count: 100, p50Ms: 50, p95Ms: 95, p99Ms: 99, maxMs: 100, meanMs: 50.5 })
    expect(dist([])).toEqual({ count: 0, meanMs: null, p50Ms: null, p95Ms: null, p99Ms: null, maxMs: null })
    expect(sufficientSamples(MIN_SAMPLES_P50_P95)).toEqual({ p50: true, p95: true, p99: false })
    expect(sufficientSamples(MIN_SAMPLES_P99)).toEqual({ p50: true, p95: true, p99: true })
    expect(sufficientSamples(MIN_SAMPLES_P50_P95 - 1)).toEqual({ p50: false, p95: false, p99: false })
  })

  it('subtracts the setup phase from the loopback counters', () => {
    const endpoint = (requests: number, totalServerMs: number): Record<string, number> => ({
      requests,
      ok: requests,
      errors: 0,
      inFlightPeak: 2,
      totalServerMs,
      queueWaitP50Ms: 1,
      queueWaitP95Ms: 2,
      queueWaitMaxMs: 3
    })
    const before = {
      requestsReceived: 10,
      responsesOk: 10,
      responsesError: 0,
      inFlightPeak: 2,
      totalServerMs: 3000,
      meanServerMs: 300,
      systemOne: endpoint(0, 0),
      chatCompletions: endpoint(10, 3000),
      foregroundProbe: { ...endpoint(0, 0), latencyP50Ms: 0, latencyP95Ms: 0 },
      serverConcurrency: 0
    }
    const after = {
      ...before,
      requestsReceived: 58,
      responsesOk: 56,
      responsesError: 2,
      totalServerMs: 17400,
      meanServerMs: 300,
      chatCompletions: endpoint(58, 17400)
    }
    const delta = loopbackDelta(after, before)
    expect(delta.requestsReceived).toBe(48)
    expect(delta.responsesOk).toBe(46)
    expect(delta.responsesError).toBe(2)
    expect(delta.totalServerMs).toBe(14400)
    expect(delta.meanServerMs).toBe(300)
    expect(delta.chatCompletions.requests).toBe(48)
  })

  it('summarises app resources separately from the worker-thread share', () => {
    const sample = (over: Partial<ResourceSample>): ResourceSample => ({
      elapsedMs: 1000,
      mainCpuPct: 10,
      mainThreadCpuPct: 6,
      otherThreadsCpuPct: 4,
      appCpuPct: 5,
      rendererCpuPct: 1,
      gpuCpuPct: 0.5,
      rssMb: 200,
      appMemMb: 400,
      sqlCalls: 10,
      sqlMs: 2,
      ipcCalls: 5,
      ipcMs: 1,
      ...over
    })
    const summary = summarizeResources([sample({}), sample({ mainCpuPct: 20, sqlCalls: 30 })])
    expect(summary).toMatchObject({
      mainCpuMeanPct: 15,
      mainCpuMaxPct: 20,
      mainThreadCpuMeanPct: 6,
      otherThreadsCpuMeanPct: 4,
      appCpuMeanPct: 5,
      sqlCalls: 40,
      rssMaxMb: 200
    })
    // without thread CPU support the split stays null, never 0 pretending a value
    const noThread = summarizeResources([sample({ mainThreadCpuPct: null, otherThreadsCpuPct: null })])
    expect(noThread.mainThreadCpuMeanPct).toBeNull()
    expect(noThread.otherThreadsCpuMeanPct).toBeNull()
    expect(summarizeResources([]).mainCpuMeanPct).toBe(0)
  })
})

/** Synthetic launch report of the harness shape; numbers are made up for the test. */
function fakeLaunch(
  scenario: string,
  samples: Record<string, number[]>,
  over: Record<string, unknown> = {}
): Record<string, unknown> {
  const interactions = Object.fromEntries(
    Object.entries(samples).map(([name, values]) => [name, distLib(values)])
  )
  return {
    format: 'noctua-foreground-contention/1',
    status: 'completed',
    unavailableReason: null,
    labels: {
      scenario,
      background: scenario === 'idle' ? 'idle' : 'load',
      model: scenario === 'idle' ? 'none' : 'mock',
      triage: 'none',
      embedding: 'none',
      sync: 'none'
    },
    window: { wallMs: 1000, rounds: 1, actionOrder: [], wheelFallback: false },
    interactions,
    interactionSamples: samples,
    renders: {},
    frames: { count: 10, meanMs: 8, p50Ms: 8, p95Ms: 12, p99Ms: 15, maxMs: 20 },
    longTasks: { count: 0, totalMs: 0, maxMs: 0, recent: [] },
    mainLoop: { resolutionMs: 1, windowMs: 2000, windows: [], p99MaxMs: 3, p99MedianMs: 2, maxMs: 10 },
    appResources: {
      sampleIntervalMs: 1000,
      samples: [],
      summary: {
        mainCpuMeanPct: 10,
        mainCpuMaxPct: 20,
        mainThreadCpuMeanPct: 7,
        otherThreadsCpuMeanPct: 3,
        otherThreadsCpuMaxPct: 5,
        appCpuMeanPct: 5,
        appCpuMaxPct: 9,
        rendererCpuMeanPct: 1,
        gpuCpuMeanPct: 0.5,
        rssMaxMb: 250,
        appMemMaxMb: 500,
        sqlCalls: 100,
        sqlMs: 20,
        ipcCalls: 50,
        ipcMs: 10
      }
    },
    modelResource: {
      kind: scenario === 'idle' ? 'none' : 'loopback_chat_mock',
      cpuSeparable: false,
      loopback: {
        requestsReceived: scenario === 'idle' ? 0 : 40,
        totalServerMs: scenario === 'idle' ? 0 : 12000
      },
      stubEmbed: null,
      embedBatch: null,
      backendUsed: 'not_used',
      note: ''
    },
    jobProgress: {
      triage: null,
      embeddings: null,
      ingest: null,
      aiAnnotatedPushes: scenario === 'idle' ? 0 : 38,
      messagesChangedPushes: 9,
      timeline: []
    },
    ...over
  }
}

describe('foreground contention aggregation (scripts/perf-contention-lib.mjs)', () => {
  it('uses the same nearest-rank percentile rule as the app', () => {
    expect(percentile([], 0.5)).toBeNull()
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2)
    expect(percentile([1, 2, 3, 4], 0.95)).toBe(4)
    expect(percentile([5, 1, 3], 1)).toBe(5)
    expect(distLib([10, 20, 30]).p50Ms).toBe(20)
  })

  it('pools exact samples per scenario and computes idle-vs-active deltas with sufficiency flags', () => {
    const idleSamples = Array.from({ length: 60 }, (_, i) => 10 + (i % 4))
    const activeSamples = Array.from({ length: 60 }, (_, i) => 14 + (i % 4))
    const entries = [
      launchEntry('idle-1', fakeLaunch('idle', { 'ui.threadOpen.paint.uncached': idleSamples }), 0),
      launchEntry('triage-1', fakeLaunch('triage', { 'ui.threadOpen.paint.uncached': activeSamples }), 0)
    ]
    const agg = aggregateLaunches(entries)
    expect(agg.completedLaunches).toBe(2)
    expect(Object.keys(agg.scenarios).sort()).toEqual(['idle|none', 'triage|mock'])
    const idle = agg.scenarios['idle|none']
    const active = agg.scenarios['triage|mock']
    expect(idle.interactions['ui.threadOpen.paint.uncached']).toMatchObject({ count: 60, p50Ms: 11 })
    expect(active.interactions['ui.threadOpen.paint.uncached']).toMatchObject({ count: 60, p50Ms: 15 })
    expect(agg.comparisons).toHaveLength(1)
    const cmp = agg.comparisons[0]
    expect(cmp.scenario).toBe('triage')
    expect(cmp.labels).toEqual({
      baseline: { background: 'idle', model: 'none' },
      active: { background: 'load', model: 'mock' }
    })
    const delta = cmp.interactionDeltas.find((d) => d.metric === 'ui.threadOpen.paint.uncached')!
    expect(delta.deltaP50Ms).toBe(4)
    expect(delta.sufficient.active).toEqual({ p50: true, p95: true, p99: true })
    expect(cmp.mainLoop.deltaP99MaxMs).toBe(0)
    expect(cmp.appResourcesDelta.mainCpuMeanPct).toBe(0)
    expect(cmp.modelResource.loopbackRequests).toBe(40)
    expect(cmp.jobProgress.aiAnnotatedPushes).toBe(38)
  })

  it('flags insufficient p99 samples instead of quoting a p99', () => {
    const few = Array.from({ length: 10 }, (_, i) => i + 1)
    const pools = {
      'idle|none': poolScenario([launchEntry('idle-1', fakeLaunch('idle', { 'probe.keyboard.key': few }), 0)]),
      'embed|mock': poolScenario([
        launchEntry('embed-1', fakeLaunch('embed', { 'probe.keyboard.key': few.map((v) => v + 1) }), 0)
      ])
    }
    const [cmp] = compareScenarios(pools)
    const delta = cmp.interactionDeltas[0]
    expect(delta.active.p99Ms).toBe(11)
    expect(delta.sufficient.active).toEqual({ p50: false, p95: false, p99: false })
    expect(renderMarkdown({
      launchCount: 2,
      completedLaunches: 2,
      scenarios: pools,
      comparisons: [cmp],
      failedLaunches: []
    })).toContain('| probe.keyboard.key | – / – / – (n=10) | – / – / – (n=10) |')
  })

  it('never pools mock and real launches of one scenario together and lists failed launches as non-measurements', () => {
    const real = fakeLaunch('embed', { 'ui.folderNav.paint.cached': [1, 2, 3] })
    real.labels.model = 'real'
    real.labels.embedding = 'production_onnx_worker'
    const entries = [
      launchEntry('embed-1', fakeLaunch('embed', { 'ui.folderNav.paint.cached': [5, 6, 7] }), 0),
      launchEntry('embed-real-1', real, 0),
      launchEntry('idle-1', fakeLaunch('idle', { 'ui.folderNav.paint.cached': [1, 2, 3] }), 0),
      launchEntry('triage-2', null, 1),
      launchEntry(
        'embed-real-2',
        { format: 'noctua-foreground-contention/1', status: 'unavailable', labels: { scenario: 'embed', model: 'none' }, unavailableReason: 'embedding:cached_model_not_found' },
        3
      )
    ]
    const agg = aggregateLaunches(entries)
    expect(Object.keys(agg.scenarios).sort()).toEqual(['embed|mock', 'embed|real', 'idle|none'])
    expect(agg.failedLaunches).toEqual([
      { file: 'triage-2', scenario: null, status: 'missing', exitCode: 1, reason: 'no launch report written' },
      { file: 'embed-real-2', scenario: 'embed', status: 'unavailable', exitCode: 3, reason: 'embedding:cached_model_not_found' }
    ])
    const markdown = renderMarkdown(agg)
    expect(markdown).toContain('Launches: 5 total, 3 completed, 2 not completed')
    expect(markdown).toContain('embed-real-2: unavailable (embed), exit 3 — embedding:cached_model_not_found')
    expect(markdown).toContain('embed (real)')
    expect(markdown).toContain('embed (mock)')
  })
})
