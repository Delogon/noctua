import { lstatSync, realpathSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { EMBEDDING_DIMS, EMBEDDING_MODEL } from '../ai/embed-model'
import type { EmbedBackend } from '../ai/embeddings'

export type StarvationClassification =
  | 'none'
  | 'provider_unavailable'
  | 'retrying_or_breaker'
  | 'budget_blocked'
  | 'sustained_starvation'

export type LoopbackFaultMode = 'ok' | 'transient_503' | 'transient_429' | 'invalid_json'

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

const MAX_LOOPBACK_BODY_BYTES = 256 * 1024

const SYNTHETIC_CATEGORIES = [
  'work',
  'personal',
  'transactional',
  'notifications',
  'newsletter'
] as const

/** Model name prefix that marks foreground probe requests in the loopback mock. */
export const FOREGROUND_PROBE_MODEL_PREFIX = 'fg-probe'

export const round2 = (n: number): number => Math.round(n * 100) / 100
export const round1 = (n: number): number => Math.round(n * 10) / 10

export function createRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

export function percentileFromSorted(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))
  return sorted[idx]
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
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
    /(?:^|[/\\])(?:Library[/\\](?:Application Support|Containers|Group Containers)|AppData|\.config|\.noctua|\.local[/\\]share)(?:[/\\]|$)/i.test(
      path
    )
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
