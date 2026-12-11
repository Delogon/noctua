import type { BudgetReport } from '@shared/diagnostics-metrics'
import type { TimingSummary } from '@shared/histogram'
import { percentileOf } from '../diagnostics/budgets'
import {
  round1,
  round2,
  type LoopbackEndpointStats,
  type LoopbackServerStats,
  type SubsystemProgressSummary
} from './contention-stubs'

export const CONTENTION_SCENARIOS = ['idle', 'triage', 'embed', 'ai', 'sync_ai'] as const
export type ContentionScenario = (typeof CONTENTION_SCENARIOS)[number]

export interface ScenarioSpec {
  scenario: ContentionScenario
  triage: boolean
  embed: boolean
  ingest: boolean
}

const SPECS: Record<ContentionScenario, ScenarioSpec> = {
  idle: { scenario: 'idle', triage: false, embed: false, ingest: false },
  triage: { scenario: 'triage', triage: true, embed: false, ingest: false },
  embed: { scenario: 'embed', triage: false, embed: true, ingest: false },
  ai: { scenario: 'ai', triage: true, embed: true, ingest: false },
  sync_ai: { scenario: 'sync_ai', triage: true, embed: true, ingest: true }
}

export function scenarioSpec(scenario: ContentionScenario): ScenarioSpec {
  return SPECS[scenario]
}

/** Strict parser: an unknown scenario fails loudly instead of measuring nothing. */
export function parseScenario(raw: string | undefined): ContentionScenario {
  const value = (raw ?? '').trim()
  const match = CONTENTION_SCENARIOS.find((s) => s === value)
  if (!match) {
    throw new Error(
      `Unknown NOCTUA_PERF_SMOKE_CONTENTION_SCENARIO "${value}" (expected ${CONTENTION_SCENARIOS.join(' | ')})`
    )
  }
  return match
}

export type EmbeddingRoute = 'in_process_stub' | 'production_onnx_worker'

/** Explicit labels every number of a launch is tagged with. */
export interface ContentionLabels {
  scenario: ContentionScenario
  background: 'idle' | 'load'
  model: 'mock' | 'real' | 'none'
  triage: 'none' | 'loopback_chat_mock'
  embedding: 'none' | EmbeddingRoute
  sync: 'none' | 'ingest_replay'
}

export function labelsFor(
  spec: ScenarioSpec,
  embeddingRoute: EmbeddingRoute | null
): ContentionLabels {
  const load = spec.triage || spec.embed || spec.ingest
  return {
    scenario: spec.scenario,
    background: load ? 'load' : 'idle',
    model: embeddingRoute === 'production_onnx_worker' ? 'real' : load ? 'mock' : 'none',
    triage: spec.triage ? 'loopback_chat_mock' : 'none',
    embedding: spec.embed && embeddingRoute ? embeddingRoute : 'none',
    sync: spec.ingest ? 'ingest_replay' : 'none'
  }
}

export interface ContentionConfig {
  scenario: ContentionScenario
  rounds: number
  messages: number
  triageMs: number
  embedMs: number
  ingestMs: number
  ingestBatch: number
  settleMs: number
  realModel: 'production_onnx' | 'none'
  modelCacheDir: string | null
}

const clampInt = (raw: string | undefined, fallback: number, min: number, max: number): number => {
  const value = Number(raw)
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : fallback
}

/** Pure: the harness config from the (guard-accepted) env namespace. */
export function contentionConfigFromEnv(env: Record<string, string | undefined>): ContentionConfig {
  return {
    scenario: parseScenario(env.NOCTUA_PERF_SMOKE_CONTENTION_SCENARIO),
    rounds: clampInt(env.NOCTUA_PERF_SMOKE_CONTENTION_ROUNDS, 6, 1, 20),
    messages: clampInt(env.NOCTUA_PERF_SMOKE_CONTENTION_MESSAGES, 1500, 50, 5000),
    triageMs: clampInt(env.NOCTUA_PERF_SMOKE_CONTENTION_TRIAGE_MS, 300, 0, 5000),
    embedMs: clampInt(env.NOCTUA_PERF_SMOKE_CONTENTION_EMBED_MS, 500, 0, 5000),
    ingestMs: clampInt(env.NOCTUA_PERF_SMOKE_CONTENTION_INGEST_MS, 2000, 500, 60_000),
    ingestBatch: clampInt(env.NOCTUA_PERF_SMOKE_CONTENTION_INGEST_BATCH, 3, 1, 50),
    settleMs: clampInt(env.NOCTUA_PERF_SMOKE_CONTENTION_SETTLE_MS, 1500, 0, 10_000),
    realModel:
      env.NOCTUA_PERF_SMOKE_CONTENTION_REAL === 'production_onnx' ? 'production_onnx' : 'none',
    modelCacheDir: env.NOCTUA_PERF_SMOKE_CONTENTION_MODEL_CACHE_DIR?.trim() || null
  }
}

export interface DistStats {
  count: number
  meanMs: number | null
  p50Ms: number | null
  p95Ms: number | null
  p99Ms: number | null
  maxMs: number | null
}

/** Exact nearest-rank percentiles over the kept samples (same rule as the budgets). */
export function dist(values: readonly number[]): DistStats {
  if (values.length === 0) {
    return { count: 0, meanMs: null, p50Ms: null, p95Ms: null, p99Ms: null, maxMs: null }
  }
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length
  return {
    count: values.length,
    meanMs: Math.round(mean * 100) / 100,
    p50Ms: percentileOf(values, 0.5),
    p95Ms: percentileOf(values, 0.95),
    p99Ms: percentileOf(values, 0.99),
    maxMs: percentileOf(values, 1)
  }
}

/** Fair-measurement protocol (docs/DIAGNOSTICS.md): >= 30 samples, >= 50 for p99. */
export const MIN_SAMPLES_P50_P95 = 30
export const MIN_SAMPLES_P99 = 50

export function sufficientSamples(count: number): { p50: boolean; p95: boolean; p99: boolean } {
  return {
    p50: count >= MIN_SAMPLES_P50_P95,
    p95: count >= MIN_SAMPLES_P50_P95,
    p99: count >= MIN_SAMPLES_P99
  }
}

export interface LoopWindow {
  elapsedMs: number
  p99Ms: number
  maxMs: number
}

export interface ResourceSample {
  elapsedMs: number
  mainCpuPct: number
  mainThreadCpuPct: number | null
  otherThreadsCpuPct: number | null
  appCpuPct: number | null
  rendererCpuPct: number | null
  gpuCpuPct: number | null
  rssMb: number
  appMemMb: number | null
  sqlCalls: number
  sqlMs: number
  ipcCalls: number
  ipcMs: number
}

export interface ResourceSummary {
  mainCpuMeanPct: number
  mainCpuMaxPct: number
  mainThreadCpuMeanPct: number | null
  otherThreadsCpuMeanPct: number | null
  otherThreadsCpuMaxPct: number | null
  appCpuMeanPct: number | null
  appCpuMaxPct: number | null
  rendererCpuMeanPct: number | null
  gpuCpuMeanPct: number | null
  rssMaxMb: number
  appMemMaxMb: number | null
  sqlCalls: number
  sqlMs: number
  ipcCalls: number
  ipcMs: number
}

export interface ProgressPoint {
  elapsedMs: number
  triageStarted: number
  triageCompleted: number
  triageRetries: number
  triageFailedPermanently: number
  triagePending: number
  embedIndexed: number
  embedPending: number
  ingestReplayed: number
  loopbackRequests: number
  stubBatches: number
}

export type ModelResourceKind =
  | 'none'
  | 'loopback_chat_mock'
  | 'stub_embedding'
  | 'production_onnx_worker_thread'
  | 'mixed_mock'

export interface ContentionLaunchReport {
  format: 'noctua-foreground-contention/1'
  status: 'completed' | 'unavailable' | 'failed'
  unavailableReason: string | null
  createdAt: string
  labels: ContentionLabels
  config: {
    rounds: number
    messages: number
    triageMs: number
    embedMs: number
    ingestMs: number
    ingestBatch: number
    settleMs: number
    rampMs: number
    realModel: 'production_onnx' | 'none'
  }
  isolation: {
    userDataDir: string
    dbPath: string
    localOnly: boolean
    mockKeychain: boolean
    noctuaEnvKeys: string[]
  }
  dataset: {
    syntheticMessages: number
    seededMs: number
    initialTriagePending: number
    initialEmbedPending: number
  }
  window: {
    wallMs: number
    rounds: number
    actionOrder: string[]
    wheelFallback: boolean
  }
  interactions: Record<string, DistStats>
  interactionSamples: Record<string, number[]>
  renders: Record<string, number>
  frames: DistStats
  longTasks: {
    count: number
    totalMs: number
    maxMs: number
    recent: Array<{ at: number; ms: number }>
  }
  mainLoop: {
    resolutionMs: number
    windowMs: number
    windows: LoopWindow[]
    p99MaxMs: number | null
    p99MedianMs: number | null
    maxMs: number | null
  }
  appResources: {
    sampleIntervalMs: number
    samples: ResourceSample[]
    summary: ResourceSummary
  }
  modelResource: {
    kind: ModelResourceKind
    cpuSeparable: boolean
    loopback: LoopbackServerStats | null
    stubEmbed: { batches: number; texts: number; totalMs: number; meanBatchMs: number } | null
    embedBatch: TimingSummary | null
    backendUsed: 'in_process_stub' | 'worker_thread' | 'in_process_fallback' | 'not_used'
    note: string
  }
  jobProgress: {
    triage: (SubsystemProgressSummary & { started: number; pendingAtEnd: number }) | null
    embeddings:
      | (SubsystemProgressSummary & { indexed: number; messages: number; pendingAtEnd: number })
      | null
    ingest: { replayedMessages: number; batches: number } | null
    aiAnnotatedPushes: number
    messagesChangedPushes: number
    timeline: ProgressPoint[]
  }
  mainMetrics: {
    counters: Record<string, number>
    gauges: Record<string, number>
    ipcTimings: TimingSummary[]
    aiTimings: TimingSummary[]
  }
  rendererIpc: TimingSummary[]
  rendererCounters: Record<string, number>
  performanceBudgets: BudgetReport | null
  caveats: string[]
}

export const LOOP_WINDOW_MS = 2_000
export const RAMP_MS = 1_000
export const RESOURCE_SAMPLE_MS = 1_000

function subEndpoint(
  after: LoopbackEndpointStats,
  before: LoopbackEndpointStats
): LoopbackEndpointStats {
  return {
    requests: after.requests - before.requests,
    ok: after.ok - before.ok,
    errors: after.errors - before.errors,
    inFlightPeak: Math.max(0, after.inFlightPeak - before.inFlightPeak),
    totalServerMs: round2(after.totalServerMs - before.totalServerMs),
    queueWaitP50Ms: round2(after.queueWaitP50Ms - before.queueWaitP50Ms),
    queueWaitP95Ms: round2(after.queueWaitP95Ms - before.queueWaitP95Ms),
    queueWaitMaxMs: round2(after.queueWaitMaxMs - before.queueWaitMaxMs)
  }
}

/** Loopback counters of the measurement window only (the setup phase is subtracted). */
export function loopbackDelta(
  after: LoopbackServerStats,
  before: LoopbackServerStats
): LoopbackServerStats {
  const requests = after.requestsReceived - before.requestsReceived
  return {
    requestsReceived: requests,
    responsesOk: after.responsesOk - before.responsesOk,
    responsesError: after.responsesError - before.responsesError,
    inFlightPeak: Math.max(0, after.inFlightPeak - before.inFlightPeak),
    totalServerMs: round2(after.totalServerMs - before.totalServerMs),
    meanServerMs:
      requests > 0 ? round2((after.totalServerMs - before.totalServerMs) / requests) : 0,
    systemOne: subEndpoint(after.systemOne, before.systemOne),
    chatCompletions: subEndpoint(after.chatCompletions, before.chatCompletions),
    foregroundProbe: {
      ...subEndpoint(after.foregroundProbe, before.foregroundProbe),
      latencyP50Ms: after.foregroundProbe.latencyP50Ms,
      latencyP95Ms: after.foregroundProbe.latencyP95Ms
    },
    serverConcurrency: after.serverConcurrency
  }
}

/** Mean/max of the per-second resource samples (null when a value was never available). */
export function summarizeResources(samples: readonly ResourceSample[]): ResourceSummary {
  const values = (pick: (s: ResourceSample) => number | null): number[] =>
    samples.map(pick).filter((v): v is number => v !== null)
  const mean = (pick: (s: ResourceSample) => number | null): number | null => {
    const v = values(pick)
    return v.length ? round1(v.reduce((a, b) => a + b, 0) / v.length) : null
  }
  const max = (pick: (s: ResourceSample) => number | null): number | null => {
    const v = values(pick)
    return v.length ? round1(Math.max(...v)) : null
  }
  const sum = (pick: (s: ResourceSample) => number): number =>
    samples.reduce((a, s) => a + pick(s), 0)
  return {
    mainCpuMeanPct: mean((s) => s.mainCpuPct) ?? 0,
    mainCpuMaxPct: max((s) => s.mainCpuPct) ?? 0,
    mainThreadCpuMeanPct: mean((s) => s.mainThreadCpuPct),
    otherThreadsCpuMeanPct: mean((s) => s.otherThreadsCpuPct),
    otherThreadsCpuMaxPct: max((s) => s.otherThreadsCpuPct),
    appCpuMeanPct: mean((s) => s.appCpuPct),
    appCpuMaxPct: max((s) => s.appCpuPct),
    rendererCpuMeanPct: mean((s) => s.rendererCpuPct),
    gpuCpuMeanPct: mean((s) => s.gpuCpuPct),
    rssMaxMb: max((s) => s.rssMb) ?? 0,
    appMemMaxMb: max((s) => s.appMemMb),
    sqlCalls: sum((s) => s.sqlCalls),
    sqlMs: sum((s) => s.sqlMs),
    ipcCalls: sum((s) => s.ipcCalls),
    ipcMs: sum((s) => s.ipcMs)
  }
}

export function configBlock(config: ContentionConfig): ContentionLaunchReport['config'] {
  return {
    rounds: config.rounds,
    messages: config.messages,
    triageMs: config.triageMs,
    embedMs: config.embedMs,
    ingestMs: config.ingestMs,
    ingestBatch: config.ingestBatch,
    settleMs: config.settleMs,
    rampMs: RAMP_MS,
    realModel: config.realModel
  }
}

export function buildEmptyContentionReport(
  status: 'unavailable' | 'failed',
  reason: string,
  config: ContentionConfig,
  spec: ScenarioSpec,
  embeddingRoute: EmbeddingRoute | null,
  isolation: ContentionLaunchReport['isolation']
): ContentionLaunchReport {
  return {
    format: 'noctua-foreground-contention/1',
    status,
    unavailableReason: reason,
    createdAt: new Date().toISOString(),
    labels: labelsFor(spec, embeddingRoute),
    config: configBlock(config),
    isolation,
    dataset: { syntheticMessages: 0, seededMs: 0, initialTriagePending: 0, initialEmbedPending: 0 },
    window: { wallMs: 0, rounds: 0, actionOrder: [], wheelFallback: false },
    interactions: {},
    interactionSamples: {},
    renders: {},
    frames: dist([]),
    longTasks: { count: 0, totalMs: 0, maxMs: 0, recent: [] },
    mainLoop: {
      resolutionMs: 1,
      windowMs: LOOP_WINDOW_MS,
      windows: [],
      p99MaxMs: null,
      p99MedianMs: null,
      maxMs: null
    },
    appResources: {
      sampleIntervalMs: RESOURCE_SAMPLE_MS,
      samples: [],
      summary: summarizeResources([])
    },
    modelResource: {
      kind: 'none',
      cpuSeparable: false,
      loopback: null,
      stubEmbed: null,
      embedBatch: null,
      backendUsed: 'not_used',
      note: reason
    },
    jobProgress: {
      triage: null,
      embeddings: null,
      ingest: null,
      aiAnnotatedPushes: 0,
      messagesChangedPushes: 0,
      timeline: []
    },
    mainMetrics: { counters: {}, gauges: {}, ipcTimings: [], aiTimings: [] },
    rendererIpc: [],
    rendererCounters: {},
    performanceBudgets: null,
    caveats: [
      `Launch reported "${status}" (${reason}); it is not a measurement and must not be aggregated as one.`
    ]
  }
}
