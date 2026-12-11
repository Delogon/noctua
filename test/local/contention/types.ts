import type Database from 'better-sqlite3-multiple-ciphers'
import type { PushChannel, PushPayload } from '@shared/ipc-contract'
import type { MetricsSnapshot } from '@main/diagnostics/metrics'
import type { AppProcessMetric, ProcessSample } from '@main/diagnostics/sampler'
import type {
  LoopbackFaultMode,
  LoopbackServerStats,
  StubEmbedStats,
  SubsystemProgressSummary
} from '@main/dev/contention-stubs'

export type {
  LoopbackEndpointStats,
  LoopbackFaultMode,
  LoopbackServerStats,
  LoopbackTriageServer,
  StarvationClassification,
  StubEmbedStats,
  SubsystemProgressSummary
} from '@main/dev/contention-stubs'

export type WindowPushFn = <C extends PushChannel>(channel: C, payload: PushPayload<C>) => void

export type WorkloadState =
  | 'idle'
  | 'active_triage_only'
  | 'active_embed_only'
  | 'active_triage_and_embed'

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

export type PhaseOutcomeStatus = 'completed' | 'timed_out' | 'unavailable'
export type ForegroundObserverKind =
  | 'injected_external'
  | 'synthetic_main_sqlite_probes'
  | 'synthetic_main_ai_probes'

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
  fallbackDb?: Database.Database | null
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
