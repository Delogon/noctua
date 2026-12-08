import { existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  classifySubsystemProgress,
  contentionScopeFor,
  createLoopbackTriageServer,
  parseEmbeddingBackendMode,
  runAiContentionWorkload,
  validateSafeLocalLlmUrl,
  validateSafeLocalModelCacheDir,
  type AiContentionPhaseSpec,
  type ForegroundObserver,
  type ForegroundProbeSample,
  type TriageBackendMode
} from '@main/dev/ai-contention-workload'
import { localLlmPolicy, localSchedulingEnabled } from '@main/ai/local-resource-gate'

// Opt-in background AI contention workload tests + benchmark runner.
//
// Always-on contract tests (fast, sandbox-safe, uses supported injection seams):
//   ./node_modules/.bin/vitest run test/local/ai-contention.local.test.ts
//
// Opt-in repeatable contention run (real SQLCipher + WAL + sqlite-vec + real
// AiQueue + real EmbeddingIndexer + deterministic loopback HTTP mock):
//   NOCTUA_AI_CONTENTION=1 NOCTUA_AI_CONTENTION_MESSAGES=2000 \
//     NOCTUA_AI_CONTENTION_DURATION_MS=2500 \
//     ./node_modules/.bin/vitest run test/local/ai-contention.local.test.ts --reporter=verbose
//
// Optional separate real local inference opt-in. It reuses the PRODUCTION backend
// selection of src/main/ai/embeddings.ts (WorkerEmbedder worker thread in Electron,
// in-process extractor under plain Node/Vitest) — the harness has no ONNX code of its
// own. It needs a separately supplied offline model cache (strictly local_files_only,
// refuses installed Noctua profiles, never downloads):
//   NOCTUA_AI_CONTENTION=1 NOCTUA_AI_CONTENTION_EMBED_MODE=production_onnx \
//     NOCTUA_AI_CONTENTION_MODEL_CACHE_DIR=/path/to/isolated-model-cache \
//     ./node_modules/.bin/vitest run test/local/ai-contention.local.test.ts --reporter=verbose

type OpenAiFactory = (opts: {
  baseUrl: string
  apiKey: string | null
  headers?: Record<string, string>
}) => unknown

let injectedClientFactory: OpenAiFactory | null = null

vi.mock('@main/ai/providers/openai-factory', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@main/ai/providers/openai-factory')>()
  return {
    ...actual,
    createOpenAiClient: (opts: Parameters<typeof actual.createOpenAiClient>[0]) =>
      injectedClientFactory ? injectedClientFactory(opts) : actual.createOpenAiClient(opts)
  }
})

function makeDeterministicFakeOpenAiFactory(
  options: {
    latencyMs?: number
    mode?: 'ok' | 'transient_503'
  } = {}
): OpenAiFactory {
  const latencyMs = options.latencyMs ?? 5
  const mode = options.mode ?? 'ok'
  let seq = 0
  return () => ({
    chat: {
      completions: {
        create: async () => {
          seq += 1
          if (latencyMs > 0) await new Promise((r) => setTimeout(r, latencyMs))
          if (mode === 'transient_503') {
            throw Object.assign(new Error('synthetic transient 503'), { status: 503 })
          }
          return {
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    category: 'work',
                    priority: 3,
                    summary: `Synthetic injected triage #${seq}`,
                    action_items: [],
                    needs_reply: false,
                    addressed_to_me: true,
                    confidence: 0.9
                  })
                }
              }
            ],
            usage: { prompt_tokens: 180, completion_tokens: 40 }
          }
        }
      }
    }
  })
}

describe('AI contention workload contracts (synthetic, isolated)', () => {
  afterEach(() => {
    injectedClientFactory = null
  })

  it('labels stub contention separately from real local inference scopes', () => {
    expect(contentionScopeFor('idle', 'none', 'none')).toBe('idle_baseline')
    expect(
      contentionScopeFor('active_triage_and_embed', 'loopback_http_stub', 'in_process_stub')
    ).toBe('app_scheduling_and_db_only')
    expect(contentionScopeFor('active_embed_only', 'none', 'production_onnx')).toBe(
      'real_local_embedding_production_backend'
    )
    expect(
      contentionScopeFor('active_triage_and_embed', 'local_openai_server', 'in_process_stub')
    ).toBe('real_local_text_and_embedding')
  })

  it('accepts only the simplified embedding backend modes', () => {
    expect(parseEmbeddingBackendMode(undefined)).toBe('in_process_stub')
    expect(parseEmbeddingBackendMode('production_onnx')).toBe('production_onnx')
    expect(parseEmbeddingBackendMode('none')).toBe('none')
    // The removed duplicate ONNX backends fail loudly instead of measuring nothing
    expect(() => parseEmbeddingBackendMode('worker_thread_onnx')).toThrow(
      /Unknown NOCTUA_AI_CONTENTION_EMBED_MODE/
    )
    expect(() => parseEmbeddingBackendMode('in_process_onnx')).toThrow(
      /Unknown NOCTUA_AI_CONTENTION_EMBED_MODE/
    )
  })

  it('enforces safe local model cache and loopback-only local LLM guardrails', () => {
    expect(validateSafeLocalModelCacheDir(undefined)).toEqual({
      ok: false,
      reason: 'missing_explicit_cache_dir'
    })
    expect(
      validateSafeLocalModelCacheDir(
        join(homedir(), 'Library', 'Application Support', 'noctua', 'models')
      )
    ).toEqual({
      ok: false,
      reason: 'installed_profile_forbidden'
    })
    expect(validateSafeLocalModelCacheDir(join(homedir(), '.noctua', 'models'))).toEqual({
      ok: false,
      reason: 'installed_profile_forbidden'
    })

    const tempCache = mkdtempSync(join(tmpdir(), 'noctua-cache-check-'))
    try {
      expect(validateSafeLocalModelCacheDir(tempCache)).toEqual({
        ok: false,
        reason: 'cached_model_not_found'
      })
      const modelDir = join(tempCache, 'Xenova', 'multilingual-e5-base')
      const onnxFile = join(modelDir, 'onnx', 'model_quantized.onnx')
      mkdirSync(join(modelDir, 'onnx'), { recursive: true })
      writeFileSync(onnxFile, 'fake-header')
      expect(validateSafeLocalModelCacheDir(tempCache)).toEqual({
        ok: false,
        reason: 'cached_model_not_found'
      })
      for (const name of ['config.json', 'tokenizer.json', 'tokenizer_config.json']) {
        writeFileSync(join(modelDir, name), '{}')
      }
      expect(validateSafeLocalModelCacheDir(tempCache).ok).toBe(true)
      rmSync(onnxFile)
      linkSync(join(modelDir, 'config.json'), onnxFile)
      expect(validateSafeLocalModelCacheDir(tempCache)).toEqual({
        ok: false,
        reason: 'unsafe_cache_path'
      })
    } finally {
      rmSync(tempCache, { recursive: true, force: true })
    }

    expect(validateSafeLocalLlmUrl('http://127.0.0.1:11434/v1').ok).toBe(true)
    expect(validateSafeLocalLlmUrl('http://localhost:1234/v1').ok).toBe(true)
    expect(validateSafeLocalLlmUrl('https://openrouter.ai/api/v1')).toEqual({
      ok: false,
      reason: 'non_loopback_forbidden'
    })
  })

  it('distinguishes retries, unavailable providers, budget blocks, and sustained starvation', () => {
    const base = {
      enabled: true,
      initialEligible: 50,
      finalVerifiedCompleted: 0,
      durationMs: 2_000,
      starvationThresholdMs: 1_000
    }

    expect(
      classifySubsystemProgress({
        ...base,
        timeline: [
          {
            elapsedMs: 0,
            completed: 0,
            remaining: 50,
            retries: 0,
            skippedUnavailable: 0,
            blockedBreaker: 0,
            blockedBudget: 0,
            failedPermanently: 0,
            errors: 0
          },
          {
            elapsedMs: 1_200,
            completed: 0,
            remaining: 50,
            retries: 0,
            skippedUnavailable: 2,
            blockedBreaker: 0,
            blockedBudget: 0,
            failedPermanently: 0,
            errors: 0
          }
        ]
      }).starvation
    ).toBe('provider_unavailable')

    expect(
      classifySubsystemProgress({
        ...base,
        timeline: [
          {
            elapsedMs: 0,
            completed: 0,
            remaining: 50,
            retries: 0,
            skippedUnavailable: 0,
            blockedBreaker: 0,
            blockedBudget: 0,
            failedPermanently: 0,
            errors: 0
          },
          {
            elapsedMs: 1_200,
            completed: 0,
            remaining: 50,
            retries: 5,
            skippedUnavailable: 0,
            blockedBreaker: 1,
            blockedBudget: 0,
            failedPermanently: 0,
            errors: 0
          }
        ]
      }).starvation
    ).toBe('retrying_or_breaker')

    expect(
      classifySubsystemProgress({
        ...base,
        timeline: [
          {
            elapsedMs: 0,
            completed: 0,
            remaining: 50,
            retries: 0,
            skippedUnavailable: 0,
            blockedBreaker: 0,
            blockedBudget: 0,
            failedPermanently: 0,
            errors: 0
          },
          {
            elapsedMs: 1_200,
            completed: 0,
            remaining: 50,
            retries: 0,
            skippedUnavailable: 0,
            blockedBreaker: 0,
            blockedBudget: 3,
            failedPermanently: 0,
            errors: 0
          }
        ]
      }).starvation
    ).toBe('budget_blocked')

    expect(
      classifySubsystemProgress({
        ...base,
        timeline: [
          {
            elapsedMs: 0,
            completed: 0,
            remaining: 50,
            retries: 0,
            skippedUnavailable: 0,
            blockedBreaker: 0,
            blockedBudget: 0,
            failedPermanently: 0,
            errors: 0
          },
          {
            elapsedMs: 1_200,
            completed: 0,
            remaining: 50,
            retries: 0,
            skippedUnavailable: 0,
            blockedBreaker: 0,
            blockedBudget: 0,
            failedPermanently: 0,
            errors: 0
          }
        ]
      }).starvation
    ).toBe('sustained_starvation')

    expect(
      classifySubsystemProgress({
        ...base,
        finalVerifiedCompleted: 12,
        timeline: [
          {
            elapsedMs: 0,
            completed: 0,
            remaining: 50,
            retries: 0,
            skippedUnavailable: 0,
            blockedBreaker: 0,
            blockedBudget: 0,
            failedPermanently: 0,
            errors: 0
          },
          {
            elapsedMs: 600,
            completed: 6,
            remaining: 44,
            retries: 0,
            skippedUnavailable: 0,
            blockedBreaker: 0,
            blockedBudget: 0,
            failedPermanently: 0,
            errors: 0
          },
          {
            elapsedMs: 1_200,
            completed: 12,
            remaining: 38,
            retries: 0,
            skippedUnavailable: 0,
            blockedBreaker: 0,
            blockedBudget: 0,
            failedPermanently: 0,
            errors: 0
          }
        ]
      }).starvation
    ).toBe('none')
  })

  it('runs idle vs active contention with injected ForegroundObserver, additive metrics, and clean teardown', async () => {
    injectedClientFactory = makeDeterministicFakeOpenAiFactory({ latencyMs: 6 })
    const seenStates: string[] = []
    const tempRoot = mkdtempSync(join(tmpdir(), 'noctua-contention-unit-'))
    const outPath = join(tempRoot, 'dry-run.json')

    const externalObserver: ForegroundObserver = {
      kind: 'injected_external',
      name: 'unit-injected-observer',
      onPhaseStart(ctx) {
        seenStates.push(ctx.workloadState)
      },
      probe(_ctx, tickIndex): ForegroundProbeSample[] {
        const t = Date.now()
        return [
          {
            op: 'injected.synthetic.tick',
            startedAt: t,
            finishedAt: t + 1,
            latencyMs: 1 + (tickIndex % 3),
            error: null
          }
        ]
      },
      onPhaseEnd(ctx) {
        return { observedPhase: ctx.workloadState === 'idle' ? 0 : 1 }
      }
    }

    try {
      const report = await runAiContentionWorkload({
        messages: 120,
        minTriageEligible: 20,
        phaseDurationMs: 450,
        probeIntervalMs: 80,
        sampleIntervalMs: 120,
        starvationThresholdMs: 300,
        stubEmbedBatchLatencyMs: 6,
        useInjectedTriageClient: true,
        foregroundObserver: externalObserver,
        tempRootDir: tempRoot,
        outPath,
        phases: [
          { phaseId: 'idle', workloadState: 'idle' },
          {
            phaseId: 'active_stub',
            workloadState: 'active_triage_and_embed',
            triageMode: 'injected_client_stub',
            embeddingMode: 'in_process_stub'
          },
          {
            phaseId: 'unavailable_triage',
            workloadState: 'active_triage_only',
            triageMode: 'injected_client_stub',
            simulateUnavailableProvider: true
          },
          {
            phaseId: 'real_production_onnx_missing_cache',
            workloadState: 'active_embed_only',
            embeddingMode: 'production_onnx'
          }
        ]
      })

      expect(existsSync(outPath)).toBe(true)
      expect(seenStates).toEqual(['idle', 'active_triage_and_embed', 'active_triage_only'])
      expect(report.phases).toHaveLength(4)

      const [idle, active, unavailable, onnxUnavailable] = report.phases

      // Identical initial dataset across idle and active
      expect(idle.dataset.totalMessages).toBe(120)
      expect(active.dataset.totalMessages).toBe(120)
      expect(active.dataset.initialTriageEligible).toBe(idle.dataset.initialTriageEligible)
      expect(active.dataset.initialEmbedPending).toBe(idle.dataset.initialEmbedPending)

      // Idle makes zero background mutations
      expect(idle.workloadState).toBe('idle')
      expect(idle.contentionScope).toBe('idle_baseline')
      expect(idle.progress.triage.completed).toBe(0)
      expect(idle.progress.embeddings.completed).toBe(0)
      expect(idle.foregroundObserverKind).toBe('injected_external')

      // Active stub makes real progress on BOTH triage and embeddings and records additive metrics
      expect(active.status).toBe('completed')
      expect(active.workloadState).toBe('active_triage_and_embed')
      expect(active.contentionScope).toBe('app_scheduling_and_db_only')
      expect(active.progress.triage.completed).toBeGreaterThan(0)
      expect(active.progress.triage.finalVerifiedCompleted).toBeGreaterThan(0)
      expect(active.progress.triage.starvation).toBe('none')
      expect(active.progress.embeddings.completed).toBeGreaterThan(0)
      expect(active.progress.embeddings.finalVerifiedCompleted).toBeGreaterThan(0)
      expect(active.progress.embeddings.starvation).toBe('none')
      expect(active.metricsCounters['ai.job.started']).toBeGreaterThan(0)
      expect(active.metricsCounters['ai.job.triage.completed']).toBeGreaterThan(0)
      expect(active.metricsCounters['ai.embed.indexed']).toBeGreaterThan(0)
      expect(active.aiTimings.embedWriteTxMs?.count ?? 0).toBeGreaterThan(0)
      expect(active.aiTimings.embedPendingQueryMs?.count ?? 0).toBeGreaterThan(0)
      expect(active.sampler.summary.sampleCount).toBeGreaterThanOrEqual(2)

      // Unavailable provider is classified distinctly from starvation
      expect(unavailable.progress.triage.completed).toBe(0)
      expect(unavailable.progress.triage.skippedUnavailable).toBeGreaterThan(0)
      expect(unavailable.progress.triage.starvation).toBe('provider_unavailable')

      // Missing real ONNX cache reports unavailable cleanly without downloading
      expect(onnxUnavailable.status).toBe('unavailable')
      expect(onnxUnavailable.unavailableReason).toBe('embedding:missing_explicit_cache_dir')
      expect(onnxUnavailable.contentionScope).toBe('real_local_embedding_production_backend')

      // Comparisons generated against idle baseline
      expect(report.comparisons.length).toBe(3)
      expect(report.comparisons[0].activePhaseId).toBe('active_stub')
      expect(report.comparisons[0].foregroundDeltas[0]?.op).toBe('injected.synthetic.tick')
    } finally {
      rmSync(tempRoot, { recursive: true, force: true })
    }
  }, 30_000)

  it('classifies transient 503 triage errors as retrying_or_breaker rather than starvation', async () => {
    injectedClientFactory = makeDeterministicFakeOpenAiFactory({
      latencyMs: 2,
      mode: 'transient_503'
    })
    const report = await runAiContentionWorkload({
      messages: 80,
      minTriageEligible: 12,
      phaseDurationMs: 400,
      probeIntervalMs: 100,
      sampleIntervalMs: 100,
      starvationThresholdMs: 200,
      useInjectedTriageClient: true,
      phases: [
        {
          phaseId: 'triage_503_retries',
          workloadState: 'active_triage_only',
          triageMode: 'injected_client_stub'
        }
      ]
    })

    const phase = report.phases[0]
    expect(phase.progress.triage.completed).toBe(0)
    expect(phase.progress.triage.retries).toBeGreaterThan(0)
    expect(phase.progress.triage.starvation).toBe('retrying_or_breaker')
  })

  // The kept loopback stub is the only triage transport the standalone replay needs.
  // Its fault branches are exercised directly (deterministic, no SDK involved), so they
  // are not dead code: 429 with Retry-After and an unparsable answer.
  it('serves deterministic loopback faults: 429 with Retry-After and invalid JSON', async () => {
    const post = (baseUrl: string): Promise<Response> =>
      fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'synthetic-triage-v1', messages: [] })
      })

    const rateLimitedServer = await createLoopbackTriageServer({
      latencyMs: 0,
      faultMode: 'transient_429',
      retryAfterSec: 2
    })
    try {
      const response = await post(rateLimitedServer.baseUrl)
      expect(response.status).toBe(429)
      expect(response.headers.get('retry-after')).toBe('2')
      const stats = rateLimitedServer.stats()
      expect(stats.requestsReceived).toBe(1)
      expect(stats.responsesError).toBe(1)
      expect(stats.responsesOk).toBe(0)
    } finally {
      await rateLimitedServer.close()
    }

    const invalidJsonServer = await createLoopbackTriageServer({
      latencyMs: 0,
      faultMode: 'invalid_json'
    })
    try {
      const response = await post(invalidJsonServer.baseUrl)
      expect(response.status).toBe(200)
      const body = (await response.json()) as {
        choices: Array<{ message: { content: string } }>
      }
      expect(() => JSON.parse(body.choices[0].message.content)).toThrow()
      expect(invalidJsonServer.stats().responsesOk).toBe(1)
    } finally {
      await invalidJsonServer.close()
    }
  })

  // An unparsable model answer through the real AiQueue/EmbeddingIndexer path is a
  // retry, never starvation. (A server-side 429 cannot be used here: the OpenAI SDK
  // retries inside the request, so the phase ends while the request is still in flight.)
  it('classifies an invalid model answer from the loopback stub as retrying, not starvation', async () => {
    const report = await runAiContentionWorkload({
      messages: 60,
      minTriageEligible: 12,
      phaseDurationMs: 400,
      probeIntervalMs: 100,
      sampleIntervalMs: 100,
      starvationThresholdMs: 200,
      loopbackLatencyMs: 1,
      phases: [
        {
          phaseId: 'loopback_invalid_json',
          workloadState: 'active_triage_only',
          triageMode: 'loopback_http_stub',
          loopbackFaultMode: 'invalid_json'
        }
      ]
    })

    const phase = report.phases[0]
    expect(phase.status).toBe('completed')
    expect(phase.backendStats.loopbackServer?.responsesOk).toBeGreaterThan(0)
    expect(phase.progress.triage.completed).toBe(0)
    expect(phase.progress.triage.retries).toBeGreaterThan(0)
    expect(phase.progress.triage.starvation).toBe('retrying_or_breaker')
  }, 30_000)

  const postJson = async (
    baseUrl: string,
    path: string,
    body: unknown
  ): Promise<{ status: number; json: unknown }> => {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    })
    return { status: res.status, json: await res.json() }
  }

  it('answers System One requests schema-valid and consistently for one mail', async () => {
    const server = await createLoopbackTriageServer({ latencyMs: 0 })
    try {
      const state = 'Note\n\nFrom: a <a@example.org>\nSubject: Re: Projekt meeting Frage\n\nContent'
      const first = await postJson(server.baseUrl, '/systemone', {
        model: 'synthetic-decision-v1',
        state,
        questions: {
          category: { type: 'choice', instructions: 'c', criteria: { work: 'w', other: 'o' } },
          has_request: { type: 'noul', instructions: 'r' }
        }
      })
      // Same mail (same Subject line), asked separately as decideEach does
      const second = await postJson(server.baseUrl, '/systemone', {
        model: 'synthetic-decision-v1',
        state: `${state}\n\nReply-To: x`,
        questions: { priority: { type: 'score', instructions: 'p', criteria: ['a', 'b'] } }
      })
      expect(first.status).toBe(200)
      const answers = (first.json as { answers: Record<string, Record<string, unknown>> }).answers
      expect(answers.category).toMatchObject({ type: 'choice', choice: 'work' })
      expect(answers.category.probabilities).toEqual({ work: 0.8, other: 0.1 })
      expect(answers.has_request).toMatchObject({ type: 'noul' })
      expect((second.json as { answers: Record<string, unknown> }).answers.priority).toMatchObject({
        type: 'score',
        legend: {}
      })
      // The same question asked again for the same mail (different context
      // blocks, same Subject) gives the same value: the eight per-question
      // requests of one mail agree on the request gate.
      const again = await postJson(server.baseUrl, '/systemone', {
        model: 'synthetic-decision-v1',
        state: `${state}\n\nSignals: known contact`,
        questions: { has_request: { type: 'noul', instructions: 'r' } }
      })
      expect(
        (again.json as { answers: { has_request: { noul: number } } }).answers.has_request.noul
      ).toBe((answers.has_request as { noul: number }).noul)
      expect(server.stats().systemOne.requests).toBe(3)
      expect(server.stats().systemOne.ok).toBe(3)
    } finally {
      await server.close()
    }
  })

  it('emulates a serial local runner so queue delay is observable per endpoint', async () => {
    const server = await createLoopbackTriageServer({ latencyMs: 40, serverConcurrency: 1 })
    try {
      const background = { model: 'synthetic-triage-v1', messages: [] }
      const inFlight = [1, 2, 3].map(() =>
        postJson(server.baseUrl, '/chat/completions', background)
      )
      await new Promise((r) => setTimeout(r, 5))
      const started = performance.now()
      const foreground = await postJson(server.baseUrl, '/chat/completions', {
        model: 'fg-probe-chat',
        messages: []
      })
      const latency = performance.now() - started
      await Promise.all(inFlight)

      expect(foreground.status).toBe(200)
      const stats = server.stats()
      expect(stats.serverConcurrency).toBe(1)
      expect(stats.inFlightPeak).toBe(1)
      // Fourth in a serial FIFO: served after three background requests
      expect(stats.foregroundProbe.requests).toBe(1)
      expect(stats.foregroundProbe.queueWaitP50Ms).toBeGreaterThanOrEqual(60)
      expect(stats.chatCompletions.requests).toBe(4)
      expect(latency).toBeGreaterThanOrEqual(100)
    } finally {
      await server.close()
    }
  })

  it('runs hybrid triage with the nested System One fan-out plus foreground AI probes', async () => {
    const report = await runAiContentionWorkload({
      messages: 120,
      minTriageEligible: 20,
      // One triage job is 8 nested System One calls; on a quiet machine the gap
      // between completions is ~150 ms, on a loaded 2–4 core CI runner ~300 ms.
      // A 300 ms threshold therefore measured host CPU load, not scheduling.
      // Starvation here means no progress for half of the phase.
      phaseDurationMs: 2000,
      probeIntervalMs: 60,
      sampleIntervalMs: 120,
      starvationThresholdMs: 1000,
      loopbackLatencyMs: 8,
      stubEmbedBatchLatencyMs: 6,
      foregroundAiProbe: true,
      phases: [
        { phaseId: 'idle', workloadState: 'idle' },
        {
          phaseId: 'active_systemone',
          workloadState: 'active_triage_and_embed',
          triageMode: 'loopback_systemone_stub',
          embeddingMode: 'in_process_stub'
        }
      ]
    })

    const [idle, active] = report.phases
    expect(idle.status).toBe('completed')
    expect(active.status).toBe('completed')
    expect(active.contentionScope).toBe('app_scheduling_and_db_only')
    expect(active.progress.triage.completed).toBeGreaterThan(0)
    expect(active.progress.triage.starvation).toBe('none')
    expect(active.progress.embeddings.completed).toBeGreaterThan(0)

    // Actual nested requests, counted by the mock (ground truth, not app metrics)
    const server = active.backendStats.loopbackServer!
    const completed = active.progress.triage.completed
    expect(server.systemOne.requests).toBeGreaterThanOrEqual(8 * completed)
    // Bounded by the scheduler while it is on: background work uses one slot of
    // the local server (NOCTUA_LOCAL_AI_MAX_BACKGROUND=2 allows two). With
    // NOCTUA_LOCAL_AI_SCHEDULING=off the fan-out is ungated again.
    if (localSchedulingEnabled()) {
      expect(server.systemOne.inFlightPeak).toBeGreaterThanOrEqual(1)
      expect(server.systemOne.inFlightPeak).toBeLessThanOrEqual(
        localLlmPolicy().maxBackgroundInFlight
      )
    } else {
      expect(server.systemOne.inFlightPeak).toBeGreaterThan(1)
    }
    expect(server.systemOne.ok).toBe(server.systemOne.requests)

    // Both phases probe the same foreground paths; idle has no background traffic
    const ops = (phase: (typeof report.phases)[number]): string[] =>
      phase.foreground.byOp.map((op) => op.op)
    expect(ops(idle)).toEqual(
      expect.arrayContaining(['ai.foreground.chatComplete', 'ai.foreground.embedQuery'])
    )
    expect(ops(active)).toEqual(
      expect.arrayContaining(['ai.foreground.chatComplete', 'ai.foreground.embedQuery'])
    )
    for (const phase of [idle, active]) {
      for (const op of phase.foreground.byOp.filter((o) => o.op.startsWith('ai.foreground.'))) {
        expect(op.errors, `${phase.phaseId} ${op.op}`).toBe(0)
      }
    }
    const idleServer = idle.backendStats.loopbackServer!
    expect(idleServer.systemOne.requests).toBe(0)
    expect(idleServer.foregroundProbe.requests).toBeGreaterThan(0)
    expect(idle.metricsCounters['ai.job.started']).toBeUndefined()
    expect(idle.progress.embeddings.completed).toBe(0)
    // Idle foreground probes never wait at the mock
    expect(idleServer.foregroundProbe.queueWaitMaxMs).toBeLessThan(5)

    expect(report.comparisons[0].foregroundDeltas.map((d) => d.op)).toEqual(
      expect.arrayContaining(['ai.foreground.chatComplete', 'ai.foreground.embedQuery'])
    )
    expect(report.config.foregroundAiProbe).toBe(true)
  }, 30_000)
})

const contentionEnabled = process.env.NOCTUA_AI_CONTENTION === '1'
const contentionDescribe = contentionEnabled ? describe : describe.skip

contentionDescribe('Opt-in background AI contention benchmark (synthetic, isolated)', () => {
  it(
    'compares idle vs active background triage and embedding on identical synthetic mailbox',
    async () => {
      const messages = Number(process.env.NOCTUA_AI_CONTENTION_MESSAGES ?? 2_000)
      const phaseDurationMs = Number(process.env.NOCTUA_AI_CONTENTION_DURATION_MS ?? 2_500)
      const loopbackLatencyMs = Number(process.env.NOCTUA_AI_CONTENTION_LOOPBACK_MS ?? 20)
      const stubEmbedBatchLatencyMs = Number(process.env.NOCTUA_AI_CONTENTION_EMBED_STUB_MS ?? 12)
      const probeIntervalMs = Number(process.env.NOCTUA_AI_CONTENTION_PROBE_MS ?? 120)
      const fgLatencyMs = Number(
        process.env.NOCTUA_AI_CONTENTION_FG_LATENCY_MS ?? loopbackLatencyMs
      )
      const transport =
        process.env.NOCTUA_AI_CONTENTION_TRANSPORT === 'injected' ? 'injected' : 'loopback'
      const splitPhases = process.env.NOCTUA_AI_CONTENTION_SPLIT === '1'
      const embedMode = parseEmbeddingBackendMode(process.env.NOCTUA_AI_CONTENTION_EMBED_MODE)
      const modelCacheDir = process.env.NOCTUA_AI_CONTENTION_MODEL_CACHE_DIR
      const localLlmBaseUrl = process.env.NOCTUA_AI_CONTENTION_LOCAL_LLM_URL
      const localLlmModel = process.env.NOCTUA_AI_CONTENTION_LOCAL_LLM_MODEL

      if (transport === 'injected') {
        injectedClientFactory = makeDeterministicFakeOpenAiFactory({ latencyMs: loopbackLatencyMs })
      } else {
        injectedClientFactory = null
      }

      const triageMode: TriageBackendMode = localLlmBaseUrl
        ? 'local_openai_server'
        : process.env.NOCTUA_AI_CONTENTION_TRIAGE === 'systemone'
          ? 'loopback_systemone_stub'
          : transport === 'injected'
            ? 'injected_client_stub'
            : 'loopback_http_stub'
      const serverConcurrency = Number(process.env.NOCTUA_AI_CONTENTION_SERVER_CONCURRENCY ?? 0)
      const foregroundAi = process.env.NOCTUA_AI_CONTENTION_FG_AI === '1'
      const heavyForeground = process.env.NOCTUA_AI_CONTENTION_HEAVY_FG === '1'

      const phases: AiContentionPhaseSpec[] = [{ phaseId: 'idle', workloadState: 'idle' }]
      if (splitPhases) {
        phases.push(
          {
            phaseId: `active_triage_only_${triageMode}`,
            workloadState: 'active_triage_only',
            triageMode,
            localLlmBaseUrl,
            localLlmModel
          },
          {
            phaseId: `active_embed_only_${embedMode}`,
            workloadState: 'active_embed_only',
            embeddingMode: embedMode,
            modelCacheDir
          }
        )
      }
      phases.push({
        phaseId: `active_combined_${triageMode}_${embedMode}`,
        workloadState: 'active_triage_and_embed',
        triageMode,
        embeddingMode: embedMode,
        modelCacheDir,
        localLlmBaseUrl,
        localLlmModel
      })
      if (heavyForeground) {
        // Same load, but the user keeps the local resource busy: measures the
        // anti-starvation floor of the background queue under continuous input.
        phases.push({
          phaseId: `active_heavy_foreground_${triageMode}_${embedMode}`,
          workloadState: 'active_triage_and_embed',
          triageMode,
          embeddingMode: embedMode,
          modelCacheDir,
          localLlmBaseUrl,
          localLlmModel,
          foregroundAiEveryTick: true
        })
      }

      const outPath =
        process.env.NOCTUA_AI_CONTENTION_OUT ??
        join(process.cwd(), 'test', 'local', 'out', `ai-contention-${messages}.json`)

      try {
        const report = await runAiContentionWorkload({
          messages,
          phaseDurationMs,
          probeIntervalMs,
          loopbackLatencyMs,
          stubEmbedBatchLatencyMs,
          useInjectedTriageClient: transport === 'injected',
          phases,
          outPath,
          serverConcurrency,
          foregroundAiProbe: foregroundAi,
          foregroundAiIntervalMs: Number(process.env.NOCTUA_AI_CONTENTION_FG_INTERVAL_MS ?? 0),
          foregroundAiLatencyMs: fgLatencyMs,
          concurrencyCaveats: process.env.NOCTUA_AI_CONTENTION_CAVEAT
            ? [process.env.NOCTUA_AI_CONTENTION_CAVEAT]
            : []
        })

        const lines = [
          `\nAI Contention Benchmark (${messages} msgs, seed ${report.seedTiming.seedMs} ms, optimize ${report.seedTiming.optimizeMs} ms)`,
          `  mock serverConcurrency=${serverConcurrency || 'unlimited'} foregroundAi=${foregroundAi}` +
            (foregroundAi
              ? ` fgIntervalMs=${process.env.NOCTUA_AI_CONTENTION_FG_INTERVAL_MS ?? 'every 2nd tick'}`
              : '')
        ]
        for (const p of report.phases) {
          lines.push(
            `  [${p.phaseId}] state=${p.workloadState} scope=${p.contentionScope} status=${p.status} ` +
              `triage=${p.progress.triage.completed}/${p.progress.triage.initialEligible} (${p.progress.triage.throughputPerSec}/s, ${p.progress.triage.starvation}) ` +
              `embed=${p.progress.embeddings.completed}/${p.progress.embeddings.initialEligible} (${p.progress.embeddings.throughputPerSec}/s, ${p.progress.embeddings.starvation}) ` +
              `loopP99Max=${p.sampler.summary.loopP99MaxMs}ms loopMax=${p.sampler.summary.loopMaxMs}ms mainCpuMean=${p.sampler.summary.mainCpuMeanPct}%`
          )
          const s = p.backendStats.loopbackServer
          if (s) {
            lines.push(
              `      nested requests: jobs=${p.metricsCounters['ai.job.started'] ?? 0} ` +
                `systemOne=${s.systemOne.requests} (peak in flight ${s.systemOne.inFlightPeak}, server queue wait p50/p95 ${s.systemOne.queueWaitP50Ms}/${s.systemOne.queueWaitP95Ms} ms) ` +
                `chat=${s.chatCompletions.requests} (peak ${s.chatCompletions.inFlightPeak}) ` +
                `fgProbe=${s.foregroundProbe.requests} (server queue wait p50/p95 ${s.foregroundProbe.queueWaitP50Ms}/${s.foregroundProbe.queueWaitP95Ms} ms, latency p50/p95 ${s.foregroundProbe.latencyP50Ms}/${s.foregroundProbe.latencyP95Ms} ms)`
            )
          }
          const st = p.backendStats.stubEmbed
          if (st && st.queryRequests > 0) {
            lines.push(
              `      embed stub: queries=${st.queryRequests} (latency p50/p95 ${st.queryLatencyP50Ms}/${st.queryLatencyP95Ms} ms) passageBatches=${st.passageRequests}`
            )
          }
          const provider = p.aiTimings.provider
          if (provider.length > 0) {
            lines.push(
              `      scheduler: ` +
                provider
                  .map(
                    (t) =>
                      `${t.name.replace('ai.provider.', '')} n=${t.count} p50=${t.p50Ms} p95=${t.p95Ms}`
                  )
                  .join(' | ')
            )
            const picked = [
              'ai.provider.inFlightPeak',
              'ai.provider.promoted',
              'ai.provider.abortedWhileQueued'
            ]
              .map(
                (k) =>
                  `${k.replace('ai.provider.', '')}=${p.metricsGauges[k] ?? p.metricsCounters[k] ?? 0}`
              )
              .join(' ')
            lines.push(`      scheduler gauges/counters: ${picked}`)
          } else {
            lines.push('      scheduler: (no ai.provider.* metrics — scheduler not present)')
          }
        }
        for (const c of report.comparisons) {
          lines.push(
            `  Delta (${c.baselinePhaseId} -> ${c.activePhaseId}, scope=${c.contentionScope}):`
          )
          for (const d of c.foregroundDeltas) {
            lines.push(
              `    ${d.op.padEnd(36)} p50 ${d.idleP50Ms} -> ${d.activeP50Ms} (${d.deltaP50Ms >= 0 ? '+' : ''}${d.deltaP50Ms} ms) | ` +
                `p95 ${d.idleP95Ms} -> ${d.activeP95Ms} (${d.deltaP95Ms >= 0 ? '+' : ''}${d.deltaP95Ms} ms) | ` +
                `p99 ${d.idleP99Ms} -> ${d.activeP99Ms} (${d.deltaP99Ms >= 0 ? '+' : ''}${d.deltaP99Ms} ms) n=${d.idleCount}/${d.activeCount}`
            )
          }
          lines.push(
            `    main-process CPU mean ${c.samplerDelta.idleMainCpuMeanPct}% -> ${c.samplerDelta.activeMainCpuMeanPct}% ` +
              `(app-side only; mock provider CPU is not inference evidence)`
          )
        }
        lines.push(`  → ${outPath}`)
        console.log(lines.join('\n'))

        const idle = report.phases.find((p) => p.workloadState === 'idle')!
        const last = report.phases.at(-1)!
        expect(idle.status).toBe('completed')
        if (last.status === 'completed') {
          expect(last.progress.triage.completed).toBeGreaterThan(0)
          expect(last.progress.embeddings.completed).toBeGreaterThan(0)
          if (fgLatencyMs < 1_000) {
            expect(last.progress.triage.starvation).toBe('none')
            expect(last.progress.embeddings.starvation).toBe('none')
          } else {
            // A serial mock occupied by long foreground generations is server-bound:
            // the harness reports that stall as sustained_starvation by design. What
            // the scheduler guarantees here is admission after the anti-starvation wait.
            if (process.env.NOCTUA_LOCAL_AI_SCHEDULING !== 'off') {
              expect(last.metricsCounters['ai.provider.promoted'] ?? 0).toBeGreaterThan(0)
            }
          }
        }
      } finally {
        injectedClientFactory = null
      }
    },
    5 * 60_000
  )
})
