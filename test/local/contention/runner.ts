import { randomBytes } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, loadavg, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import type Database from 'better-sqlite3-multiple-ciphers'
import { __setTestDb } from '@main/db'
import { loadVecExtension, openEncrypted } from '@main/db/encryption'
import { runMigrations } from '@main/db/migrate'
import { configureCache, optimizeDb } from '@main/db/optimize'
import { instrumentDb } from '@main/diagnostics/db-profiler'
import { metrics, type MetricsSnapshot } from '@main/diagnostics/metrics'
import { ProcessSampler, type AppProcessMetric, type ProcessSample } from '@main/diagnostics/sampler'
import { setLocalOnly } from '@main/privacy'
import { EmbeddingIndexer, setEmbedBackend, type EmbedBackend } from '@main/ai/embeddings'
import { createProfile, deleteProfile, setTaskAssignment } from '@main/ai/providers/registry'
import { AiQueue, TRIAGE_WINDOW_MS } from '@main/ai/queue'
import { PROMPT_VERSION } from '@main/ai/triage'
import {
  classifySubsystemProgress,
  createLoopbackTriageServer,
  createStubEmbedBackend,
  percentileFromSorted,
  round1,
  round2,
  sleep,
  validateSafeLocalModelCacheDir,
  type LoopbackTriageServer,
  type StubEmbedStats
} from '@main/dev/contention-stubs'
import {
  createForegroundAiProbeObserver,
  createMainSqliteProbeObserver,
  interleaveObservers
} from './observers'
import { seedContentionMailbox } from './synthetic-mailbox'
import type {
  AiContentionPhaseSpec,
  AiContentionReport,
  AiContentionRunOptions,
  ContentionScope,
  EmbeddingBackendMode,
  ForegroundObserver,
  ForegroundObserverContext,
  ForegroundProbeSample,
  OpLatencyDelta,
  OpLatencySummary,
  PhaseComparison,
  PhaseResult,
  ProgressPoint,
  SamplerSummary,
  TriageBackendMode,
  WindowPushFn,
  WorkloadState
} from './types'

const MAX_TIMELINE_POINTS = 240
const MAX_SAMPLER_SAMPLES = 240
const MAX_FOREGROUND_SAMPLES = 1_000

const EMBEDDING_BACKEND_MODES: readonly EmbeddingBackendMode[] = [
  'none',
  'in_process_stub',
  'production_onnx'
]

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

function makeUnavailablePhaseResult(opts: {
  phaseId: string
  reason: string
  spec: AiContentionPhaseSpec
  triageMode: TriageBackendMode
  embeddingMode: EmbeddingBackendMode
  contentionScope: ContentionScope
  observer: ForegroundObserver
  starvationThresholdMs: number
}): PhaseResult {
  const now = Date.now()
  return {
    phaseId: opts.phaseId,
    status: 'unavailable',
    unavailableReason: opts.reason,
    workloadState: opts.spec.workloadState,
    triageMode: opts.triageMode,
    embeddingMode: opts.embeddingMode,
    contentionScope: opts.contentionScope,
    foregroundObserverKind: opts.observer.kind,
    foregroundObserverName: opts.observer.name,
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
        enabled: opts.triageMode !== 'none',
        initialEligible: 0,
        finalVerifiedCompleted: 0,
        durationMs: 0,
        starvationThresholdMs: opts.starvationThresholdMs,
        timeline: []
      }),
      embeddings: classifySubsystemProgress({
        enabled: opts.embeddingMode !== 'none',
        initialEligible: 0,
        finalVerifiedCompleted: 0,
        durationMs: 0,
        starvationThresholdMs: opts.starvationThresholdMs,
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

  let safeCacheDir: string | null = null
  if (embeddingMode === 'production_onnx') {
    const check = validateSafeLocalModelCacheDir(spec.modelCacheDir)
    if (!check.ok) {
      return makeUnavailablePhaseResult({
        phaseId: params.phaseId,
        reason: `embedding:${check.reason}`,
        spec,
        triageMode,
        embeddingMode,
        contentionScope,
        observer,
        starvationThresholdMs: params.starvationThresholdMs
      })
    }
    safeCacheDir = check.cacheDir
  }

  let safeLocalLlmUrl: string | null = null
  if (triageMode === 'local_openai_server') {
    const urlCheck = validateSafeLocalLlmUrl(spec.localLlmBaseUrl)
    if (!urlCheck.ok) {
      return makeUnavailablePhaseResult({
        phaseId: params.phaseId,
        reason: `triage:${urlCheck.reason}`,
        spec,
        triageMode,
        embeddingMode,
        contentionScope,
        observer,
        starvationThresholdMs: params.starvationThresholdMs
      })
    }
    if (!spec.localLlmModel?.trim()) {
      return makeUnavailablePhaseResult({
        phaseId: params.phaseId,
        reason: 'triage:missing_local_model',
        spec,
        triageMode,
        embeddingMode,
        contentionScope,
        observer,
        starvationThresholdMs: params.starvationThresholdMs
      })
    }
    safeLocalLlmUrl = urlCheck.baseUrl
  }

  setLocalOnly(true)

  const prevModelCacheEnv = process.env.NOCTUA_MODEL_CACHE_DIR
  const prevInProcessEnv = process.env.NOCTUA_EMBED_IN_PROCESS
  process.env.NOCTUA_MODEL_CACHE_DIR = safeCacheDir ?? params.isolatedEmptyModelsDir
  const loopback: { server: LoopbackTriageServer | null } = { server: null }
  let stubEmbedBackend: (EmbedBackend & { stats(): StubEmbedStats }) | null = null
  let createdProfileId: string | null = null
  const queue = new AiQueue()
  const indexer = new EmbeddingIndexer()
  const sampler = new ProcessSampler(params.getAppMetrics)
  let aiAnnotatedPushes = 0

  try {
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

    if (embeddingMode === 'in_process_stub' && !spec.simulateUnavailableProvider) {
      setLocalOnly(false)
      stubEmbedBackend = createStubEmbedBackend({ batchLatencyMs: params.stubEmbedBatchLatencyMs })
      setEmbedBackend(stubEmbedBackend)
    } else if (
      embeddingMode === 'production_onnx' &&
      safeCacheDir &&
      !spec.simulateUnavailableProvider
    ) {
      process.env.NOCTUA_MODEL_CACHE_DIR = safeCacheDir
      delete process.env.NOCTUA_EMBED_IN_PROCESS
      setEmbedBackend(null)
    } else if (params.foregroundAi && embeddingMode === 'none') {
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

    const totalMessages = (db.prepare('SELECT count(*) AS n FROM messages').get() as { n: number })
      .n
    const initialTriageEligible = countTriageEligible(db)
    const initialTriageAnnotated = countTriageAnnotated(db)
    queue.init(db, (channel, payload) => {
      if (channel === 'ai:annotated') {
        aiAnnotatedPushes += 1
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

    recordProgressAndSampler()
    if (triageMode !== 'none') queue.start()
    if (embeddingMode !== 'none') indexer.kick()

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

    queue.stop()
    indexer.stop()
    if (triageMode !== 'none') {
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
    rmSync(workDir, { recursive: true, force: true })
  }
}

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
