import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { app, type BrowserWindow } from 'electron'
import type { PushFn } from '@shared/ipc-contract'
import type { BudgetReport } from '@shared/diagnostics-metrics'
import type { TimingSummary } from '@shared/histogram'
import { getDb } from '../db'
import { metrics } from '../diagnostics/metrics'
import { ProcessSampler } from '../diagnostics/sampler'
import { percentileOf } from '../diagnostics/budgets'
import { diagnostics, type RendererDiagnostics } from '../diagnostics/service'
import { storeBody, upsertEnvelope, type EnvelopeData } from '../mail/ingest'
import { updateBadge } from '../notifications'
import { isLocalOnly } from '../privacy'
import { aiQueue, TRIAGE_DISCOVERY_SQL, TRIAGE_WINDOW_MS } from '../ai/queue'
import { PROMPT_VERSION } from '../ai/triage'
import { embeddingIndexer, setEmbedBackend } from '../ai/embeddings'
import { createProfile, setTaskAssignment } from '../ai/providers/registry'
import { EMBEDDING_MODEL } from '../ai/embed-model'
import { followupRadar } from '../ai/followups'
import {
  classifySubsystemProgress,
  createLoopbackTriageServer,
  createStubEmbedBackend,
  validateSafeLocalModelCacheDir,
  type LoopbackEndpointStats,
  type LoopbackServerStats,
  type SubsystemProgressSummary
} from './ai-contention-workload'
import { createUiDriver } from './ui-drive'
import { DEMO_EMAIL } from './demo-seed'

// Integrated foreground + background contention measurement (dev-only).
//
// One isolated Electron launch = one scenario. The app runs normally from a
// throwaway --user-data-dir (scripts/perf-smoke.mjs --scenario <name>, guarded
// by perf-smoke-guard.ts before openDb()), the synthetic inbox is seeded into
// that scratch profile, and the SAME real input script (mouse clicks on folder
// tabs and rows, j/k keys, wheel scrolling -> DOM -> React -> IPC -> getDb()
// -> paint) runs while the production background subsystems replay their load:
//
//   idle     nothing (baseline)
//   triage   production AiQueue against a deterministic loopback chat mock
//   embed    production EmbeddingIndexer against a stub embedding backend
//   ai       both
//   sync_ai  both plus replayed sync bursts (production ingest + push path)
//
// Invariants:
// - Never a DB singleton swap: everything runs against the app's own open DB.
// - Never a Local-only / account / vault change: the launch is Local only, so no
//   download is possible; the stub route pins the model cache to a placeholder
//   inside the scratch profile, the opt-in real route to a validated offline
//   cache that is not an installed Noctua profile.
// - The text model is only ever the loopback mock: the triage task assignment of
//   the scratch profile is pointed at it before any queue/radar request, so no
//   request can reach a local server that happens to run on the host.
// - Mock backends validate the app-side path only (scheduling, SQLCipher/WAL
//   writes, IPC pushes, renderer invalidation); their numbers are never
//   inference evidence. Every result carries explicit mock/real/idle/load labels.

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
  /** idle = no background replay during the window; load = background replay active */
  background: 'idle' | 'load'
  /** mock = deterministic loopback/stub backends (app-side path only);
   *  real = production inference code on a verified offline cache;
   *  none = no model resource in this launch */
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
  /** action-script rounds per launch */
  rounds: number
  /** synthetic inbox messages with full bodies */
  messages: number
  /** service time of the loopback text-model mock */
  triageMs: number
  /** service time of one stub embedding batch */
  embedMs: number
  /** interval of the replayed sync bursts */
  ingestMs: number
  /** messages per replayed burst */
  ingestBatch: number
  /** settle time after the seeded inbox painted */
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

/** Renderer probe snapshot shape (src/renderer/src/lib/render-probe.ts). */
interface ProbeInteractionSample {
  name: 'key' | 'pointer' | 'wheel' | 'compose'
  ms: number
  renders: Record<string, number>
  at: number
}

interface ProbeSnapshot {
  renders: Record<string, number>
  interactions: ProbeInteractionSample[]
  frames: Array<{ ms: number; at: number }>
}

export interface LoopWindow {
  elapsedMs: number
  p99Ms: number
  maxMs: number
}

export interface ResourceSample {
  elapsedMs: number
  mainCpuPct: number
  /** CPU of the main thread only (process.threadCpuUsage); null when unavailable */
  mainThreadCpuPct: number | null
  /** process CPU minus main-thread CPU: worker threads + libuv pool (ONNX runs here) */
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
  'none' | 'loopback_chat_mock' | 'stub_embedding' | 'production_onnx_worker_thread' | 'mixed_mock'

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
    /** names only: which NOCTUA_* variables the process was launched with */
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
    /** per round, in this order */
    actionOrder: string[]
    wheelFallback: boolean
  }
  /** keys: ui.* (production paint timings, cached/uncached) and probe.<phase>.<key|pointer|wheel> */
  interactions: Record<string, DistStats>
  /** exact samples (bounded) behind `interactions` */
  interactionSamples: Record<string, number[]>
  /** React renders per measured subtree during the window */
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
  /** The model side, measured separately from the app processes. */
  modelResource: {
    kind: ModelResourceKind
    /** Whether the model's CPU can be separated from the app's CPU in this launch */
    cpuSeparable: boolean
    loopback: LoopbackServerStats | null
    stubEmbed: { batches: number; texts: number; totalMs: number; meanBatchMs: number } | null
    /** ai.embed.batch as the app's histogram sees it (bucket bounds, not exact) */
    embedBatch: TimingSummary | null
    /** Backend observed during the measurement window. */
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

const LOOP_WINDOW_MS = 2_000
const RAMP_MS = 1_000
const RESOURCE_SAMPLE_MS = 1_000
const MAX_RAW_SAMPLES = 200
const WORDS =
  'rechnung angebot termin projekt meeting bericht update frage antwort danke bitte woche montag freitag kunde team release budget planung vertrag lieferung'.split(
    ' '
  )
const SENDERS = [
  ['Weekly Dispatch', 'news@perf-synthetic.example'],
  ['Marta Lindqvist', 'marta@perf-synthetic.example'],
  ['CodeForge', 'notifications@perf-synthetic.example'],
  ['ParcelHub', 'orders@perf-synthetic.example'],
  ['Jonas Weber', 'jonas@perf-synthetic.example'],
  ['Acme Billing', 'billing@perf-synthetic.example']
] as const

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const round1 = (n: number): number => Math.round(n * 10) / 10
const round2 = (n: number): number => Math.round(n * 100) / 100

/** Deterministic synthetic text: generated words only, no real content. */
function syntheticSentence(seed: number, n: number): string {
  let s = seed >>> 0
  const next = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
  return Array.from({ length: n }, () => WORDS[Math.floor(next() * WORDS.length)]).join(' ')
}

let nextSyntheticUid = 5000
let nextSyntheticSeq = 0

/**
 * One synthetic message through the production ingest path (envelope, thread
 * key, body store, FTS/vector state). Recent, unannotated, full body: what a
 * triage job and an embedding batch both pick up.
 */
function ingestSyntheticMessage(
  accountId: number,
  inboxFolderId: number,
  now: number
): { threadKey: string } | null {
  const db = getDb()
  const i = nextSyntheticSeq++
  const [fromName, fromAddr] = SENDERS[i % SENDERS.length]
  const date = now - i * 90_000
  const subject = syntheticSentence(i + 1, 4)
  const text = Array.from({ length: 6 }, (_, k) => syntheticSentence(i * 7 + k, 14)).join('. ')
  const env: EnvelopeData = {
    uid: nextSyntheticUid++,
    gmMsgid: null,
    gmThrid: null,
    messageId: `<contention-${i}@perf-synthetic.example>`,
    inReplyTo: null,
    references: [],
    subject,
    fromAddr,
    fromName,
    to: [{ name: 'Nora Brandt', address: DEMO_EMAIL }],
    cc: [],
    replyTo: [],
    date,
    internalDate: date,
    size: 4096,
    // a mix of seen/unseen rows keeps the variable row heights of a real list
    flags: new Set(i % 4 === 0 ? [] : ['\\Seen']),
    hasAttachments: i % 7 === 0,
    listUnsubscribe: false,
    listUnsubscribeUrl: null,
    listUnsubscribePost: false
  }
  const res = upsertEnvelope(db, accountId, inboxFolderId, env)
  if (!res) return null
  storeBody(db, res.messageId, {
    messageId: env.messageId,
    inReplyTo: null,
    references: [],
    subject,
    from: null,
    to: [],
    cc: [],
    replyTo: [],
    date,
    text,
    html: `<html><body><p>${text}</p><p>${text}</p><a href="https://x.example/a">Link</a></body></html>`,
    snippet: text.slice(0, 120),
    attachments: []
  })
  return { threadKey: res.threadKey }
}

function demoInbox(
  db: ReturnType<typeof getDb>
): { accountId: number; inboxFolderId: number } | null {
  const row = db
    .prepare(
      `SELECT a.id AS account_id, f.id AS folder_id
       FROM accounts a JOIN folders f ON f.account_id = a.id
       WHERE a.email = ? AND f.special_use = '\\Inbox'`
    )
    .get(DEMO_EMAIL) as { account_id: number; folder_id: number } | undefined
  return row ? { accountId: row.account_id, inboxFolderId: row.folder_id } : null
}

function countTriagePending(db: ReturnType<typeof getDb>): number {
  const row = db
    .prepare(
      `SELECT count(*) AS n FROM ai_jobs WHERE kind IN ('triage', 'events') AND status = 'pending'`
    )
    .get() as { n: number }
  return row.n
}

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
    // No foreground probes are sent in this harness; the cumulative values are
    // passed through unchanged so the shape stays the loopback's own.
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

function isolationBlock(): ContentionLaunchReport['isolation'] {
  let dbPath = 'unavailable'
  try {
    dbPath = getDb().name
  } catch {
    // DB not opened (failure before openDb) — the path is then simply unknown
  }
  return {
    userDataDir: app.getPath('userData'),
    dbPath,
    localOnly: isLocalOnly(),
    mockKeychain: app.commandLine.hasSwitch('use-mock-keychain'),
    noctuaEnvKeys: Object.keys(process.env)
      .filter((k) => k.startsWith('NOCTUA_'))
      .sort()
  }
}

function configBlock(config: ContentionConfig): ContentionLaunchReport['config'] {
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

function emptyReport(
  status: 'unavailable' | 'failed',
  reason: string,
  config: ContentionConfig,
  spec: ScenarioSpec,
  embeddingRoute: EmbeddingRoute | null
): ContentionLaunchReport {
  return {
    format: 'noctua-foreground-contention/1',
    status,
    unavailableReason: reason,
    createdAt: new Date().toISOString(),
    labels: labelsFor(spec, embeddingRoute),
    config: configBlock(config),
    isolation: isolationBlock(),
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

function writeReport(report: ContentionLaunchReport, outPath: string | null): void {
  if (outPath) {
    mkdirSync(join(outPath, '..'), { recursive: true })
    writeFileSync(outPath, JSON.stringify(report, null, 2), { mode: 0o600 })
  }
  console.log(
    `[contention] RESULT ${JSON.stringify({
      status: report.status,
      scenario: report.labels.scenario,
      reason: report.unavailableReason
    })}`
  )
}

async function collectRenderer(push: PushFn): Promise<RendererDiagnostics> {
  diagnostics.setRendererSnapshot(null)
  push('diagnostics:request', { action: 'collect' })
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    if (diagnostics.getRendererSnapshot() !== null) return diagnostics.getRendererSnapshot()!
    await wait(50)
  }
  throw new Error('Timed out waiting for the renderer diagnostics snapshot')
}

/** The radar's one-time AI check (triage client = the mock by now), bounded. */
async function followupRadarScan(): Promise<void> {
  let timer: NodeJS.Timeout | null = null
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => resolve(), 30_000)
    timer.unref?.()
  })
  await Promise.race([followupRadar.scan(), timeout])
  if (timer) clearTimeout(timer)
}

/**
 * Dev-only entry (NOCTUA_DEV=1 NOCTUA_DEMO_SEED=1 NOCTUA_PERF_SMOKE=1
 * NOCTUA_PERF_SMOKE_CONTENTION=1). Drives the real window of the isolated
 * scratch-profile launch through the shared input driver while the production
 * background subsystems replay one scenario, then writes a labelled report and
 * exits the app.
 */
export function runForegroundContention(getWin: () => BrowserWindow | null, push: PushFn): void {
  void (async () => {
    const outPath = process.env.NOCTUA_PERF_SMOKE_OUT || null
    let config: ContentionConfig
    let spec: ScenarioSpec
    try {
      config = contentionConfigFromEnv(process.env)
      spec = scenarioSpec(config.scenario)
    } catch (error) {
      console.error('[contention] FAILED:', error)
      app.exit(2)
      return
    }
    const activeSpec = spec
    const ui = createUiDriver(getWin)
    const isolation = isolationBlock()
    const exitWith = (code: number): void => {
      aiQueue.stop()
      embeddingIndexer.stop()
      app.exit(code)
    }

    try {
      // Launch contract, verified in-process before anything touches a model:
      // Local only (no download possible) and the mock keychain on macOS.
      if (!isLocalOnly()) {
        throw new Error(
          'contention run requires Local only (launch via scripts/perf-smoke.mjs --scenario)'
        )
      }
      if (process.platform === 'darwin' && !app.commandLine.hasSwitch('use-mock-keychain')) {
        throw new Error('contention run on macOS requires --use-mock-keychain')
      }

      // Opt-in real route: validate the offline cache before any state changes.
      let embeddingRoute: EmbeddingRoute | null = spec.embed ? 'in_process_stub' : null
      let realCacheDir: string | null = null
      if (config.realModel === 'production_onnx') {
        if (!spec.embed || spec.triage || spec.ingest) {
          throw new Error('contention real-model route requires the embedding-only scenario')
        }
        embeddingRoute = 'production_onnx_worker'
        const check = validateSafeLocalModelCacheDir(config.modelCacheDir ?? undefined)
        if (!check.ok) {
          writeReport(
            emptyReport('unavailable', `embedding:${check.reason}`, config, spec, embeddingRoute),
            outPath
          )
          exitWith(3)
          return
        }
        realCacheDir = check.cacheDir
      }

      const db = getDb()
      const target = demoInbox(db)
      if (!target) throw new Error('demo inbox account not found in the scratch profile')

      // No system notification banners for synthetic triage results.
      db.prepare(
        `INSERT INTO settings (key, value) VALUES ('notifications.enabled', '0')
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      ).run()

      // --- Seed the synthetic inbox into the scratch profile ------------------
      await ui.waitFor('initial inbox rows', async () => {
        const win = getWin()
        if (!win || win.isDestroyed() || win.webContents.isLoadingMainFrame()) return false
        const rows = await ui.js<number>('document.querySelectorAll(".list-row").length')
        return (rows ?? 0) > 0
      })
      const now = Date.now()
      const seedStart = performance.now()
      db.transaction((count: number) => {
        for (let i = 0; i < count; i++) {
          if (!ingestSyntheticMessage(target.accountId, target.inboxFolderId, now)) {
            throw new Error(`Failed to ingest synthetic inbox message ${i + 1}`)
          }
        }
      })(config.messages)
      const seededMs = Math.round(performance.now() - seedStart)

      // Triage backlog. Discovery is the queue's own work: run it once so every
      // eligible message (the demo's own mails included — their annotations are
      // from an older prompt version) has a job row, then decide per scenario
      // what stays pending. A row click marks mail read -> messages:changed ->
      // the production coalescer kicks the queue; with nothing pending that kick
      // discovers nothing (INSERT OR IGNORE) and drains nothing, so idle stays
      // idle while the inbox stays byte-identical in every scenario.
      const firstSyntheticId = (
        db
          .prepare(`SELECT min(id) AS id FROM messages WHERE message_id LIKE '<contention-%'`)
          .get() as { id: number | null }
      ).id
      db.prepare(TRIAGE_DISCOVERY_SQL).run(Date.now() - TRIAGE_WINDOW_MS, PROMPT_VERSION)
      // The demo's own mails never create load (they share the account with the
      // synthetic inbox, so they are told apart by id).
      if (firstSyntheticId !== null) {
        db.prepare(
          `UPDATE ai_jobs SET status = 'done' WHERE status = 'pending' AND message_id < ?`
        ).run(firstSyntheticId)
      }
      if (!spec.triage) {
        db.prepare(
          `UPDATE ai_jobs SET status = 'done' WHERE status = 'pending' AND kind IN ('triage', 'events')`
        ).run()
      }

      // The text model is only ever the loopback mock: re-point the triage task
      // of the scratch profile before any queue or follow-up-radar request.
      const loopback = await createLoopbackTriageServer({ latencyMs: config.triageMs, seed: 7 })
      const stubProfile = createProfile(
        {
          name: 'Synthetic Loopback Triage',
          baseUrl: loopback.baseUrl,
          apiStyle: 'chat',
          isLocal: true
        },
        db
      )
      setTaskAssignment('triage', stubProfile.id, 'synthetic-triage-v1')

      // Embedding backend: exactly one seam per route; the harness has no
      // inference code of its own.
      const stubModelsDir = join(app.getPath('userData'), 'contention-stub-models')
      let stubEmbed: ReturnType<typeof createStubEmbedBackend> | null = null
      if (embeddingRoute === 'in_process_stub') {
        // Under Local only the production indexer skips without a cached model:
        // a zero-byte placeholder in the scratch profile lets the real drain()
        // loop run against the stub, which is installed before any kick. Nothing
        // can download: Local only forbids it and the stub never loads anything.
        mkdirSync(join(stubModelsDir, EMBEDDING_MODEL, 'onnx'), { recursive: true })
        writeFileSync(join(stubModelsDir, EMBEDDING_MODEL, 'onnx', 'model_quantized.onnx'), '')
        process.env.NOCTUA_MODEL_CACHE_DIR = stubModelsDir
        stubEmbed = createStubEmbedBackend({ batchLatencyMs: config.embedMs })
        setEmbedBackend(stubEmbed)
      } else if (embeddingRoute === 'production_onnx_worker' && realCacheDir) {
        // Production selection (WorkerEmbedder under Electron), pinned to the
        // validated offline cache; Local only keeps every request download-free.
        process.env.NOCTUA_MODEL_CACHE_DIR = realCacheDir
        setEmbedBackend(null)
      }

      // Production code falls back in-process when the worker cannot start; the
      // report must name the path that actually ran.
      let workerFallback = false
      const originalWarn = console.warn
      console.warn = (...args: unknown[]): void => {
        if (
          typeof args[0] === 'string' &&
          /^\[embeddings\] worker (failed|unavailable)/.test(args[0])
        ) {
          workerFallback = true
        }
        originalWarn(...args)
      }

      // Follow-up radar: its one-time AI check runs once after startup in the
      // normal app; do it now so it never lands inside a measurement window.
      await followupRadarScan()

      // Fresh renderer against the fully seeded mailbox.
      const win = getWin()
      if (!win || win.isDestroyed()) throw new Error('main window gone before the measurement')
      win.webContents.setBackgroundThrottling(false)
      win.webContents.reload()
      await ui.waitFor('seeded inbox rows', async () => {
        if (win.isDestroyed() || win.webContents.isLoadingMainFrame()) return false
        const rows = await ui.js<number>(
          'Number(document.querySelector("[data-mail-list-scroll] [aria-setsize]")?.getAttribute("aria-setsize"))'
        )
        return (rows ?? 0) >= Math.min(config.messages, 300)
      })
      win.show()
      win.focus()
      win.moveTop()
      app.focus({ steal: true })
      await wait(config.settleMs)

      await ui.js('document.dispatchEvent(new CustomEvent("noctua:probe-enable")); true')
      const probeActive = await ui.js<boolean>(
        'Boolean(window.__noctuaProbe && window.__noctuaProbe.isActive())'
      )
      if (!probeActive) throw new Error('renderer render probe did not activate')
      console.log(`[contention] Measuring ${config.scenario} over ${config.rounds} action rounds`)
      push('diagnostics:request', { action: 'reset' })

      const initialTriagePending = countTriagePending(db)
      const initialEmbedPending = embeddingIndexer.getStatus().pending

      // --- Measurement window ---------------------------------------------------
      metrics.reset()
      const loopbackBefore = loopback.stats()
      const sampler = new ProcessSampler(() => app.getAppMetrics())
      const loop = monitorEventLoopDelay({ resolution: 1 })
      loop.enable()
      const loopWindows: LoopWindow[] = []
      const timeline: ProgressPoint[] = []
      const resourceSamples: ResourceSample[] = []
      const hasThreadCpu = typeof process.threadCpuUsage === 'function'
      let lastThreadCpu = hasThreadCpu ? process.threadCpuUsage!() : null
      let lastThreadAt = Date.now()
      let ingestReplayed = 0
      let ingestBatches = 0

      const windowStartPerf = performance.now()
      let loopWindowStart = windowStartPerf
      const recordProgress = (): void => {
        const c = metrics.snapshot().counters
        timeline.push({
          elapsedMs: Math.round(performance.now() - windowStartPerf),
          triageStarted: c['ai.job.started'] ?? 0,
          triageCompleted: c['ai.job.triage.completed'] ?? 0,
          triageRetries: (c['ai.job.retryTransient'] ?? 0) + (c['ai.job.retryPermanent'] ?? 0),
          triageFailedPermanently: c['ai.job.failedPermanently'] ?? 0,
          triagePending: countTriagePending(db),
          embedIndexed: c['ai.embed.indexed'] ?? 0,
          embedPending: embeddingIndexer.getStatus().pending,
          ingestReplayed,
          loopbackRequests: loopback.stats().requestsReceived - loopbackBefore.requestsReceived,
          stubBatches: stubEmbed?.stats().batches ?? 0
        })
      }
      const resourceTimer = setInterval(() => {
        const s = sampler.sample()
        let mainThreadCpuPct: number | null = null
        let otherThreadsCpuPct: number | null = null
        if (lastThreadCpu && hasThreadCpu) {
          const current = process.threadCpuUsage!()
          const elapsedMs = Math.max(1, Date.now() - lastThreadAt)
          const threadMs =
            (current.user - lastThreadCpu.user + (current.system - lastThreadCpu.system)) / 1000
          mainThreadCpuPct = round1((Math.max(0, threadMs) / elapsedMs) * 100)
          otherThreadsCpuPct = round1(Math.max(0, s.mainCpuPct - mainThreadCpuPct))
          lastThreadCpu = current
          lastThreadAt = Date.now()
        }
        resourceSamples.push({
          elapsedMs: Math.round(performance.now() - windowStartPerf),
          mainCpuPct: s.mainCpuPct,
          mainThreadCpuPct,
          otherThreadsCpuPct,
          appCpuPct: s.appCpuPct,
          rendererCpuPct: s.rendererCpuPct,
          gpuCpuPct: s.gpuCpuPct,
          rssMb: s.rssMb,
          appMemMb: s.appMemMb,
          sqlCalls: s.sqlCalls,
          sqlMs: s.sqlMs,
          ipcCalls: s.ipcCalls,
          ipcMs: s.ipcMs
        })
        recordProgress()
        if (performance.now() - loopWindowStart >= LOOP_WINDOW_MS) {
          loopWindows.push({
            elapsedMs: Math.round(performance.now() - windowStartPerf),
            p99Ms: round2(loop.percentile(99) / 1e6),
            maxMs: round2(loop.max / 1e6)
          })
          loop.reset()
          loopWindowStart = performance.now()
        }
      }, RESOURCE_SAMPLE_MS)

      // --- Background replay per scenario ---------------------------------------
      if (spec.triage) aiQueue.start()
      if (spec.embed) embeddingIndexer.kick()
      const ingestTimer = spec.ingest
        ? setInterval(() => {
            // What a sync burst leaves behind once the network part is done:
            // production ingest, then the production pushes and the coalesced
            // kicks of the sync engine's callback. No IMAP connection involved.
            const keys: string[] = []
            push('sync:state', { accountId: target.accountId, state: 'syncing', detail: null })
            db.transaction(() => {
              for (let i = 0; i < config.ingestBatch; i++) {
                const res = ingestSyntheticMessage(
                  target.accountId,
                  target.inboxFolderId,
                  Date.now()
                )
                if (res) keys.push(res.threadKey)
              }
            })()
            ingestReplayed += keys.length
            ingestBatches += 1
            push('messages:changed', {
              accountId: target.accountId,
              folderId: target.inboxFolderId,
              threadKeys: keys
            })
            push('sync:state', { accountId: target.accountId, state: 'idle', detail: null })
            aiQueue.kick()
            embeddingIndexer.kick()
            updateBadge()
          }, config.ingestMs)
        : null

      await wait(RAMP_MS)

      // --- The action script: identical in every scenario ------------------------
      const interactionSamples: Record<string, number[]> = {}
      const renders: Record<string, number> = {}
      const frames: number[] = []
      let wheelFallback = false
      const actionOrder: string[] = []
      const groups = Math.min(config.rounds, Math.floor((config.messages - 1) / 4))
      const probeSnapshot = async (): Promise<ProbeSnapshot | null> =>
        ui.js<ProbeSnapshot | null>('window.__noctuaProbe ? window.__noctuaProbe.snapshot() : null')
      const probeReset = async (): Promise<void> => {
        await ui.js('window.__noctuaProbe && window.__noctuaProbe.reset(); true')
      }
      const frameWindow = async (open: boolean): Promise<void> => {
        await ui.js(
          `window.__noctuaProbe && window.__noctuaProbe.${open ? 'startFrames' : 'stopFrames'}(); true`
        )
      }
      const collect = (phase: string, snapshot: ProbeSnapshot | null): void => {
        for (const sample of snapshot?.interactions ?? []) {
          const key = `probe.${phase}.${sample.name}`
          const list = (interactionSamples[key] ??= [])
          if (list.length < MAX_RAW_SAMPLES) list.push(sample.ms)
          for (const [name, count] of Object.entries(sample.renders ?? {})) {
            renders[name] = (renders[name] ?? 0) + count
          }
        }
      }
      const runPhase = async (phase: string, fn: () => Promise<void>): Promise<void> => {
        await probeReset()
        await fn()
        collect(phase, await probeSnapshot())
      }

      for (let round = 0; round < config.rounds; round++) {
        // Folder tabs: 0 = Inbox, 1 = Sent, 2 = Spam
        await runPhase('folderSwitch', async () => {
          for (const tabIndex of [1, 0, 1, 2, 0]) {
            if (!(await ui.clickSelector('.mailbox-tab', tabIndex))) {
              throw new Error(`Failed to click .mailbox-tab[${tabIndex}]`)
            }
            await ui.waitFor(
              `mailbox tab ${tabIndex} to be selected by the click`,
              async () =>
                (await ui.js<boolean>(
                  `document.querySelectorAll('.mailbox-tab')[${tabIndex}]?.getAttribute('aria-pressed') === 'true'`
                )) === true
            )
            await wait(250)
          }
        })
        // Descending groups keep the j/k script from warming rows targeted in
        // later rounds. A small inbox can reuse groups in a long run.
        const firstRow = 1 + (groups - 1 - (round % groups)) * 4
        const rows = [firstRow, firstRow + 1, firstRow + 2, firstRow + 3]
        await runPhase('threadOpen', async () => {
          for (const rowIndex of [...rows, ...rows]) {
            await ui.clickThreadRow(rowIndex)
            await wait(250)
          }
        })
        await runPhase('keyboard', async () => {
          for (let i = 0; i < 30; i++) await ui.sendKey('j', 45)
          for (let i = 0; i < 10; i++) await ui.sendKey('k', 45)
          await wait(150)
        })
        await runPhase('scroll', async () => {
          await frameWindow(true)
          const before = await ui.listScrollTop()
          for (let i = 0; i < 14; i++) {
            if (!(await ui.wheelOverList(220))) throw new Error('Could not wheel over the list')
            await wait(30)
          }
          await wait(220)
          if ((await ui.listScrollTop()) <= before) {
            // Synthetic wheel input was swallowed: real scrollTop steps still
            // measure scroll rendering work, and the report says so.
            wheelFallback = true
            for (let i = 0; i < 14; i++) {
              await ui.js(
                '(() => { const el = document.querySelector("[data-mail-list-scroll]"); if (el) el.scrollTop += 220; return true })()'
              )
              await wait(30)
            }
            await wait(220)
          }
          if ((await ui.listScrollTop()) <= before) throw new Error('List did not scroll')
          await frameWindow(false)
          for (const f of (await probeSnapshot())?.frames ?? []) frames.push(f.ms)
        })
        actionOrder.push('folderSwitch', 'threadOpen', 'keyboard', 'scroll')
        await wait(300)
      }

      // --- End of window: progress and resources BEFORE anything is stopped ------
      clearInterval(resourceTimer)
      if (ingestTimer) clearInterval(ingestTimer)
      // Final progress point: the classifier reads the last timeline point.
      recordProgress()
      if (performance.now() - loopWindowStart >= 500) {
        loopWindows.push({
          elapsedMs: Math.round(performance.now() - windowStartPerf),
          p99Ms: round2(loop.percentile(99) / 1e6),
          maxMs: round2(loop.max / 1e6)
        })
      }
      loop.disable()
      const wallMs = Math.round(performance.now() - windowStartPerf)
      const finalSnap = metrics.snapshot()
      const loopbackAfter = loopback.stats()
      const stubStats = stubEmbed?.stats() ?? null
      const embedStatus = embeddingIndexer.getStatus()
      const pendingAtEnd = countTriagePending(db)
      console.warn = originalWarn

      const renderer = await collectRenderer(push)
      const c = finalSnap.counters
      const classify = (
        enabled: boolean,
        initialEligible: number,
        completed: number,
        pick: (p: ProgressPoint) => { completed: number; remaining: number }
      ): SubsystemProgressSummary =>
        classifySubsystemProgress({
          enabled,
          initialEligible,
          finalVerifiedCompleted: completed,
          durationMs: wallMs,
          starvationThresholdMs: 1_500,
          timeline: timeline.map((p) => ({
            elapsedMs: p.elapsedMs,
            completed: pick(p).completed,
            remaining: pick(p).remaining,
            retries: 0,
            skippedUnavailable: 0,
            blockedBreaker: 0,
            blockedBudget: 0,
            failedPermanently: 0,
            errors: 0
          }))
        })

      const triageCompleted = c['ai.job.triage.completed'] ?? 0
      const embedIndexed = c['ai.embed.indexed'] ?? 0
      let backendUsed: ContentionLaunchReport['modelResource']['backendUsed'] = 'not_used'
      if (workerFallback) backendUsed = 'in_process_fallback'
      else if (embedIndexed > 0) {
        backendUsed =
          embeddingRoute === 'production_onnx_worker' ? 'worker_thread' : 'in_process_stub'
      }
      const embedBatch = finalSnap.timings.find((t) => t.name === 'ai.embed.batch') ?? null
      const kind: ModelResourceKind =
        embeddingRoute === 'production_onnx_worker'
          ? 'production_onnx_worker_thread'
          : spec.triage && embeddingRoute
            ? 'mixed_mock'
            : spec.triage
              ? 'loopback_chat_mock'
              : embeddingRoute
                ? 'stub_embedding'
                : 'none'

      const report: ContentionLaunchReport = {
        format: 'noctua-foreground-contention/1',
        status: 'completed',
        unavailableReason: null,
        createdAt: new Date().toISOString(),
        labels: labelsFor(spec, embeddingRoute),
        config: configBlock(config),
        isolation,
        dataset: {
          syntheticMessages: config.messages,
          seededMs,
          initialTriagePending,
          initialEmbedPending
        },
        window: { wallMs, rounds: config.rounds, actionOrder, wheelFallback },
        interactions: {},
        interactionSamples,
        renders,
        frames: dist(frames),
        longTasks: renderer.longTasks ?? { count: 0, totalMs: 0, maxMs: 0, recent: [] },
        mainLoop: {
          resolutionMs: 1,
          windowMs: LOOP_WINDOW_MS,
          windows: loopWindows,
          p99MaxMs: loopWindows.length
            ? round2(Math.max(...loopWindows.map((w) => w.p99Ms)))
            : null,
          p99MedianMs: loopWindows.length
            ? percentileOf(
                loopWindows.map((w) => w.p99Ms),
                0.5
              )
            : null,
          maxMs: loopWindows.length ? round2(Math.max(...loopWindows.map((w) => w.maxMs))) : null
        },
        appResources: {
          sampleIntervalMs: RESOURCE_SAMPLE_MS,
          samples: resourceSamples,
          summary: summarizeResources(resourceSamples)
        },
        modelResource: {
          kind,
          cpuSeparable: false,
          loopback: loopbackDelta(loopbackAfter, loopbackBefore),
          stubEmbed: stubStats
            ? {
                batches: stubStats.batches,
                texts: stubStats.texts,
                totalMs: stubStats.totalMs,
                meanBatchMs: stubStats.meanBatchMs
              }
            : null,
          embedBatch,
          backendUsed,
          note:
            embeddingRoute === 'in_process_stub'
              ? 'Stub embedding batches and the loopback chat mock run on the main process event loop: their CPU is part of mainCpuPct and cannot be separated. Their service times are configured constants, not model latency.'
              : embeddingRoute === 'production_onnx_worker'
                ? `Production embedding backend: ${backendUsed}. Batch time includes scheduling and any cold model load. App CPU and RSS include the worker and native ONNX threads. Other-thread CPU also includes unrelated Electron threads.`
                : spec.triage
                  ? 'The loopback chat mock runs on the main process event loop: its CPU is part of mainCpuPct and cannot be separated. Its service time is a configured constant, not model latency.'
                  : 'No model resource was used in this launch.'
        },
        jobProgress: {
          triage: spec.triage
            ? {
                ...classify(true, initialTriagePending, triageCompleted, (p) => ({
                  completed: p.triageCompleted,
                  remaining: p.triagePending
                })),
                started: c['ai.job.started'] ?? 0,
                pendingAtEnd
              }
            : null,
          embeddings:
            spec.embed && embeddingRoute
              ? {
                  ...classify(true, initialEmbedPending, embedIndexed, (p) => ({
                    completed: p.embedIndexed,
                    remaining: p.embedPending
                  })),
                  indexed: embedIndexed,
                  messages: c['ai.embed.messages'] ?? 0,
                  pendingAtEnd: embedStatus.pending
                }
              : null,
          ingest: spec.ingest ? { replayedMessages: ingestReplayed, batches: ingestBatches } : null,
          aiAnnotatedPushes: c['push.ai:annotated'] ?? 0,
          messagesChangedPushes: c['push.messages:changed'] ?? 0,
          timeline
        },
        mainMetrics: {
          counters: c,
          gauges: finalSnap.gauges,
          ipcTimings: finalSnap.timings.filter((t) => t.name.startsWith('ipc.')),
          aiTimings: finalSnap.timings.filter((t) => t.name.startsWith('ai.'))
        },
        rendererIpc: renderer.ipc ?? [],
        rendererCounters: { ...(renderer.counters ?? {}) },
        performanceBudgets: diagnostics.status().budgets,
        caveats: [
          'Mock scenarios (labels.model = mock) measure the app-side path only: scheduling, SQLCipher/WAL writes, IPC pushes and renderer invalidation. They are not inference evidence and contain no model CPU/GPU cost.',
          'Interaction percentiles are exact nearest-rank values over the kept samples of this launch; across launches use the aggregated report (scripts/perf-contention.mjs).',
          `Main-loop p99/max come from a 1 ms event-loop histogram read every ${LOOP_WINDOW_MS} ms during the window.`,
          "The sync part of sync_ai is an ingest replay (production ingest + production push path with the engine callback's coalesced kicks); no IMAP connection or network sync is exercised.",
          'The follow-up radar scan and the setup phase run before the window; counters, loopback and stub stats start at the window start.',
          'Idle and embed-only launches use the identical inbox with no pending triage work (the discovery of the setup phase is pre-completed), so the production queue kick that follows a read-marking click has nothing to do; triage launches leave the synthetic backlog pending.'
        ]
      }
      // Production paint timings (exact renderer samples) join the probe series.
      for (const sample of renderer.samples ?? []) {
        if (!sample.name.startsWith('ui.')) continue
        const list = (interactionSamples[sample.name] ??= [])
        if (list.length < MAX_RAW_SAMPLES) list.push(sample.ms)
      }
      for (const [key, values] of Object.entries(interactionSamples)) {
        report.interactions[key] = dist(values)
      }
      // Evidence that the triage path stayed on the mock: every text-model
      // response comes from the mock; the last request may still be in transit.
      const textRequests =
        (c['ai.provider.request.chat.background'] ?? 0) +
        (c['ai.provider.request.chat.foreground'] ?? 0)
      const loopbackSeen = report.modelResource.loopback?.requestsReceived ?? 0
      const missing = [
        (interactionSamples['probe.folderSwitch.pointer']?.length ?? 0) !== config.rounds * 5
          ? 'missing observed mailbox tab input'
          : null,
        (interactionSamples['probe.threadOpen.pointer']?.length ?? 0) !== config.rounds * 8
          ? 'missing observed thread row input'
          : null,
        (interactionSamples['probe.keyboard.key']?.length ?? 0) !==
        Math.min(config.rounds * 40, MAX_RAW_SAMPLES)
          ? 'missing observed keyboard input'
          : null,
        ['ipc.threads:list', 'ipc.threads:get'].some(
          (name) => !finalSnap.timings.some((t) => t.name === name && t.count > 0)
        )
          ? 'missing expected mail IPC timings'
          : null,
        report.appResources.summary.sqlCalls === 0 ? 'missing native SQL samples' : null,
        spec.triage && (!triageCompleted || !loopbackSeen)
          ? 'triage made no progress through loopback'
          : null,
        spec.embed && !embedIndexed ? 'embedding indexer made no progress' : null,
        spec.ingest && !ingestReplayed ? 'sync replay ingested no messages' : null,
        !spec.triage && triageCompleted ? 'unexpected triage replay' : null,
        !spec.embed && embedIndexed ? 'unexpected embedding replay' : null,
        embeddingRoute === 'production_onnx_worker' && backendUsed !== 'worker_thread'
          ? 'production embedding worker did not complete the run'
          : null
      ].filter(Boolean)
      if (textRequests > loopbackSeen) {
        report.caveats.push(
          `At capture the app had admitted ${textRequests} chat requests and the mock had received ${loopbackSeen}.`
        )
      }
      if (missing.length > 0) {
        report.status = 'failed'
        report.unavailableReason = missing.join(', ')
      }
      writeReport(report, outPath)
      exitWith(report.status === 'completed' ? 0 : 1)
    } catch (error) {
      console.error('[contention] FAILED:', error)
      try {
        writeReport(
          {
            ...emptyReport(
              'failed',
              error instanceof Error ? error.message : String(error),
              config,
              activeSpec,
              null
            ),
            isolation
          },
          outPath
        )
      } catch {
        // the report is best effort; the exit code carries the failure
      }
      exitWith(1)
    }
  })()
}
