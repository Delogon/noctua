import { randomBytes } from 'node:crypto'
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { cpus, loadavg, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import type Database from 'better-sqlite3-multiple-ciphers'
import type { PushChannel, PushPayload } from '@shared/ipc-contract'

type WindowPushFn = <C extends PushChannel>(channel: C, payload: PushPayload<C>) => void
import { __setTestDb } from '../db'
import { loadVecExtension, openEncrypted } from '../db/encryption'
import { runMigrations } from '../db/migrate'
import { configureCache, optimizeDb } from '../db/optimize'
import { getThreadMessages, listFolders, listThreads, mboxCounts } from '../db/repos/threads'
import { instrumentDb } from '../diagnostics/db-profiler'
import { metrics, type MetricsSnapshot } from '../diagnostics/metrics'
import { ProcessSampler, type AppProcessMetric, type ProcessSample } from '../diagnostics/sampler'
import { storeBody, upsertEnvelope, type EnvelopeData } from '../mail/ingest'
import { setLocalOnly } from '../privacy'
import { searchSemantic } from '../search'
import { EMBEDDING_DIMS, EMBEDDING_MODEL } from '../ai/embed-model'
import {
  EmbeddingIndexer,
  embedQuery as productionEmbedQuery,
  setEmbedBackend,
  type EmbedBackend
} from '../ai/embeddings'
import {
  createProfile,
  deleteProfile,
  getClient,
  getProfile,
  setTaskAssignment
} from '../ai/providers/registry'
import { AiQueue, TRIAGE_WINDOW_MS } from '../ai/queue'
import { PROMPT_VERSION } from '../ai/triage'

// Opt-in synthetic background AI contention workload for performance runs.
//
// Compares an 'idle' baseline against active background triage (AiQueue) and
// embedding (EmbeddingIndexer) on byte-for-byte identical copies of a
// deterministic synthetic SQLCipher + WAL + sqlite-vec mailbox.
//
// Key separation invariants:
// 1. Stub backends measure app-side scheduling, DB/WAL/vec0 and main-thread
//    serialization contention ONLY — never ONNX or LLM inference CPU/GPU.
// 2. Real local inference is strictly opt-in, explicitly labeled, forbids
//    downloads (local_files_only / privacy.localOnly=1), and refuses installed
//    Noctua userData profiles. It never re-implements a backend: the
//    'production_onnx' embedding mode installs NO backend at all and lets
//    src/main/ai/embeddings.ts select its own (the WorkerEmbedder worker thread
//    in Electron, the in-process extractor under plain Node/Vitest), so the
//    measured code is exactly the production code path.
// 3. Default main-process SQLite probes are NOT equivalent to Chromium renderer
//    frame responsiveness; an external ForegroundObserver can be injected by
//    Electron/renderer instrumentation without changing this workload harness.
//
// Proposed minimal integration seam for src/main/index.ts (owned by coordinator):
//   if (isDev && process.env.NOCTUA_AI_CONTENTION_DEV === '1') {
//     void import('./dev/ai-contention-workload').then(({ startDevContentionRun }) =>
//       startDevContentionRun({ foregroundObserver, getAppMetrics: () => app.getAppMetrics() })
//     )
//   }

export type WorkloadState =
  'idle' | 'active_triage_only' | 'active_embed_only' | 'active_triage_and_embed'

export type TriageBackendMode =
  | 'none'
  | 'loopback_http_stub'
  | 'injected_client_stub'
  | 'local_openai_server'
  /** Loopback server that also answers POST /v1/systemone: exercises the nested
   *  per-question fan-out (decideEach) of hybrid triage AND the generative write. */
  | 'loopback_systemone_stub'

export type EmbeddingBackendMode = 'none' | 'in_process_stub' | 'production_onnx'

export type ContentionScope =
  | 'idle_baseline'
  | 'app_scheduling_and_db_only'
  | 'real_local_embedding_production_backend'
  | 'real_local_text_and_embedding'

export type StarvationClassification =
  | 'none'
  | 'provider_unavailable'
  | 'retrying_or_breaker'
  | 'budget_blocked'
  | 'sustained_starvation'

export type PhaseOutcomeStatus = 'completed' | 'timed_out' | 'unavailable'
export type ForegroundObserverKind =
  'injected_external' | 'synthetic_main_sqlite_probes' | 'synthetic_main_ai_probes'
export type LoopbackFaultMode = 'ok' | 'transient_503' | 'transient_429' | 'invalid_json'

export interface ForegroundProbeSample {
  op: string
  startedAt: number
  finishedAt: number
  latencyMs: number
  meta?: Record<string, number | boolean>
  error: string | null
}

export interface ForegroundObserverContext {
  phaseId: string
  workloadState: WorkloadState
  triageMode: TriageBackendMode
  embeddingMode: EmbeddingBackendMode
  contentionScope: ContentionScope
  startedAt: number
  signal: AbortSignal
}

export interface ForegroundObserver {
  readonly kind: ForegroundObserverKind
  readonly name: string
  onPhaseStart?(ctx: ForegroundObserverContext): void | Promise<void>
  probe?(
    ctx: ForegroundObserverContext,
    tickIndex: number
  ): Promise<ForegroundProbeSample[]> | ForegroundProbeSample[]
  onPhaseEnd?(
    ctx: ForegroundObserverContext
  ):
    | void
    | Record<string, number | boolean | null>
    | Promise<void | Record<string, number | boolean | null>>
}

/** Per-endpoint counters of the loopback mock (ground truth, independent of app metrics). */
export interface LoopbackEndpointStats {
  requests: number
  ok: number
  errors: number
  inFlightPeak: number
  totalServerMs: number
  /** Time a request waited before the mock started processing it (> 0 only with serverConcurrency). */
  queueWaitP50Ms: number
  queueWaitP95Ms: number
  queueWaitMaxMs: number
}

export interface LoopbackServerStats {
  /** Totals over all endpoints (kept for the existing reports/tests) */
  requestsReceived: number
  responsesOk: number
  responsesError: number
  inFlightPeak: number
  totalServerMs: number
  meanServerMs: number
  /** Nested System One requests (one per triage question in 'per-question' mode) */
  systemOne: LoopbackEndpointStats
  /** Chat-completions requests: background triage/events writes + foreground probes */
  chatCompletions: LoopbackEndpointStats
  /** Requests addressed to the foreground probe model (what a user-initiated call pays) */
  foregroundProbe: LoopbackEndpointStats & { latencyP50Ms: number; latencyP95Ms: number }
  /** Configured serial capacity of the mock (1 emulates a serial local model runner) */
  serverConcurrency: number
}

export interface LoopbackTriageServer {
  readonly baseUrl: string
  readonly port: number
  stats(): LoopbackServerStats
  close(): Promise<void>
}

export interface StubEmbedStats {
  batches: number
  texts: number
  totalMs: number
  meanBatchMs: number
  /** Foreground ('query') requests through the production embed() path */
  queryRequests: number
  queryLatencyP50Ms: number
  queryLatencyP95Ms: number
  /** Background ('passage') batches */
  passageRequests: number
}

export interface ProgressPoint {
  t: number
  elapsedMs: number
  triageStarted: number
  triageCompleted: number
  triageRetries: number
  triageSkippedNoClient: number
  triageBlockedBreaker: number
  triageBlockedBudget: number
  triageFailedPermanently: number
  triageRunning: number
  estimatedTriageRemaining: number
  embedMessages: number
  embedIndexed: number
  embedSkippedUnavailable: number
  embedUnavailable: number
  embedErrors: number
  embedRunning: number
  embedLastScanRows: number
  estimatedEmbedRemaining: number
}

export interface SubsystemProgressSummary {
  enabled: boolean
  initialEligible: number
  completed: number
  finalVerifiedCompleted: number
  finalEstimatedRemaining: number
  throughputPerSec: number
  longestZeroProgressMs: number
  starvation: StarvationClassification
  retries: number
  skippedUnavailable: number
  blockedBreaker: number
  blockedBudget: number
  failedPermanently: number
  errors: number
}

export interface OpLatencySummary {
  op: string
  count: number
  errors: number
  minMs: number
  meanMs: number
  p50Ms: number
  p95Ms: number
  p99Ms: number
  maxMs: number
}

export interface SamplerSummary {
  sampleCount: number
  loopP50MaxMs: number
  loopP99MedianMs: number
  loopP99MaxMs: number
  loopMaxMs: number
  mainCpuMeanPct: number
  mainCpuMaxPct: number
  rssMaxMb: number
  heapUsedMaxMb: number
  sqlCallsTotal: number
  sqlMsTotal: number
  ipcCallsTotal: number
  ipcMsTotal: number
}

export interface PhaseResult {
  phaseId: string
  status: PhaseOutcomeStatus
  unavailableReason: string | null
  workloadState: WorkloadState
  triageMode: TriageBackendMode
  embeddingMode: EmbeddingBackendMode
  contentionScope: ContentionScope
  foregroundObserverKind: ForegroundObserverKind
  foregroundObserverName: string
  startedAt: number
  endedAt: number
  durationMs: number
  dataset: {
    totalMessages: number
    initialTriageEligible: number
    initialEmbedEligible: number
    initialEmbedPending: number
    finalTriageAnnotated: number
    finalEmbedIndexed: number
    finalEmbedPending: number
  }
  progress: {
    triage: SubsystemProgressSummary
    embeddings: SubsystemProgressSummary
    aiAnnotatedPushes: number
    timeline: ProgressPoint[]
    timelineTruncated: boolean
  }
  foreground: {
    byOp: OpLatencySummary[]
    sampleCount: number
    samplesTruncated: boolean
    rawSamples: ForegroundProbeSample[]
    observerSummary: Record<string, number | boolean | null> | null
  }
  sampler: {
    summary: SamplerSummary
    samplesTruncated: boolean
    samples: ProcessSample[]
  }
  aiTimings: {
    queueDiscoverMs: MetricsSnapshot['timings'][number] | null
    triageJobMs: MetricsSnapshot['timings'][number] | null
    embedPendingQueryMs: MetricsSnapshot['timings'][number] | null
    embedBatchMs: MetricsSnapshot['timings'][number] | null
    embedWriteTxMs: MetricsSnapshot['timings'][number] | null
    /** Queue-wait / service / request timings published by the local AI scheduler
     *  (ai.provider.*). Empty until the scheduler exists — the report then relies on
     *  the loopback server's own request counts. */
    provider: MetricsSnapshot['timings']
  }
  metricsCounters: Record<string, number>
  metricsGauges: Record<string, number>
  backendStats: {
    loopbackServer: LoopbackServerStats | null
    stubEmbed: StubEmbedStats | null
  }
}

export interface OpLatencyDelta {
  op: string
  idleP50Ms: number
  activeP50Ms: number
  deltaP50Ms: number
  idleP95Ms: number
  activeP95Ms: number
  deltaP95Ms: number
  idleP99Ms: number
  activeP99Ms: number
  deltaP99Ms: number
  idleMaxMs: number
  activeMaxMs: number
  deltaMaxMs: number
  idleCount: number
  activeCount: number
}

export interface PhaseComparison {
  baselinePhaseId: string
  activePhaseId: string
  workloadState: WorkloadState
  triageMode: TriageBackendMode
  embeddingMode: EmbeddingBackendMode
  contentionScope: ContentionScope
  status: PhaseOutcomeStatus
  foregroundDeltas: OpLatencyDelta[]
  samplerDelta: {
    idleLoopP99MaxMs: number
    activeLoopP99MaxMs: number
    deltaLoopP99MaxMs: number
    idleLoopMaxMs: number
    activeLoopMaxMs: number
    deltaLoopMaxMs: number
    idleMainCpuMeanPct: number
    activeMainCpuMeanPct: number
    deltaMainCpuMeanPct: number
    idleSqlMsTotal: number
    activeSqlMsTotal: number
    deltaSqlMsTotal: number
  }
  triageProgress: SubsystemProgressSummary
  embedProgress: SubsystemProgressSummary
}

export interface AiContentionPhaseSpec {
  phaseId?: string
  workloadState: WorkloadState
  triageMode?: TriageBackendMode
  embeddingMode?: EmbeddingBackendMode
  /** Override duration for this specific phase */
  durationMs?: number
  /** Fault injection for loopback_http_stub verification */
  loopbackFaultMode?: LoopbackFaultMode
  /** Optional explicit safe local model cache dir for the production_onnx mode */
  modelCacheDir?: string
  /** Optional explicit loopback local OpenAI-compatible server for real local text-model mode */
  localLlmBaseUrl?: string
  localLlmModel?: string
  /** When true on triage phase, intentionally leaves triage provider unconfigured to verify unavailable classification */
  simulateUnavailableProvider?: boolean
  /** Serial request capacity of the loopback mock (1 = serial local model runner). */
  serverConcurrency?: number
  /** Also probe foreground AI requests (chat completion + query embedding) on the same resource. */
  foregroundAi?: boolean
  foregroundAiIntervalMs?: number
  /** Continuous interactive input: a foreground request on every probe tick. */
  foregroundAiEveryTick?: boolean
}

export interface AiContentionRunOptions {
  messages?: number
  /** Guarantee at least this many recent unannotated Inbox messages so triage stays active */
  minTriageEligible?: number
  seed?: number
  phaseDurationMs?: number
  probeIntervalMs?: number
  sampleIntervalMs?: number
  starvationThresholdMs?: number
  teardownTimeoutMs?: number
  hardTimeoutMs?: number
  loopbackLatencyMs?: number
  loopbackJitterMs?: number
  stubEmbedBatchLatencyMs?: number
  /** Default phases when omitted: idle + active_triage_and_embed (stub) */
  phases?: AiContentionPhaseSpec[]
  /** Optional externally injected foreground/renderer observer (pending instrumentation seam) */
  foregroundObserver?: ForegroundObserver | null
  /** Optional Electron app.getAppMetrics() hook for ProcessSampler */
  getAppMetrics?: (() => AppProcessMetric[]) | null
  /** Optional path to write bounded JSON report */
  outPath?: string
  /** Optional override for temporary base directory (defaults to os.tmpdir()) */
  tempRootDir?: string
  /** Optional concurrency caveat notes reported by caller */
  concurrencyCaveats?: string[]
  /** Optional flag: when true, skip creating a loopback HTTP server and rely on injected OpenAI client seam (tests) */
  useInjectedTriageClient?: boolean
  /** Serial request capacity of the loopback mock for every phase (1 = serial local runner). */
  serverConcurrency?: number
  /** Probe foreground AI requests (chat completion + query embedding) in every phase. */
  foregroundAiProbe?: boolean
  /** Cadence of the foreground AI probes (default: every probe tick). */
  foregroundAiIntervalMs?: number
  /** Service time of the mock for foreground probe requests (default: loopbackLatencyMs). */
  foregroundAiLatencyMs?: number
  /**
   * Live-window lifecycle seam (isolated Electron measurement launches ONLY):
   * when set, the DB singleton is restored to this open instance instead of null
   * between phases, so a running measurement window never sees getDb() throw or
   * point at a closed handle. Never pass a real user profile DB here. Default
   * null keeps the plain-Node/test behaviour unchanged.
   */
  fallbackDb?: Database.Database | null
  /**
   * Forward background ai:annotated pushes to the live measurement window so
   * completed triage jobs cause real renderer invalidation load (production
   * push path). Ignored when null (tests).
   */
  windowPush?: WindowPushFn | null
}

export interface AiContentionReport {
  format: 'noctua-ai-contention/1'
  createdAt: string
  environment: {
    platform: string
    arch: string
    nodeVersion: string
    electronVersion: string | null
    cpuModel: string
    cpuCount: number
    loadAvgAtStart: number[]
    loadAvgAtEnd: number[]
  }
  config: {
    messages: number
    minTriageEligible: number
    seed: number
    phaseDurationMs: number
    probeIntervalMs: number
    sampleIntervalMs: number
    starvationThresholdMs: number
    loopbackLatencyMs: number
    stubEmbedBatchLatencyMs: number
    /** 0 = unlimited concurrency of the loopback mock */
    serverConcurrency?: number
    foregroundAiProbe?: boolean
    foregroundAiIntervalMs?: number
  }
  seedTiming: {
    seedMs: number
    optimizeMs: number
  }
  phases: PhaseResult[]
  comparisons: PhaseComparison[]
  measurementCaveats: string[]
}

const MAX_TIMELINE_POINTS = 240
const MAX_SAMPLER_SAMPLES = 240
const MAX_FOREGROUND_SAMPLES = 1_000
const MAX_LOOPBACK_BODY_BYTES = 256 * 1024

const WORDS =
  'rechnung angebot termin projekt meeting bericht update frage antwort danke bitte woche montag freitag kunde team release budget planung vertrag lieferung'.split(
    ' '
  )

const SYNTHETIC_CATEGORIES = [
  'work',
  'personal',
  'transactional',
  'notifications',
  'newsletter'
] as const

const round2 = (n: number): number => Math.round(n * 100) / 100
const round1 = (n: number): number => Math.round(n * 10) / 10

function createRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function sentence(r: () => number, n: number): string {
  return Array.from({ length: n }, () => WORDS[Math.floor(r() * WORDS.length)]).join(' ')
}

function percentileFromSorted(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))
  return sorted[idx]
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  if (signal?.aborted) return Promise.resolve()
  return new Promise((resolvePromise) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      resolvePromise()
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolvePromise()
    }, ms)
    timer.unref?.()
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export function contentionScopeFor(
  workloadState: WorkloadState,
  triageMode: TriageBackendMode,
  embeddingMode: EmbeddingBackendMode
): ContentionScope {
  if (workloadState === 'idle') return 'idle_baseline'
  if (triageMode === 'local_openai_server') return 'real_local_text_and_embedding'
  if (embeddingMode === 'production_onnx') return 'real_local_embedding_production_backend'
  return 'app_scheduling_and_db_only'
}

const EMBEDDING_BACKEND_MODES: readonly EmbeddingBackendMode[] = [
  'none',
  'in_process_stub',
  'production_onnx'
]

/**
 * Strict parser for NOCTUA_AI_CONTENTION_EMBED_MODE. Unknown values (including the
 * removed duplicate 'in_process_onnx' / 'worker_thread_onnx' backends) fail loudly
 * instead of silently measuring a phase without any embedding backend.
 */
export function parseEmbeddingBackendMode(raw: string | undefined): EmbeddingBackendMode {
  const value = (raw ?? 'in_process_stub').trim()
  const match = EMBEDDING_BACKEND_MODES.find((mode) => mode === value)
  if (!match) {
    throw new Error(
      `Unknown NOCTUA_AI_CONTENTION_EMBED_MODE "${value}" (expected ${EMBEDDING_BACKEND_MODES.join(' | ')})`
    )
  }
  return match
}

/**
 * Refuses missing paths, installed Noctua userData directories, and uncached models
 * so real local ONNX runs never trigger network downloads or touch real user profiles.
 */
export function validateSafeLocalModelCacheDir(cacheDir: string | undefined):
  | { ok: true; cacheDir: string }
  | {
      ok: false
      reason:
        | 'missing_explicit_cache_dir'
        | 'installed_profile_forbidden'
        | 'unsafe_cache_path'
        | 'cached_model_not_found'
    } {
  const trimmed = cacheDir?.trim()
  if (!trimmed) return { ok: false, reason: 'missing_explicit_cache_dir' }
  const resolvedPath = resolve(trimmed)
  const insideProfileStorage = (path: string): boolean =>
    /(?:^|[/\\])(?:Library[/\\](?:Application Support|Containers|Group Containers)|AppData|\.config|\.noctua|\.local[/\\]share)(?:[/\\]|$)/i.test(path)
  if (insideProfileStorage(resolvedPath)) {
    return { ok: false, reason: 'installed_profile_forbidden' }
  }
  try {
    const canonical = realpathSync(resolvedPath)
    if (insideProfileStorage(canonical)) return { ok: false, reason: 'installed_profile_forbidden' }
    const model = join(canonical, EMBEDDING_MODEL)
    const onnx = join(model, 'onnx')
    for (const dir of [dirname(model), model, onnx]) {
      if (!lstatSync(dir).isDirectory()) return { ok: false, reason: 'unsafe_cache_path' }
    }
    for (const path of [
      join(model, 'config.json'),
      join(model, 'tokenizer.json'),
      join(model, 'tokenizer_config.json'),
      join(onnx, 'model_quantized.onnx')
    ]) {
      const info = lstatSync(path)
      if (!info.isFile() || info.nlink !== 1) return { ok: false, reason: 'unsafe_cache_path' }
      if (info.size === 0) return { ok: false, reason: 'cached_model_not_found' }
    }
    return { ok: true, cacheDir: canonical }
  } catch {
    return { ok: false, reason: 'cached_model_not_found' }
  }
}

/** Ensures opt-in local LLM URLs can only point to loopback interfaces. */
export function validateSafeLocalLlmUrl(
  rawUrl: string | undefined
): { ok: true; baseUrl: string } | { ok: false; reason: 'missing_url' | 'non_loopback_forbidden' } {
  const trimmed = rawUrl?.trim()
  if (!trimmed) return { ok: false, reason: 'missing_url' }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: 'non_loopback_forbidden' }
    }
    const host = parsed.hostname.toLowerCase()
    const allowed =
      host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
    if (!allowed) return { ok: false, reason: 'non_loopback_forbidden' }
    return { ok: true, baseUrl: parsed.toString().replace(/\/+$/, '') }
  } catch {
    return { ok: false, reason: 'non_loopback_forbidden' }
  }
}

/** Model name prefix that marks foreground probe requests in the loopback mock. */
export const FOREGROUND_PROBE_MODEL_PREFIX = 'fg-probe'

interface LoopbackEndpointAccumulator {
  requests: number
  ok: number
  errors: number
  inFlight: number
  inFlightPeak: number
  totalServerMs: number
  queueWaits: number[]
  latencies: number[]
}

/**
 * Deterministic loopback OpenAI-compatible HTTP server for text-model I/O contention.
 * Answers POST /chat/completions (triage/events writes, foreground probes) and
 * POST /v1/systemone (the nested per-question decision requests of hybrid triage).
 * `serverConcurrency: 1` processes one request at a time, FIFO — the behaviour of a
 * serial local model runner, which is what makes queue delay observable.
 */
export async function createLoopbackTriageServer(
  options: {
    latencyMs?: number
    jitterMs?: number
    faultMode?: LoopbackFaultMode
    retryAfterSec?: number
    seed?: number
    /** Serial request capacity; omitted = unlimited concurrency. */
    serverConcurrency?: number
    /** Service time for requests whose model starts with FOREGROUND_PROBE_MODEL_PREFIX. */
    foregroundLatencyMs?: number
  } = {}
): Promise<LoopbackTriageServer> {
  const latencyMs = Math.max(0, options.latencyMs ?? 20)
  const jitterMs = Math.max(0, options.jitterMs ?? 0)
  const faultMode = options.faultMode ?? 'ok'
  const retryAfterSec = Math.max(0, options.retryAfterSec ?? 1)
  const r = createRng(options.seed ?? 42)
  const serverConcurrency =
    options.serverConcurrency !== undefined
      ? Math.max(1, Math.floor(options.serverConcurrency))
      : Number.POSITIVE_INFINITY
  const foregroundLatencyMs = Math.max(0, options.foregroundLatencyMs ?? latencyMs)

  let requestsReceived = 0
  let responsesOk = 0
  let responsesError = 0
  let inFlight = 0
  let inFlightPeak = 0
  let totalServerMs = 0
  let closing = false
  const pendingTimers = new Set<NodeJS.Timeout>()

  const makeEndpoint = (): LoopbackEndpointAccumulator => ({
    requests: 0,
    ok: 0,
    errors: 0,
    inFlight: 0,
    inFlightPeak: 0,
    totalServerMs: 0,
    queueWaits: [],
    latencies: []
  })
  const systemOne = makeEndpoint()
  const chatCompletions = makeEndpoint()
  const foregroundProbe = makeEndpoint()

  const serverQueue: Array<{ start: () => void }> = []
  const admitNext = (): void => {
    while (inFlight < serverConcurrency && serverQueue.length > 0) serverQueue.shift()!.start()
  }

  interface ParsedBody {
    model?: unknown
    state?: unknown
    questions?: unknown
  }

  /**
   * Schema-valid System One answers. Values derive from a hash of the mail's
   * Subject line, so the eight per-question requests of one mail agree: every
   * third mail reports a request, which opens the generative write gate.
   */
  function syntheticAnswers(body: ParsedBody): Record<string, unknown> {
    const questions = (body.questions ?? {}) as Record<
      string,
      { type?: unknown; criteria?: unknown } | null
    >
    const state = String(body.state ?? '')
    const subjectLine =
      state.split('\n').find((line) => line.startsWith('Subject:')) ?? state.slice(0, 200)
    let seed = 2166136261
    for (let i = 0; i < subjectLine.length; i++) {
      seed ^= subjectLine.charCodeAt(i)
      seed = Math.imul(seed, 16777619) >>> 0
    }
    const out: Record<string, unknown> = {}
    for (const [name, question] of Object.entries(questions)) {
      const type = question?.type
      if (type === 'choice') {
        const criteria = (question?.criteria ?? {}) as Record<string, unknown>
        const keys = Object.keys(criteria)
        const choice = name === 'category' ? 'work' : (keys[0] ?? 'other')
        out[name] = {
          type: 'choice',
          choice,
          probabilities: Object.fromEntries(
            keys.map((k) => [k, k === choice ? 0.8 : 0.2 / keys.length])
          ),
          confidence: 0.75
        }
      } else if (type === 'noul') {
        const yes =
          name === 'has_request'
            ? seed % 3 === 0
            : name === 'addressed_to_me' || name === 'needs_reply'
        out[name] = { type: 'noul', noul: yes ? 0.9 : 0.1 }
      } else if (type === 'score') {
        const score = name === 'priority' ? seed % 5 : 0
        out[name] = {
          type: 'score',
          score,
          legend: {},
          probabilities: { [`p${score}`]: 1 },
          confidence: 0.7
        }
      } else {
        out[name] = { type: 'noul', noul: 0 }
      }
    }
    return out
  }

  const handleRequest = (req: IncomingMessage, res: ServerResponse): void => {
    if (closing) {
      res.statusCode = 503
      res.end('closing')
      return
    }
    const url = req.url ?? ''
    if (req.method === 'GET' && url.endsWith('/models')) {
      res.statusCode = 200
      res.setHeader('content-type', 'application/json')
      res.end(
        JSON.stringify({ object: 'list', data: [{ id: 'synthetic-triage-v1', object: 'model' }] })
      )
      return
    }
    const isSystemOne = req.method === 'POST' && url.endsWith('/systemone')
    if (req.method !== 'POST' || (!url.includes('/chat/completions') && !isSystemOne)) {
      res.statusCode = 404
      res.end('not found')
      return
    }

    requestsReceived += 1
    const seq = requestsReceived

    let bodyBytes = 0
    let oversized = false
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      bodyBytes += chunk.length
      if (bodyBytes > MAX_LOOPBACK_BODY_BYTES) oversized = true
      else chunks.push(chunk)
    })

    req.on('end', () => {
      let parsed: ParsedBody | null = null
      if (!oversized) {
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as ParsedBody
        } catch {
          // unparsable body → treated like an oversized one below
        }
      }
      const isForeground =
        typeof parsed?.model === 'string' && parsed.model.startsWith(FOREGROUND_PROBE_MODEL_PREFIX)
      const endpoint = isForeground ? foregroundProbe : isSystemOne ? systemOne : chatCompletions
      // Foreground probes are chat completions too: count them in both accumulators.
      const also = isForeground ? chatCompletions : null
      const receivedAt = performance.now()
      endpoint.requests += 1
      if (also) also.requests += 1
      let startAt = receivedAt

      const finish = (): void => {
        inFlight = Math.max(0, inFlight - 1)
        endpoint.inFlight = Math.max(0, endpoint.inFlight - 1)
        if (also) also.inFlight = Math.max(0, also.inFlight - 1)
        const serviceMs = performance.now() - startAt
        totalServerMs += serviceMs
        endpoint.totalServerMs += serviceMs
        if (also) also.totalServerMs += serviceMs
        endpoint.latencies.push(performance.now() - receivedAt)
        if (also) also.latencies.push(performance.now() - receivedAt)
        admitNext()
      }

      const send = (status: number, payload: unknown): void => {
        if (status >= 400) {
          responsesError += 1
          endpoint.errors += 1
          if (also) also.errors += 1
        } else {
          responsesOk += 1
          endpoint.ok += 1
          if (also) also.ok += 1
        }
        finish()
        res.statusCode = status
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(payload))
      }

      const respond = (): void => {
        if (closing || res.destroyed) {
          finish()
          return
        }
        if (faultMode === 'transient_503') {
          send(503, { error: { message: 'synthetic 503 overload' } })
          return
        }
        if (faultMode === 'transient_429') {
          res.setHeader('retry-after', String(retryAfterSec))
          send(429, { error: { message: 'synthetic 429 rate limit' } })
          return
        }
        if (isSystemOne) {
          if (faultMode === 'invalid_json' || !parsed) {
            send(200, {
              model: 'synthetic-decision-v1',
              answers: {},
              usage: { input_tokens: 1, output_tokens: 1 }
            })
            return
          }
          send(200, {
            model: 'synthetic-decision-v1',
            answers: syntheticAnswers(parsed),
            usage: { input_tokens: 240, output_tokens: 12 }
          })
          return
        }
        const category = SYNTHETIC_CATEGORIES[seq % SYNTHETIC_CATEGORIES.length]
        const content = isForeground
          ? JSON.stringify({ keywords: ['rechnung', 'meeting'] })
          : faultMode === 'invalid_json'
            ? 'not valid json {{{'
            : JSON.stringify({
                category,
                priority: (seq % 3) + 2,
                summary: `Synthetic triage verdict #${seq}`,
                action_items: [],
                needs_reply: false,
                addressed_to_me: true,
                confidence: 0.85
              })
        send(200, {
          id: `chatcmpl-synth-${seq}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: isForeground ? FOREGROUND_PROBE_MODEL_PREFIX : 'synthetic-triage-v1',
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 240, completion_tokens: 48, total_tokens: 288 }
        })
      }

      const begin = (): void => {
        startAt = performance.now()
        const waitMs = startAt - receivedAt
        endpoint.queueWaits.push(waitMs)
        if (also) also.queueWaits.push(waitMs)
        inFlight += 1
        endpoint.inFlight += 1
        if (also) also.inFlight += 1
        if (inFlight > inFlightPeak) inFlightPeak = inFlight
        if (endpoint.inFlight > endpoint.inFlightPeak) endpoint.inFlightPeak = endpoint.inFlight
        if (also && also.inFlight > also.inFlightPeak) also.inFlightPeak = also.inFlight
        if (oversized) {
          res.statusCode = 413
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ error: { message: 'payload too large' } }))
          responsesError += 1
          endpoint.errors += 1
          if (also) also.errors += 1
          finish()
          return
        }
        const base = isForeground ? foregroundLatencyMs : latencyMs
        const delay = base + (jitterMs > 0 ? Math.floor(r() * (jitterMs + 1)) : 0)
        if (delay <= 0) {
          respond()
        } else {
          const timer = setTimeout(() => {
            pendingTimers.delete(timer)
            respond()
          }, delay)
          timer.unref?.()
          pendingTimers.add(timer)
        }
      }
      if (inFlight >= serverConcurrency) serverQueue.push({ start: begin })
      else begin()
    })
  }

  const server: Server = createServer(handleRequest)
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', rejectListen)
      resolveListen()
    })
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    server.close()
    throw new Error('Failed to bind loopback triage mock server')
  }
  const port = address.port
  const summarizeEndpoint = (e: LoopbackEndpointAccumulator): LoopbackEndpointStats => {
    const waits = [...e.queueWaits].sort((a, b) => a - b)
    return {
      requests: e.requests,
      ok: e.ok,
      errors: e.errors,
      inFlightPeak: e.inFlightPeak,
      totalServerMs: round2(e.totalServerMs),
      queueWaitP50Ms: round2(percentileFromSorted(waits, 0.5)),
      queueWaitP95Ms: round2(percentileFromSorted(waits, 0.95)),
      queueWaitMaxMs: round2(waits.at(-1) ?? 0)
    }
  }

  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    port,
    stats(): LoopbackServerStats {
      const fgLatencies = [...foregroundProbe.latencies].sort((a, b) => a - b)
      return {
        requestsReceived,
        responsesOk,
        responsesError,
        inFlightPeak,
        totalServerMs: round2(totalServerMs),
        meanServerMs: round2(requestsReceived > 0 ? totalServerMs / requestsReceived : 0),
        systemOne: summarizeEndpoint(systemOne),
        chatCompletions: summarizeEndpoint(chatCompletions),
        foregroundProbe: {
          ...summarizeEndpoint(foregroundProbe),
          latencyP50Ms: round2(percentileFromSorted(fgLatencies, 0.5)),
          latencyP95Ms: round2(percentileFromSorted(fgLatencies, 0.95))
        },
        serverConcurrency: Number.isFinite(serverConcurrency) ? serverConcurrency : 0
      }
    },
    async close(): Promise<void> {
      closing = true
      for (const timer of pendingTimers) clearTimeout(timer)
      pendingTimers.clear()
      serverQueue.length = 0
      server.closeAllConnections?.()
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose())
      })
    }
  }
}

/** Deterministic in-process embedding stub: tests app scheduling + SQLite/vec0 writes only. */
export function createStubEmbedBackend(
  options: {
    batchLatencyMs?: number
    dims?: number
  } = {}
): EmbedBackend & { stats(): StubEmbedStats } {
  const batchLatencyMs = Math.max(0, options.batchLatencyMs ?? 12)
  const dims = options.dims ?? EMBEDDING_DIMS
  let stopped = false
  let batches = 0
  let textsCount = 0
  let totalMs = 0
  const queryLatencies: number[] = []
  let passageRequests = 0

  return {
    async embed(texts: string[], prefix): Promise<Float32Array[]> {
      if (stopped) throw new Error('stub embed backend stopped')
      const started = performance.now()
      if (batchLatencyMs > 0) await sleep(batchLatencyMs)
      if (stopped) throw new Error('stub embed backend stopped')
      if (prefix === 'query') queryLatencies.push(performance.now() - started)
      else passageRequests += 1
      const out = texts.map((text, index) => {
        const vec = new Float32Array(dims)
        let hash = (2166136261 ^ index) >>> 0
        for (let i = 0; i < Math.min(text.length, 128); i++) {
          hash ^= text.charCodeAt(i)
          hash = Math.imul(hash, 16777619) >>> 0
        }
        const scale = 1 / Math.sqrt(dims)
        for (let d = 0; d < dims; d++) {
          hash = (Math.imul(hash, 1664525) + 1013904223) >>> 0
          vec[d] = ((hash / 2 ** 32) * 2 - 1) * scale
        }
        return vec
      })
      batches += 1
      textsCount += texts.length
      totalMs += performance.now() - started
      return out
    },
    stop(): void {
      stopped = true
    },
    stats(): StubEmbedStats {
      const sorted = [...queryLatencies].sort((a, b) => a - b)
      return {
        batches,
        texts: textsCount,
        totalMs: round2(totalMs),
        meanBatchMs: round2(batches > 0 ? totalMs / batches : 0),
        queryRequests: queryLatencies.length,
        queryLatencyP50Ms: round2(percentileFromSorted(sorted, 0.5)),
        queryLatencyP95Ms: round2(percentileFromSorted(sorted, 0.95)),
        passageRequests
      }
    }
  }
}

function makeSyntheticEnvelope(
  over: Partial<EnvelopeData> & { uid: number; messageId: string; date: number }
): EnvelopeData {
  return {
    uid: over.uid,
    gmMsgid: null,
    gmThrid: null,
    messageId: over.messageId,
    inReplyTo: over.inReplyTo ?? null,
    references: over.references ?? [],
    subject: over.subject ?? 'Synthetic message',
    fromAddr: over.fromAddr ?? 'sender@example.org',
    fromName: over.fromName ?? 'Synthetic Sender',
    to: over.to ?? [{ name: 'Owner', address: 'owner@example.org' }],
    cc: over.cc ?? [],
    replyTo: over.replyTo ?? [],
    date: over.date,
    internalDate: over.internalDate ?? over.date,
    size: over.size ?? 2048,
    flags: over.flags ?? new Set(),
    hasAttachments: false,
    listUnsubscribe: false,
    listUnsubscribeUrl: null,
    listUnsubscribePost: false
  }
}

/**
 * Seeds a deterministic synthetic mailbox matching the baseline benchmark shape
 * (70/15/13/2% INBOX/Sent/Archive/Junk, ~2.5 msgs/thread, 2,000 senders, 300 domains,
 * HTML + plain text bodies, 60% pre-annotated INBOX), with an optional floor on
 * recent unannotated INBOX messages so short runs always have triage work.
 */
export function seedContentionMailbox(
  db: Database.Database,
  options: { total: number; seed?: number; minTriageEligible?: number }
): { totalMessages: number; initialTriageEligible: number } {
  const total = Math.max(10, Math.floor(options.total))
  const r = createRng(options.seed ?? 42)
  const now = Date.now()
  const minTriageEligible = Math.max(0, Math.min(total, options.minTriageEligible ?? 60))

  db.prepare(
    `INSERT INTO accounts (email, provider, credential_type, imap_host, imap_port, smtp_host,
       smtp_port, color, created_at, account_name, ai_enabled)
     VALUES ('owner@example.org', 'imap', 'password', 'imap.test', 993, 'smtp.test', 465, '#000', ?, 'Bench', 1)`
  ).run(now - 400 * 86_400_000)
  const acc = (db.prepare('SELECT id FROM accounts').get() as { id: number }).id
  const folder = (path: string, special: string | null): number =>
    Number(
      db
        .prepare('INSERT INTO folders (account_id, path, special_use) VALUES (?, ?, ?)')
        .run(acc, path, special).lastInsertRowid
    )
  const inbox = folder('INBOX', '\\Inbox')
  const sent = folder('Sent', '\\Sent')
  const archive = folder('Archive', '\\Archive')
  const junk = folder('Junk', '\\Junk')

  const annotate = db.prepare(
    `INSERT OR IGNORE INTO ai_annotations (message_id, category, priority, summary, action_items_json,
       needs_reply, confidence, model, prompt_version, created_at)
     VALUES (?, 'work', 3, 'Kurzfassung', '[]', 0, 0.8, 'bench', ?, ?)`
  )

  const threadRoots: string[] = []
  let triageEligibleCount = 0
  const recentCutoff = now - TRIAGE_WINDOW_MS

  const tx = db.transaction((from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const remaining = total - i
      const forceRecentUnannotated =
        triageEligibleCount < minTriageEligible &&
        remaining <= minTriageEligible - triageEligibleCount
      const roll = r()
      const folderId = forceRecentUnannotated
        ? inbox
        : roll < 0.7
          ? inbox
          : roll < 0.85
            ? sent
            : roll < 0.98
              ? archive
              : junk
      const reply = threadRoots.length > 0 && r() < 0.6
      const parent = reply
        ? threadRoots[Math.floor(r() * Math.min(threadRoots.length, 4000))]
        : null
      const msgId = `<contention-${i}@example.org>`
      const sender = `sender${Math.floor(r() * 2000)}@firma${Math.floor(r() * 300)}.example`
      const date = forceRecentUnannotated
        ? now - (2 * 3600_000 + Math.floor(r() * 14 * 86_400_000))
        : now - Math.floor(r() * 365 * 86_400_000)

      const res = upsertEnvelope(
        db,
        acc,
        folderId,
        makeSyntheticEnvelope({
          uid: i + 1,
          messageId: msgId,
          inReplyTo: parent,
          references: parent ? [parent] : [],
          subject: `${reply ? 'Re: ' : ''}${sentence(r, 4)}`,
          fromAddr: folderId === sent ? 'owner@example.org' : sender,
          fromName: 'Absender Name',
          to: [{ name: null, address: folderId === sent ? sender : 'owner@example.org' }],
          date
        })
      )
      if (!res) continue
      if (!reply) threadRoots.unshift(msgId)
      const text = Array.from({ length: 6 }, () => sentence(r, 14)).join('. ')
      storeBody(db, res.messageId, {
        messageId: msgId,
        inReplyTo: parent,
        references: [],
        subject: null,
        from: null,
        to: [],
        cc: [],
        replyTo: [],
        date,
        text: r() < 0.5 ? text : null,
        html: `<html><body><table><tr><td><p>${text}</p><p>${text}</p><a href="https://x.example/a">Link</a></td></tr></table></body></html>`,
        snippet: text.slice(0, 120),
        attachments: []
      })
      const shouldAnnotate = folderId === inbox && !forceRecentUnannotated && r() < 0.6
      if (shouldAnnotate) {
        annotate.run(res.messageId, PROMPT_VERSION, now)
      } else if (folderId === inbox && date >= recentCutoff) {
        triageEligibleCount += 1
      }
    }
  })

  for (let i = 0; i < total; i += 2000) tx(i, Math.min(total, i + 2000))
  return { totalMessages: total, initialTriageEligible: triageEligibleCount }
}

/**
 * Default main-process SQLite foreground probe observer.
 * Explicitly labeled 'synthetic_main_sqlite_probes' — measures SQLite/main-thread
 * query latency under contention, NOT Chromium renderer responsiveness.
 */
export function createMainSqliteProbeObserver(
  db: Database.Database,
  options: { searchLimit?: number } = {}
): ForegroundObserver {
  const searchLimit = options.searchLimit ?? 8
  const newestThread = (
    db
      .prepare(
        `SELECT m.thread_key FROM messages m JOIN folders f ON f.id = m.folder_id
         WHERE f.special_use = '\\Inbox' ORDER BY m.date DESC LIMIT 1`
      )
      .get() as { thread_key: string } | undefined
  )?.thread_key

  const ops: Array<{ op: string; run: () => unknown | Promise<unknown> }> = [
    { op: 'threads.list.inbox(300)', run: () => listThreads(db, 300, undefined, 'inbox') },
    { op: 'threads.mboxCounts', run: () => mboxCounts(db) },
    { op: 'folders.list', run: () => listFolders(db) },
    {
      op: 'search.lexical("rechnung meeting")',
      run: () =>
        searchSemantic(
          db,
          { q: 'rechnung meeting', limit: searchLimit },
          { embedQuery: async () => [] }
        )
    }
  ]
  if (newestThread) {
    ops.push({ op: 'thread.open(newest)', run: () => getThreadMessages(db, newestThread) })
  }

  return {
    kind: 'synthetic_main_sqlite_probes',
    name: 'main-sqlite-read-probes',
    async probe(_ctx, tickIndex): Promise<ForegroundProbeSample[]> {
      const target = ops[tickIndex % ops.length]
      const startedAt = Date.now()
      const t0 = performance.now()
      let error: string | null = null
      try {
        await target.run()
      } catch (err) {
        error = err instanceof Error ? err.message.slice(0, 160) : String(err)
      }
      const latencyMs = round2(performance.now() - t0)
      return [
        {
          op: target.op,
          startedAt,
          finishedAt: Date.now(),
          latencyMs,
          error
        }
      ]
    }
  }
}

/**
 * Foreground AI probes on the SAME local resource the background jobs use,
 * both through the production call paths:
 *  - 'ai.foreground.chatComplete': registry.getClient(profile).complete — the
 *    path drafts, Owl chat and the model test use
 *  - 'ai.foreground.embedQuery': production embedQuery() — the path
 *    search:semantic and Owl chat use
 * The latency is what a user-initiated request pays (queue wait + service).
 * The mock performs NO inference: these numbers show scheduling, never model CPU.
 */
export function createForegroundAiProbeObserver(deps: {
  profileId: () => string | null
  embedQuery?: (text: string) => Promise<Float32Array[]>
  embed?: boolean
}): ForegroundObserver {
  const embedQuery = deps.embedQuery ?? productionEmbedQuery
  const message = (error: unknown): string =>
    error instanceof Error ? error.message.slice(0, 160) : String(error)
  return {
    kind: 'synthetic_main_ai_probes',
    name: 'foreground-ai-probes',
    async probe(): Promise<ForegroundProbeSample[]> {
      const samples: ForegroundProbeSample[] = []
      const profile = getProfile(deps.profileId() ?? '')
      if (profile) {
        const startedAt = Date.now()
        const t0 = performance.now()
        let error: string | null = null
        try {
          await getClient(profile).complete({
            model: `${FOREGROUND_PROBE_MODEL_PREFIX}-chat`,
            messages: [{ role: 'user', content: 'synthetic foreground probe' }],
            maxTokens: 16
          })
        } catch (err) {
          error = message(err)
        }
        samples.push({
          op: 'ai.foreground.chatComplete',
          startedAt,
          finishedAt: Date.now(),
          latencyMs: round2(performance.now() - t0),
          error
        })
      }
      if (deps.embed !== false) {
        const startedAt = Date.now()
        const t0 = performance.now()
        let error: string | null = null
        try {
          await embedQuery('synthetic foreground query rechnung meeting')
        } catch (err) {
          error = message(err)
        }
        samples.push({
          op: 'ai.foreground.embedQuery',
          startedAt,
          finishedAt: Date.now(),
          latencyMs: round2(performance.now() - t0),
          error
        })
      }
      return samples
    }
  }
}

/**
 * Alternates the probes of two observers tick by tick (first on even ticks);
 * the second one additionally rests `secondIntervalMs` between probes, which
 * emulates anything from occasional to continuous interactive input.
 * Lifecycle hooks call both.
 */
export function interleaveObservers(
  first: ForegroundObserver,
  second: ForegroundObserver,
  options: { secondIntervalMs?: number; secondEveryTick?: boolean } = {}
): ForegroundObserver {
  const secondIntervalMs = Math.max(0, options.secondIntervalMs ?? 0)
  let lastSecondAt = -Infinity
  return {
    kind: second.kind,
    name: `${first.name}+${second.name}`,
    async onPhaseStart(ctx): Promise<void> {
      await first.onPhaseStart?.(ctx)
      await second.onPhaseStart?.(ctx)
    },
    async probe(ctx, tickIndex): Promise<ForegroundProbeSample[]> {
      const useSecond = options.secondEveryTick || tickIndex % 2 === 1 || !first.probe
      if (useSecond && second.probe) {
        const now = performance.now()
        if (now - lastSecondAt < secondIntervalMs) return []
        lastSecondAt = now
        return second.probe(ctx, tickIndex)
      }
      return (first.probe ?? second.probe)?.(ctx, tickIndex) ?? []
    },
    async onPhaseEnd(ctx): Promise<void | Record<string, number | boolean | null>> {
      const firstSummary = await first.onPhaseEnd?.(ctx)
      const secondSummary = await second.onPhaseEnd?.(ctx)
      return { ...(firstSummary ?? {}), ...(secondSummary ?? {}) }
    }
  }
}

/** Pure helper: summarizes progress and distinguishes retries / unavailable providers from starvation. */
export function classifySubsystemProgress(input: {
  enabled: boolean
  initialEligible: number
  finalVerifiedCompleted: number
  durationMs: number
  starvationThresholdMs: number
  timeline: Array<{
    elapsedMs: number
    completed: number
    remaining: number
    retries: number
    skippedUnavailable: number
    blockedBreaker: number
    blockedBudget: number
    failedPermanently: number
    errors: number
  }>
}): SubsystemProgressSummary {
  const last = input.timeline.at(-1)
  const completed = last?.completed ?? 0
  const finalEstimatedRemaining = last
    ? last.remaining
    : Math.max(0, input.initialEligible - input.finalVerifiedCompleted)
  const retries = last?.retries ?? 0
  const skippedUnavailable = last?.skippedUnavailable ?? 0
  const blockedBreaker = last?.blockedBreaker ?? 0
  const blockedBudget = last?.blockedBudget ?? 0
  const failedPermanently = last?.failedPermanently ?? 0
  const errors = last?.errors ?? 0

  let longestZeroProgressMs = 0
  let longestUnexplainedZeroProgressMs = 0
  let stallStartElapsed: number | null = null
  let stallStartPoint: (typeof input.timeline)[number] | null = null

  if (input.enabled && input.timeline.length >= 2) {
    for (let i = 0; i < input.timeline.length; i++) {
      const pt = input.timeline[i]
      if (pt.remaining <= 0) {
        stallStartElapsed = null
        stallStartPoint = null
        continue
      }
      if (stallStartElapsed === null || stallStartPoint === null) {
        stallStartElapsed = pt.elapsedMs
        stallStartPoint = pt
        continue
      }
      if (pt.completed > stallStartPoint.completed) {
        stallStartElapsed = pt.elapsedMs
        stallStartPoint = pt
        continue
      }
      const spanMs = pt.elapsedMs - stallStartElapsed
      if (spanMs > longestZeroProgressMs) longestZeroProgressMs = spanMs
      const hadRetryOrBreaker =
        pt.retries > stallStartPoint.retries ||
        pt.blockedBreaker > stallStartPoint.blockedBreaker ||
        pt.errors > stallStartPoint.errors
      const hadUnavailable = pt.skippedUnavailable > stallStartPoint.skippedUnavailable
      const hadBudgetBlock = pt.blockedBudget > stallStartPoint.blockedBudget
      if (
        !hadRetryOrBreaker &&
        !hadUnavailable &&
        !hadBudgetBlock &&
        spanMs > longestUnexplainedZeroProgressMs
      ) {
        longestUnexplainedZeroProgressMs = spanMs
      }
    }
  }

  let starvation: StarvationClassification = 'none'
  if (input.enabled && input.initialEligible > 0) {
    const threshold = Math.max(100, input.starvationThresholdMs)
    if (skippedUnavailable > 0 && completed === 0) {
      starvation = 'provider_unavailable'
    } else if (blockedBudget > 0 && completed === 0) {
      starvation = 'budget_blocked'
    } else if (
      (retries > 0 || blockedBreaker > 0 || errors > 0) &&
      longestZeroProgressMs >= threshold
    ) {
      starvation = 'retrying_or_breaker'
    } else if (longestUnexplainedZeroProgressMs >= threshold) {
      starvation = 'sustained_starvation'
    } else if (skippedUnavailable > 0 && longestZeroProgressMs >= threshold) {
      starvation = 'provider_unavailable'
    } else if (blockedBudget > 0 && longestZeroProgressMs >= threshold) {
      starvation = 'budget_blocked'
    }
  }

  const throughputPerSec = input.durationMs > 0 ? round2((completed / input.durationMs) * 1000) : 0

  return {
    enabled: input.enabled,
    initialEligible: input.initialEligible,
    completed,
    finalVerifiedCompleted: input.finalVerifiedCompleted,
    finalEstimatedRemaining,
    throughputPerSec,
    longestZeroProgressMs: round1(longestZeroProgressMs),
    starvation,
    retries,
    skippedUnavailable,
    blockedBreaker,
    blockedBudget,
    failedPermanently,
    errors
  }
}

function summarizeForegroundOps(samples: ForegroundProbeSample[]): OpLatencySummary[] {
  const byOp = new Map<string, { latencies: number[]; errors: number }>()
  for (const s of samples) {
    let bucket = byOp.get(s.op)
    if (!bucket) {
      bucket = { latencies: [], errors: 0 }
      byOp.set(s.op, bucket)
    }
    bucket.latencies.push(s.latencyMs)
    if (s.error) bucket.errors += 1
  }
  const summaries: OpLatencySummary[] = []
  for (const [op, bucket] of byOp) {
    const sorted = [...bucket.latencies].sort((a, b) => a - b)
    const sum = sorted.reduce((acc, v) => acc + v, 0)
    summaries.push({
      op,
      count: sorted.length,
      errors: bucket.errors,
      minMs: round2(sorted[0] ?? 0),
      meanMs: round2(sorted.length > 0 ? sum / sorted.length : 0),
      p50Ms: round2(percentileFromSorted(sorted, 0.5)),
      p95Ms: round2(percentileFromSorted(sorted, 0.95)),
      p99Ms: round2(percentileFromSorted(sorted, 0.99)),
      maxMs: round2(sorted.at(-1) ?? 0)
    })
  }
  return summaries.sort((a, b) => a.op.localeCompare(b.op))
}

function summarizeSampler(samples: ProcessSample[]): SamplerSummary {
  if (samples.length === 0) {
    return {
      sampleCount: 0,
      loopP50MaxMs: 0,
      loopP99MedianMs: 0,
      loopP99MaxMs: 0,
      loopMaxMs: 0,
      mainCpuMeanPct: 0,
      mainCpuMaxPct: 0,
      rssMaxMb: 0,
      heapUsedMaxMb: 0,
      sqlCallsTotal: 0,
      sqlMsTotal: 0,
      ipcCallsTotal: 0,
      ipcMsTotal: 0
    }
  }
  const p99s = samples.map((s) => s.loopP99Ms).sort((a, b) => a - b)
  const cpuMean = samples.reduce((acc, s) => acc + s.mainCpuPct, 0) / samples.length
  return {
    sampleCount: samples.length,
    loopP50MaxMs: round1(Math.max(...samples.map((s) => s.loopP50Ms))),
    loopP99MedianMs: round1(percentileFromSorted(p99s, 0.5)),
    loopP99MaxMs: round1(Math.max(...samples.map((s) => s.loopP99Ms))),
    loopMaxMs: round1(Math.max(...samples.map((s) => s.loopMaxMs))),
    mainCpuMeanPct: round1(cpuMean),
    mainCpuMaxPct: round1(Math.max(...samples.map((s) => s.mainCpuPct))),
    rssMaxMb: round1(Math.max(...samples.map((s) => s.rssMb))),
    heapUsedMaxMb: round1(Math.max(...samples.map((s) => s.heapUsedMb))),
    sqlCallsTotal: samples.reduce((acc, s) => acc + s.sqlCalls, 0),
    sqlMsTotal: Math.round(samples.reduce((acc, s) => acc + s.sqlMs, 0)),
    ipcCallsTotal: samples.reduce((acc, s) => acc + s.ipcCalls, 0),
    ipcMsTotal: Math.round(samples.reduce((acc, s) => acc + s.ipcMs, 0))
  }
}

function countTriageEligible(db: Database.Database): number {
  const since = Date.now() - TRIAGE_WINDOW_MS
  const row = db
    .prepare(
      `SELECT count(*) AS n
       FROM folders f
       CROSS JOIN messages m ON m.folder_id = f.id
       JOIN accounts a ON a.id = m.account_id
       WHERE f.special_use = '\\Inbox'
         AND coalesce(m.date, m.internal_date) >= ?
         AND m.body_state = 'full'
         AND a.ai_enabled = 1
         AND NOT EXISTS (
           SELECT 1 FROM ai_annotations an
           WHERE an.message_id = m.id AND an.prompt_version = ?
         )`
    )
    .get(since, PROMPT_VERSION) as { n: number }
  return row.n
}

function countTriageAnnotated(db: Database.Database): number {
  const row = db
    .prepare('SELECT count(*) AS n FROM ai_annotations WHERE prompt_version = ?')
    .get(PROMPT_VERSION) as { n: number }
  return row.n
}

function defaultModesForState(
  spec: AiContentionPhaseSpec,
  useInjectedTriageClient: boolean
): { triageMode: TriageBackendMode; embeddingMode: EmbeddingBackendMode } {
  if (spec.workloadState === 'idle') {
    return { triageMode: 'none', embeddingMode: 'none' }
  }
  const triageEnabled =
    spec.workloadState === 'active_triage_only' || spec.workloadState === 'active_triage_and_embed'
  const embedEnabled =
    spec.workloadState === 'active_embed_only' || spec.workloadState === 'active_triage_and_embed'
  return {
    triageMode: triageEnabled
      ? (spec.triageMode ??
        (useInjectedTriageClient ? 'injected_client_stub' : 'loopback_http_stub'))
      : 'none',
    embeddingMode: embedEnabled ? (spec.embeddingMode ?? 'in_process_stub') : 'none'
  }
}

function openSyntheticDbCopy(
  basePath: string,
  targetPath: string,
  keyHex: string
): Database.Database {
  copyFileSync(basePath, targetPath)
  const db = openEncrypted(targetPath, keyHex)
  loadVecExtension(db)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('foreign_keys = ON')
  configureCache(db)
  return db
}

async function runSinglePhase(params: {
  phaseId: string
  spec: AiContentionPhaseSpec
  db: Database.Database
  isolatedEmptyModelsDir: string
  triageMode: TriageBackendMode
  embeddingMode: EmbeddingBackendMode
  durationMs: number
  probeIntervalMs: number
  sampleIntervalMs: number
  starvationThresholdMs: number
  teardownTimeoutMs: number
  loopbackLatencyMs: number
  loopbackJitterMs: number
  stubEmbedBatchLatencyMs: number
  seed: number
  /** Serial capacity of the loopback mock (0 = unlimited) */
  serverConcurrency: number
  foregroundAi: boolean
  foregroundAiIntervalMs: number
  foregroundAiEveryTick: boolean
  foregroundAiLatencyMs: number
  foregroundObserver: ForegroundObserver | null
  getAppMetrics: (() => AppProcessMetric[]) | null
  windowPush: WindowPushFn | null
}): Promise<PhaseResult> {
  const { spec, db, triageMode, embeddingMode } = params
  const contentionScope = contentionScopeFor(spec.workloadState, triageMode, embeddingMode)
  let observer: ForegroundObserver = params.foregroundObserver ?? createMainSqliteProbeObserver(db)

  const makeUnavailableResult = (reason: string): PhaseResult => {
    const now = Date.now()
    return {
      phaseId: params.phaseId,
      status: 'unavailable',
      unavailableReason: reason,
      workloadState: spec.workloadState,
      triageMode,
      embeddingMode,
      contentionScope,
      foregroundObserverKind: observer.kind,
      foregroundObserverName: observer.name,
      startedAt: now,
      endedAt: now,
      durationMs: 0,
      dataset: {
        totalMessages: 0,
        initialTriageEligible: 0,
        initialEmbedEligible: 0,
        initialEmbedPending: 0,
        finalTriageAnnotated: 0,
        finalEmbedIndexed: 0,
        finalEmbedPending: 0
      },
      progress: {
        triage: classifySubsystemProgress({
          enabled: triageMode !== 'none',
          initialEligible: 0,
          finalVerifiedCompleted: 0,
          durationMs: 0,
          starvationThresholdMs: params.starvationThresholdMs,
          timeline: []
        }),
        embeddings: classifySubsystemProgress({
          enabled: embeddingMode !== 'none',
          initialEligible: 0,
          finalVerifiedCompleted: 0,
          durationMs: 0,
          starvationThresholdMs: params.starvationThresholdMs,
          timeline: []
        }),
        aiAnnotatedPushes: 0,
        timeline: [],
        timelineTruncated: false
      },
      foreground: {
        byOp: [],
        sampleCount: 0,
        samplesTruncated: false,
        rawSamples: [],
        observerSummary: null
      },
      sampler: {
        summary: summarizeSampler([]),
        samplesTruncated: false,
        samples: []
      },
      aiTimings: {
        queueDiscoverMs: null,
        triageJobMs: null,
        embedPendingQueryMs: null,
        embedBatchMs: null,
        embedWriteTxMs: null,
        provider: []
      },
      metricsCounters: {},
      metricsGauges: {},
      backendStats: {
        loopbackServer: null,
        stubEmbed: null
      }
    }
  }

  // Validate opt-in real local inference paths strictly before mutating any state.
  let safeCacheDir: string | null = null
  if (embeddingMode === 'production_onnx') {
    const check = validateSafeLocalModelCacheDir(spec.modelCacheDir)
    if (!check.ok) return makeUnavailableResult(`embedding:${check.reason}`)
    safeCacheDir = check.cacheDir
  }

  let safeLocalLlmUrl: string | null = null
  if (triageMode === 'local_openai_server') {
    const urlCheck = validateSafeLocalLlmUrl(spec.localLlmBaseUrl)
    if (!urlCheck.ok) return makeUnavailableResult(`triage:${urlCheck.reason}`)
    if (!spec.localLlmModel?.trim()) return makeUnavailableResult('triage:missing_local_model')
    safeLocalLlmUrl = urlCheck.baseUrl
  }

  // Always enforce localOnly and point NOCTUA_MODEL_CACHE_DIR away from any
  // installed Noctua userData directory so nothing ever reads real profiles.
  setLocalOnly(true)

  const prevModelCacheEnv = process.env.NOCTUA_MODEL_CACHE_DIR
  const prevInProcessEnv = process.env.NOCTUA_EMBED_IN_PROCESS
  process.env.NOCTUA_MODEL_CACHE_DIR = safeCacheDir ?? params.isolatedEmptyModelsDir
  // Holder object: the server is assigned inside startLoopback(), which TypeScript's
  // control-flow narrowing cannot see.
  const loopback: { server: LoopbackTriageServer | null } = { server: null }
  let stubEmbedBackend: (EmbedBackend & { stats(): StubEmbedStats }) | null = null
  let createdProfileId: string | null = null
  const queue = new AiQueue()
  const indexer = new EmbeddingIndexer()
  const sampler = new ProcessSampler(params.getAppMetrics)
  let aiAnnotatedPushes = 0

  try {
    // Prepare triage backend & profile
    const startLoopback = async (): Promise<LoopbackTriageServer> => {
      const server = await createLoopbackTriageServer({
        latencyMs: params.loopbackLatencyMs,
        jitterMs: params.loopbackJitterMs,
        faultMode: spec.loopbackFaultMode ?? 'ok',
        seed: params.seed,
        serverConcurrency: params.serverConcurrency > 0 ? params.serverConcurrency : undefined,
        foregroundLatencyMs: params.foregroundAiLatencyMs
      })
      loopback.server = server
      return server
    }
    if (triageMode !== 'none' && !spec.simulateUnavailableProvider) {
      if (triageMode === 'loopback_http_stub') {
        const server = await startLoopback()
        const profile = createProfile(
          {
            name: 'Synthetic Loopback Triage',
            baseUrl: server.baseUrl,
            apiStyle: 'chat',
            isLocal: true
          },
          db
        )
        createdProfileId = profile.id
        setTaskAssignment('triage', profile.id, 'synthetic-triage-v1')
      } else if (triageMode === 'loopback_systemone_stub') {
        // Hybrid triage: the decision profile drives the nested per-question
        // System One fan-out (decideEach), the triage profile the generative
        // write that some mails open — both on ONE local resource.
        const server = await startLoopback()
        const profile = createProfile(
          {
            name: 'Synthetic Loopback System One',
            baseUrl: server.baseUrl,
            apiStyle: 'chat',
            isLocal: true
          },
          db
        )
        createdProfileId = profile.id
        setTaskAssignment('decision', profile.id, 'synthetic-decision-v1')
        setTaskAssignment('triage', profile.id, 'synthetic-triage-v1')
      } else if (triageMode === 'injected_client_stub') {
        const profile = createProfile(
          {
            name: 'Synthetic Injected Triage',
            baseUrl: 'http://127.0.0.1:1/v1',
            apiStyle: 'chat',
            isLocal: true
          },
          db
        )
        createdProfileId = profile.id
        setTaskAssignment('triage', profile.id, 'synthetic-triage-v1')
      } else if (triageMode === 'local_openai_server' && safeLocalLlmUrl) {
        const profile = createProfile(
          {
            name: 'Opt-In Local LLM Triage',
            baseUrl: safeLocalLlmUrl,
            apiStyle: 'chat',
            isLocal: true
          },
          db
        )
        createdProfileId = profile.id
        setTaskAssignment('triage', profile.id, spec.localLlmModel!.trim())
      }
    }

    // Foreground AI probes need a local resource even in phases without
    // background triage (idle): a loopback server + profile, never any job.
    if (params.foregroundAi && !createdProfileId && triageMode !== 'local_openai_server') {
      const server = await startLoopback()
      const profile = createProfile(
        {
          name: 'Synthetic Foreground Probe',
          baseUrl: server.baseUrl,
          apiStyle: 'chat',
          isLocal: true
        },
        db
      )
      createdProfileId = profile.id
    }

    // Prepare the embedding backend. Exactly one seam per mode: this harness
    // contains no inference implementation of its own.
    if (embeddingMode === 'in_process_stub' && !spec.simulateUnavailableProvider) {
      // EmbeddingIndexer.drain() returns early under localOnly=true when no real ONNX
      // model is cached. Disabling localOnly ONLY while our deterministic stub backend
      // is installed (and triage uses a local/loopback profile or is unconfigured without
      // secrets) exercises the real drain() loop with zero network or model downloads.
      setLocalOnly(false)
      stubEmbedBackend = createStubEmbedBackend({ batchLatencyMs: params.stubEmbedBatchLatencyMs })
      setEmbedBackend(stubEmbedBackend)
    } else if (
      embeddingMode === 'production_onnx' &&
      safeCacheDir &&
      !spec.simulateUnavailableProvider
    ) {
      // Real local inference through the PRODUCTION backend selection in
      // src/main/ai/embeddings.ts: setEmbedBackend(null) installs nothing, so
      // EmbeddingIndexer runs selectBackend() — the WorkerEmbedder worker thread
      // under Electron, the in-process extractor under plain Node/Vitest.
      // NOCTUA_EMBED_IN_PROCESS stays unset (so Electron really uses the production
      // worker) and the cache dir is pinned to the validated offline cache, which
      // keeps localOnly=true usable without any download.
      process.env.NOCTUA_MODEL_CACHE_DIR = safeCacheDir
      delete process.env.NOCTUA_EMBED_IN_PROCESS
      setEmbedBackend(null)
    } else if (params.foregroundAi && embeddingMode === 'none') {
      // Only the foreground query probe needs a backend here (idle phases): the
      // indexer is never kicked in this phase, so no background embedding runs.
      setLocalOnly(false)
      stubEmbedBackend = createStubEmbedBackend({ batchLatencyMs: params.stubEmbedBatchLatencyMs })
      setEmbedBackend(stubEmbedBackend)
    }

    if (params.foregroundAi) {
      observer = interleaveObservers(
        observer,
        createForegroundAiProbeObserver({ profileId: () => createdProfileId }),
        {
          secondIntervalMs: params.foregroundAiIntervalMs,
          secondEveryTick: params.foregroundAiEveryTick
        }
      )
    }

    // One-time initial dataset snapshot BEFORE measurement window (never per production tick)
    const totalMessages = (db.prepare('SELECT count(*) AS n FROM messages').get() as { n: number })
      .n
    const initialTriageEligible = countTriageEligible(db)
    const initialTriageAnnotated = countTriageAnnotated(db)
    queue.init(db, (channel, payload) => {
      if (channel === 'ai:annotated') {
        aiAnnotatedPushes += 1
        // Live-app lifecycle: forward the production push so completed jobs
        // cause real renderer invalidation load during measurement.
        params.windowPush?.('ai:annotated', payload as { messageIds: number[] })
      }
    })
    indexer.init(db)
    const initialEmbedStatus = indexer.getStatus()

    metrics.reset()
    metrics.enabled = true
    instrumentDb(db)

    const controller = new AbortController()
    const startedAt = Date.now()
    const phaseStartPerf = performance.now()
    const ctx: ForegroundObserverContext = {
      phaseId: params.phaseId,
      workloadState: spec.workloadState,
      triageMode,
      embeddingMode,
      contentionScope,
      startedAt,
      signal: controller.signal
    }

    await observer.onPhaseStart?.(ctx)

    // Start ProcessSampler with explicit manual sampling cadence for bounded deterministic series
    sampler.start(60_000)

    const timeline: ProgressPoint[] = []
    let timelineTruncated = false
    const samplerSamples: ProcessSample[] = []
    let samplerTruncated = false
    const rawForegroundSamples: ForegroundProbeSample[] = []
    let foregroundSamplesTruncated = false

    const recordProgressAndSampler = (): void => {
      const snap = metrics.snapshot()
      const c = snap.counters
      const g = snap.gauges
      const triageCompleted = c['ai.job.triage.completed'] ?? 0
      const triageFailedPermanently = c['ai.job.failedPermanently'] ?? 0
      const embedIndexed = c['ai.embed.indexed'] ?? 0

      const point: ProgressPoint = {
        t: Date.now(),
        elapsedMs: round1(performance.now() - phaseStartPerf),
        triageStarted: c['ai.job.started'] ?? 0,
        triageCompleted,
        triageRetries: (c['ai.job.retryTransient'] ?? 0) + (c['ai.job.retryPermanent'] ?? 0),
        triageSkippedNoClient: c['ai.job.skippedNoClient'] ?? 0,
        triageBlockedBreaker: c['ai.queue.blocked.breaker'] ?? 0,
        triageBlockedBudget: c['ai.queue.blocked.budget'] ?? 0,
        triageFailedPermanently,
        triageRunning: g['ai.queue.running'] ?? 0,
        estimatedTriageRemaining: Math.max(
          0,
          initialTriageEligible - triageCompleted - triageFailedPermanently
        ),
        embedMessages: c['ai.embed.messages'] ?? 0,
        embedIndexed,
        embedSkippedUnavailable: c['ai.embed.skippedUnavailable'] ?? 0,
        embedUnavailable: c['ai.embed.unavailable'] ?? 0,
        embedErrors: c['ai.embed.errors'] ?? 0,
        embedRunning: g['ai.embed.running'] ?? 0,
        embedLastScanRows: g['ai.embed.lastScanRows'] ?? 0,
        estimatedEmbedRemaining: Math.max(0, initialEmbedStatus.pending - embedIndexed)
      }
      if (timeline.length < MAX_TIMELINE_POINTS) timeline.push(point)
      else timelineTruncated = true

      const sample = sampler.sample()
      if (samplerSamples.length < MAX_SAMPLER_SAMPLES) samplerSamples.push(sample)
      else samplerTruncated = true
    }

    // Initial t=0 point
    recordProgressAndSampler()

    // Activate background AI subsystems strictly according to workloadState
    if (triageMode !== 'none') {
      queue.start()
    }
    if (embeddingMode !== 'none') {
      indexer.kick()
    }

    let timedOut = false
    const deadlinePerf = phaseStartPerf + params.durationMs
    const sampleTimer = setInterval(() => {
      if (!controller.signal.aborted) recordProgressAndSampler()
    }, params.sampleIntervalMs)
    sampleTimer.unref?.()

    let tickIndex = 0
    try {
      while (performance.now() < deadlinePerf && !controller.signal.aborted) {
        const tickStart = performance.now()
        if (observer.probe) {
          const probeResults = await observer.probe(ctx, tickIndex)
          for (const sample of probeResults) {
            if (rawForegroundSamples.length < MAX_FOREGROUND_SAMPLES) {
              rawForegroundSamples.push(sample)
            } else {
              foregroundSamplesTruncated = true
            }
          }
        }
        tickIndex += 1
        const remainingMs = deadlinePerf - performance.now()
        if (remainingMs <= 0) break
        const spentMs = performance.now() - tickStart
        const waitMs = Math.min(remainingMs, Math.max(1, params.probeIntervalMs - spentMs))
        await sleep(waitMs, controller.signal)
      }
    } finally {
      clearInterval(sampleTimer)
      controller.abort()
    }

    // Final measurement snapshot BEFORE teardown stops backends
    recordProgressAndSampler()
    const endedAt = Date.now()
    const durationMs = round1(performance.now() - phaseStartPerf)
    const finalMetricsSnap = metrics.snapshot()
    const observerSummaryRaw = await observer.onPhaseEnd?.(ctx)
    const observerSummary =
      observerSummaryRaw && typeof observerSummaryRaw === 'object' ? observerSummaryRaw : null

    const finalTriageAnnotated = countTriageAnnotated(db)
    const finalEmbedStatus = indexer.getStatus()
    const timingByName = (name: string): MetricsSnapshot['timings'][number] | null =>
      finalMetricsSnap.timings.find((t) => t.name === name) ?? null

    // Clean bounded teardown of background queues before closing DB
    queue.stop()
    indexer.stop()
    if (triageMode !== 'none') {
      // Prevent AiQueue.drain().finally() from claiming new pending jobs after measurement ends
      db.prepare(`DELETE FROM ai_jobs WHERE status = 'pending'`).run()
    }
    const settleDeadline = performance.now() + params.teardownTimeoutMs
    while (performance.now() < settleDeadline) {
      const qRunning = metrics.snapshot().gauges['ai.queue.running'] ?? 0
      const eRunning = indexer.getStatus().running
      if (qRunning === 0 && !eRunning) break
      await sleep(20)
    }
    if ((metrics.snapshot().gauges['ai.queue.running'] ?? 0) > 0 || indexer.getStatus().running) {
      timedOut = true
    }

    const triageSummary = classifySubsystemProgress({
      enabled: triageMode !== 'none',
      initialEligible: initialTriageEligible,
      finalVerifiedCompleted: Math.max(0, finalTriageAnnotated - initialTriageAnnotated),
      durationMs,
      starvationThresholdMs: params.starvationThresholdMs,
      timeline: timeline.map((p) => ({
        elapsedMs: p.elapsedMs,
        completed: p.triageCompleted,
        remaining: p.estimatedTriageRemaining,
        retries: p.triageRetries,
        skippedUnavailable: p.triageSkippedNoClient,
        blockedBreaker: p.triageBlockedBreaker,
        blockedBudget: p.triageBlockedBudget,
        failedPermanently: p.triageFailedPermanently,
        errors: 0
      }))
    })

    const embedSummary = classifySubsystemProgress({
      enabled: embeddingMode !== 'none',
      initialEligible: initialEmbedStatus.pending,
      finalVerifiedCompleted: Math.max(0, finalEmbedStatus.indexed - initialEmbedStatus.indexed),
      durationMs,
      starvationThresholdMs: params.starvationThresholdMs,
      timeline: timeline.map((p) => ({
        elapsedMs: p.elapsedMs,
        completed: p.embedIndexed,
        remaining: p.estimatedEmbedRemaining,
        retries: 0,
        skippedUnavailable: p.embedSkippedUnavailable + p.embedUnavailable,
        blockedBreaker: 0,
        blockedBudget: 0,
        failedPermanently: 0,
        errors: p.embedErrors
      }))
    })

    return {
      phaseId: params.phaseId,
      status: timedOut ? 'timed_out' : 'completed',
      unavailableReason: null,
      workloadState: spec.workloadState,
      triageMode,
      embeddingMode,
      contentionScope,
      foregroundObserverKind: observer.kind,
      foregroundObserverName: observer.name,
      startedAt,
      endedAt,
      durationMs,
      dataset: {
        totalMessages,
        initialTriageEligible,
        initialEmbedEligible: initialEmbedStatus.eligible,
        initialEmbedPending: initialEmbedStatus.pending,
        finalTriageAnnotated,
        finalEmbedIndexed: finalEmbedStatus.indexed,
        finalEmbedPending: finalEmbedStatus.pending
      },
      progress: {
        triage: triageSummary,
        embeddings: embedSummary,
        aiAnnotatedPushes,
        timeline,
        timelineTruncated
      },
      foreground: {
        byOp: summarizeForegroundOps(rawForegroundSamples),
        sampleCount: rawForegroundSamples.length,
        samplesTruncated: foregroundSamplesTruncated,
        rawSamples: rawForegroundSamples,
        observerSummary
      },
      sampler: {
        summary: summarizeSampler(samplerSamples),
        samplesTruncated: samplerTruncated,
        samples: samplerSamples
      },
      aiTimings: {
        queueDiscoverMs: timingByName('ai.queue.discover'),
        triageJobMs: timingByName('ai.job.triage'),
        embedPendingQueryMs: timingByName('ai.embed.pendingQuery'),
        embedBatchMs: timingByName('ai.embed.batch'),
        embedWriteTxMs: timingByName('ai.embed.writeTx'),
        provider: finalMetricsSnap.timings.filter((t) => t.name.startsWith('ai.provider.'))
      },
      metricsCounters: finalMetricsSnap.counters,
      metricsGauges: finalMetricsSnap.gauges,
      backendStats: {
        loopbackServer: loopback.server?.stats() ?? null,
        stubEmbed: stubEmbedBackend?.stats() ?? null
      }
    }
  } finally {
    queue.stop()
    indexer.stop()
    sampler.stop()
    setEmbedBackend(null)
    if (createdProfileId) {
      try {
        deleteProfile(createdProfileId, db)
      } catch {
        // DB may already be closing
      }
    }
    if (loopback.server) await loopback.server.close()
    if (prevModelCacheEnv === undefined) delete process.env.NOCTUA_MODEL_CACHE_DIR
    else process.env.NOCTUA_MODEL_CACHE_DIR = prevModelCacheEnv
    if (prevInProcessEnv === undefined) delete process.env.NOCTUA_EMBED_IN_PROCESS
    else process.env.NOCTUA_EMBED_IN_PROCESS = prevInProcessEnv
  }
}

function buildComparisons(phases: PhaseResult[]): PhaseComparison[] {
  const baseline = phases.find((p) => p.workloadState === 'idle' && p.status === 'completed')
  if (!baseline) return []
  const baseByOp = new Map(baseline.foreground.byOp.map((op) => [op.op, op]))

  return phases
    .filter((p) => p.phaseId !== baseline.phaseId)
    .map((active) => {
      const foregroundDeltas: OpLatencyDelta[] = active.foreground.byOp
        .filter((op) => baseByOp.has(op.op))
        .map((activeOp) => {
          const idleOp = baseByOp.get(activeOp.op)!
          return {
            op: activeOp.op,
            idleP50Ms: idleOp.p50Ms,
            activeP50Ms: activeOp.p50Ms,
            deltaP50Ms: round2(activeOp.p50Ms - idleOp.p50Ms),
            idleP95Ms: idleOp.p95Ms,
            activeP95Ms: activeOp.p95Ms,
            deltaP95Ms: round2(activeOp.p95Ms - idleOp.p95Ms),
            idleP99Ms: idleOp.p99Ms,
            activeP99Ms: activeOp.p99Ms,
            deltaP99Ms: round2(activeOp.p99Ms - idleOp.p99Ms),
            idleMaxMs: idleOp.maxMs,
            activeMaxMs: activeOp.maxMs,
            deltaMaxMs: round2(activeOp.maxMs - idleOp.maxMs),
            idleCount: idleOp.count,
            activeCount: activeOp.count
          }
        })

      const idleS = baseline.sampler.summary
      const activeS = active.sampler.summary
      return {
        baselinePhaseId: baseline.phaseId,
        activePhaseId: active.phaseId,
        workloadState: active.workloadState,
        triageMode: active.triageMode,
        embeddingMode: active.embeddingMode,
        contentionScope: active.contentionScope,
        status: active.status,
        foregroundDeltas,
        samplerDelta: {
          idleLoopP99MaxMs: idleS.loopP99MaxMs,
          activeLoopP99MaxMs: activeS.loopP99MaxMs,
          deltaLoopP99MaxMs: round1(activeS.loopP99MaxMs - idleS.loopP99MaxMs),
          idleLoopMaxMs: idleS.loopMaxMs,
          activeLoopMaxMs: activeS.loopMaxMs,
          deltaLoopMaxMs: round1(activeS.loopMaxMs - idleS.loopMaxMs),
          idleMainCpuMeanPct: idleS.mainCpuMeanPct,
          activeMainCpuMeanPct: activeS.mainCpuMeanPct,
          deltaMainCpuMeanPct: round1(activeS.mainCpuMeanPct - idleS.mainCpuMeanPct),
          idleSqlMsTotal: idleS.sqlMsTotal,
          activeSqlMsTotal: activeS.sqlMsTotal,
          deltaSqlMsTotal: Math.round(activeS.sqlMsTotal - idleS.sqlMsTotal)
        },
        triageProgress: active.progress.triage,
        embedProgress: active.progress.embeddings
      }
    })
}

/**
 * Runs a complete isolated synthetic background AI contention comparison:
 * 1. Seeds one encrypted WAL + sqlite-vec mailbox in a temporary directory.
 * 2. Copies the closed base DB per phase so idle and active phases run against
 *    byte-for-byte identical inbox datasets.
 * 3. Runs idle + requested active phases, records bounded numeric outputs and
 *    timestamps, computes idle-vs-active deltas, writes optional JSON report,
 *    and cleans up only owned temporary resources.
 */
export async function runAiContentionWorkload(
  options: AiContentionRunOptions = {}
): Promise<AiContentionReport> {
  const messages = Math.max(50, Math.floor(options.messages ?? 2_000))
  const minTriageEligible = Math.max(0, Math.floor(options.minTriageEligible ?? 60))
  const seed = options.seed ?? 42
  const phaseDurationMs = Math.max(200, Math.floor(options.phaseDurationMs ?? 3_000))
  const probeIntervalMs = Math.max(20, Math.floor(options.probeIntervalMs ?? 120))
  const sampleIntervalMs = Math.max(50, Math.floor(options.sampleIntervalMs ?? 250))
  const starvationThresholdMs = Math.max(200, Math.floor(options.starvationThresholdMs ?? 1_500))
  const teardownTimeoutMs = Math.max(500, Math.floor(options.teardownTimeoutMs ?? 3_000))
  const hardTimeoutMs = Math.max(phaseDurationMs * 2, Math.floor(options.hardTimeoutMs ?? 120_000))
  const loopbackLatencyMs = Math.max(0, Math.floor(options.loopbackLatencyMs ?? 20))
  const loopbackJitterMs = Math.max(0, Math.floor(options.loopbackJitterMs ?? 0))
  const stubEmbedBatchLatencyMs = Math.max(0, Math.floor(options.stubEmbedBatchLatencyMs ?? 12))
  const useInjectedTriageClient = options.useInjectedTriageClient === true
  const serverConcurrency = Math.max(0, Math.floor(options.serverConcurrency ?? 0))
  const foregroundAi = options.foregroundAiProbe === true
  const foregroundAiIntervalMs = Math.max(0, Math.floor(options.foregroundAiIntervalMs ?? 0))
  const foregroundAiLatencyMs = Math.max(
    0,
    Math.floor(options.foregroundAiLatencyMs ?? loopbackLatencyMs)
  )

  const defaultPhases: AiContentionPhaseSpec[] = [
    { phaseId: 'idle', workloadState: 'idle' },
    {
      phaseId: 'active_triage_and_embed_stub',
      workloadState: 'active_triage_and_embed',
      triageMode: useInjectedTriageClient ? 'injected_client_stub' : 'loopback_http_stub',
      embeddingMode: 'in_process_stub'
    }
  ]
  const phaseSpecs = options.phases && options.phases.length > 0 ? options.phases : defaultPhases

  const loadAvgAtStart = loadavg().map(round2)
  const workDir = mkdtempSync(join(options.tempRootDir ?? tmpdir(), 'noctua-ai-contention-'))
  const keyHex = randomBytes(32).toString('hex')
  const baseDbPath = join(workDir, 'base.sqlite')

  let seedMs: number
  let optimizeMs: number
  const phases: PhaseResult[] = []

  try {
    // Seed and optimize base synthetic DB, then close cleanly so copies have zero WAL state.
    const baseDb = openEncrypted(baseDbPath, keyHex)
    try {
      loadVecExtension(baseDb)
      baseDb.pragma('journal_mode = WAL')
      baseDb.pragma('synchronous = NORMAL')
      baseDb.pragma('foreign_keys = ON')
      configureCache(baseDb)
      runMigrations(baseDb)
      __setTestDb(baseDb)

      const seedStart = performance.now()
      seedContentionMailbox(baseDb, { total: messages, seed, minTriageEligible })
      seedMs = Math.round(performance.now() - seedStart)

      baseDb.pragma('wal_checkpoint(TRUNCATE)')
      const optStart = performance.now()
      optimizeDb(baseDb, true)
      optimizeMs = Math.round(performance.now() - optStart)
      baseDb.pragma('wal_checkpoint(TRUNCATE)')
    } finally {
      // Live-app lifecycle: restore the caller's open scratch DB instead of null
      // so a running measurement window never sees getDb() throw between phases.
      __setTestDb(options.fallbackDb ?? null)
      baseDb.close()
    }

    const overallDeadline = performance.now() + hardTimeoutMs
    for (let i = 0; i < phaseSpecs.length; i++) {
      const spec = phaseSpecs[i]
      if (performance.now() >= overallDeadline) break
      const phaseId = spec.phaseId ?? `${spec.workloadState}_${i}`
      const { triageMode, embeddingMode } = defaultModesForState(spec, useInjectedTriageClient)
      const phaseDbPath = join(workDir, `phase-${i}.sqlite`)
      const phaseDb = openSyntheticDbCopy(baseDbPath, phaseDbPath, keyHex)
      __setTestDb(phaseDb)
      try {
        const remainingBudget = Math.max(200, overallDeadline - performance.now())
        const result = await runSinglePhase({
          phaseId,
          spec,
          db: phaseDb,
          isolatedEmptyModelsDir: join(workDir, 'isolated-empty-models'),
          triageMode,
          embeddingMode,
          durationMs: Math.min(spec.durationMs ?? phaseDurationMs, remainingBudget),
          probeIntervalMs,
          sampleIntervalMs,
          starvationThresholdMs,
          teardownTimeoutMs,
          loopbackLatencyMs,
          loopbackJitterMs,
          stubEmbedBatchLatencyMs,
          seed: seed + i,
          serverConcurrency: spec.serverConcurrency ?? serverConcurrency,
          foregroundAi: spec.foregroundAi ?? foregroundAi,
          foregroundAiIntervalMs: spec.foregroundAiIntervalMs ?? foregroundAiIntervalMs,
          foregroundAiEveryTick: spec.foregroundAiEveryTick === true,
          foregroundAiLatencyMs,
          foregroundObserver: options.foregroundObserver ?? null,
          getAppMetrics: options.getAppMetrics ?? null,
          windowPush: options.windowPush ?? null
        })
        phases.push(result)
      } finally {
        // Restore the fallback BEFORE closing the phase copy: a live measurement
        // window must never observe a null or closed singleton (isolated launches).
        __setTestDb(options.fallbackDb ?? null)
        phaseDb.close()
      }
    }

    const comparisons = buildComparisons(phases)
    const measurementCaveats: string[] = [
      'Stub phases (loopback_http_stub / injected_client_stub / in_process_stub) measure app-side scheduling, prompt/post-triage JS work, and SQLCipher/WAL/vec0 contention ONLY; they exclude ONNX and external LLM inference CPU/GPU effects.',
      'Mock provider and stub embedding CPU is app-side scheduling evidence only, never inference evidence. The loopback server with serverConcurrency=1 emulates a serial local model runner; real Ollama/Apple FM parallelism and model CPU are unverified by such phases.',
      'Foreground AI probes (ai.foreground.chatComplete / ai.foreground.embedQuery) go through the production client and embed() paths against the mock; their latency is queue wait + mock service time, not model latency.',
      'production_onnx phases run real local inference through the production backend selection of src/main/ai/embeddings.ts (WorkerEmbedder under Electron, in-process extractor under plain Node/Vitest) against an explicitly supplied offline model cache; the report names the actual scope, and the harness never downloads or touches an installed Noctua profile.',
      options.foregroundObserver?.kind === 'injected_external'
        ? `Foreground timings come from injected external observer "${options.foregroundObserver.name}".`
        : 'Default foreground probes run synchronous/async main-process SQLite queries only; do NOT equate SQLite-only benchmark latency with Chromium renderer frame responsiveness or IPC/paint jank.',
      ...(process.versions.electron
        ? []
        : ['Executed under plain Node/Vitest without Electron/Chromium processes.']),
      ...(options.fallbackDb
        ? [
            'Live-app lifecycle: phase DB copies replaced the DB singleton ONLY inside an isolated measurement process; the caller-provided scratch fallback DB was restored between phases. No installed profile DB was swapped.'
          ]
        : []),
      ...(options.windowPush
        ? [
            'Background ai:annotated pushes were forwarded to the live measurement window: completed triage jobs caused real renderer invalidation/refetch load during the active phases.'
          ]
        : []),
      ...(options.concurrencyCaveats ?? [])
    ]

    const report: AiContentionReport = {
      format: 'noctua-ai-contention/1',
      createdAt: new Date().toISOString(),
      environment: {
        platform: process.platform,
        arch: process.arch,
        nodeVersion: process.version,
        electronVersion: process.versions.electron ?? null,
        cpuModel: cpus()[0]?.model ?? 'unknown',
        cpuCount: cpus().length,
        loadAvgAtStart,
        loadAvgAtEnd: loadavg().map(round2)
      },
      config: {
        messages,
        minTriageEligible,
        seed,
        phaseDurationMs,
        probeIntervalMs,
        sampleIntervalMs,
        starvationThresholdMs,
        loopbackLatencyMs,
        stubEmbedBatchLatencyMs,
        serverConcurrency,
        foregroundAiProbe: foregroundAi,
        foregroundAiIntervalMs
      },
      seedTiming: { seedMs, optimizeMs },
      phases,
      comparisons,
      measurementCaveats
    }

    if (options.outPath) {
      mkdirSync(dirname(options.outPath), { recursive: true })
      writeFileSync(options.outPath, JSON.stringify(report, null, 2))
    }

    return report
  } finally {
    // Cleanup ONLY our own temporary directory
    rmSync(workDir, { recursive: true, force: true })
  }
}

/**
 * Minimal opt-in dev entry point for Electron main-process integration (coordinator seam).
 * Never touches the user's real DB or profile: runs isolated in tmpdir and accepts an
 * externally injected renderer/IPC ForegroundObserver + Electron app metrics callback.
 *
 * NOCTUA_AI_CONTENTION_EMBED_MODE=production_onnx is the only real-inference embedding
 * route: it needs NOCTUA_AI_CONTENTION_MODEL_CACHE_DIR pointing at a separately supplied
 * offline model cache (no download, no installed profile). Under Electron that mode
 * measures the production WorkerEmbedder worker thread; under plain Node/Vitest it
 * measures the production in-process extractor. The report states which scope ran and
 * reports a phase as 'unavailable' (never as a measurement) when the cache is missing.
 */
export async function startDevContentionRun(deps: {
  foregroundObserver?: ForegroundObserver | null
  getAppMetrics?: (() => AppProcessMetric[]) | null
  outPath?: string
}): Promise<AiContentionReport> {
  const embedMode = parseEmbeddingBackendMode(process.env.NOCTUA_AI_CONTENTION_EMBED_MODE)
  const modelCacheDir = process.env.NOCTUA_AI_CONTENTION_MODEL_CACHE_DIR
  const localLlmBaseUrl = process.env.NOCTUA_AI_CONTENTION_LOCAL_LLM_URL
  const localLlmModel = process.env.NOCTUA_AI_CONTENTION_LOCAL_LLM_MODEL
  const triageMode: TriageBackendMode = localLlmBaseUrl
    ? 'local_openai_server'
    : process.env.NOCTUA_AI_CONTENTION_TRIAGE === 'systemone'
      ? 'loopback_systemone_stub'
      : 'loopback_http_stub'
  const numeric = (raw: string | undefined, fallback: number): number => {
    const value = Number(raw)
    return Number.isFinite(value) ? value : fallback
  }

  const phases: AiContentionPhaseSpec[] = [
    { phaseId: 'idle', workloadState: 'idle' },
    {
      phaseId: `active_${triageMode}_${embedMode}`,
      workloadState: 'active_triage_and_embed',
      triageMode,
      embeddingMode: embedMode,
      modelCacheDir,
      localLlmBaseUrl,
      localLlmModel
    }
  ]

  return runAiContentionWorkload({
    messages: numeric(process.env.NOCTUA_AI_CONTENTION_MESSAGES, 2_000),
    phaseDurationMs: numeric(process.env.NOCTUA_AI_CONTENTION_DURATION_MS, 3_000),
    serverConcurrency: numeric(process.env.NOCTUA_AI_CONTENTION_SERVER_CONCURRENCY, 0),
    foregroundAiProbe: process.env.NOCTUA_AI_CONTENTION_FG_AI === '1',
    foregroundAiIntervalMs: numeric(process.env.NOCTUA_AI_CONTENTION_FG_INTERVAL_MS, 0),
    foregroundAiLatencyMs: numeric(
      process.env.NOCTUA_AI_CONTENTION_FG_LATENCY_MS,
      numeric(process.env.NOCTUA_AI_CONTENTION_LOOPBACK_MS, 20)
    ),
    phases,
    foregroundObserver: deps.foregroundObserver ?? null,
    getAppMetrics: deps.getAppMetrics ?? null,
    outPath: deps.outPath ?? process.env.NOCTUA_AI_CONTENTION_OUT
  })
}
