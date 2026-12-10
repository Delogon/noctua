import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import {
  APPLE_FM_POLICY,
  EMBED_POLICY,
  LOCAL_LLM_POLICY,
  LocalResourceGate,
  currentAiLane,
  localModelResource,
  localLlmPolicy,
  localResourceGate,
  noteForegroundActivity,
  resetLocalResourceGates,
  runAsBackground,
  withLocalResource,
  type GatePolicy
} from '@main/ai/local-resource-gate'
import { metrics } from '@main/diagnostics/metrics'
import { closeTestDb, createTestDb, makeEnvelope, seedAccount, seedFolder } from '../helpers/db'
import { upsertEnvelope } from '@main/mail/ingest'
import { createProfile, getClient, setTaskAssignment } from '@main/ai/providers/registry'
import { decide, type Questions } from '@main/ai/providers/systemone'
import { embed, embedQuery, setEmbedBackend } from '@main/ai/embeddings'
import { appleGate } from '@main/ai/apple-fm'
import { AiQueue } from '@main/ai/queue'

// Scheduling of requests to local AI resources: the user's request goes first,
// background work stays bounded but is never starved, nothing in flight is
// cancelled, and cloud APIs are left alone.

const runTriageMock = vi.hoisted(() => vi.fn())
vi.mock('@main/ai/triage', () => ({
  PROMPT_VERSION: 1,
  runTriage: (...args: unknown[]) => runTriageMock(...args)
}))

// The Apple FM helper binary does not exist in tests: a fake serve process
// that records the request lines and lets the test answer them.
const fm = vi.hoisted(() => ({
  written: [] as Array<{ id: number; mode: string }>,
  onStdout: null as ((chunk: string) => void) | null
}))
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return {
    ...actual,
    spawn: () => {
      const child = {
        exitCode: null as number | null,
        stdout: {
          setEncoding: () => {},
          on: (event: string, listener: (chunk: string) => void) => {
            if (event === 'data') fm.onStdout = listener
          }
        },
        stdin: {
          write: (line: string, done: (error: Error | null | undefined) => void) => {
            fm.written.push(JSON.parse(line))
            done(null)
            return true
          }
        },
        on: () => {},
        kill: () => {}
      }
      return child
    }
  }
})
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    existsSync: (path: Parameters<typeof actual.existsSync>[0]) =>
      String(path).endsWith('noctua-fm') || actual.existsSync(path)
  }
})

// The whole file runs on fake timers: the gate decides by performance.now()
// and wakes itself with setTimeout, so every wait below is simulated time and
// the outcome cannot depend on how fast or loaded the machine is.
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date']
  })
  // AbortSignal.timeout() runs on a real timer that fake timers do not reach;
  // build it on the faked setTimeout so request timeouts follow simulated time.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
    const controller = new AbortController()
    setTimeout(
      () => controller.abort(new DOMException('The operation timed out.', 'TimeoutError')),
      ms
    )
    return controller.signal
  })
})
afterEach(() => {
  vi.useRealTimers()
})

/** Test driver: lets `ms` of simulated time pass, running due timers and promise callbacks. */
const tick = (ms = 0): Promise<void> => vi.advanceTimersByTimeAsync(ms).then(() => undefined)

/** For fakes that stand in for slow work: resolves after `ms` of simulated time. */
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Lets simulated time run until `promise` settles, then returns it. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  let settled = false
  promise.then(
    () => (settled = true),
    () => (settled = true)
  )
  await vi.advanceTimersByTimeAsync(0)
  for (let step = 0; !settled && step < 10_000 && vi.getTimerCount() > 0; step++) {
    await vi.advanceTimersToNextTimerAsync()
  }
  return promise
}

const policy = (over: Partial<GatePolicy> = {}): GatePolicy => ({
  maxInFlight: 1,
  maxBackgroundInFlight: 1,
  backgroundMaxWaitMs: 60_000,
  ...over
})

type Lane = 'foreground' | 'background'

/** acquire() resolves when a request may start; `order` records the start order. */
function tracker(): {
  order: string[]
  start: (
    gate: LocalResourceGate,
    name: string,
    lane: Lane,
    signal?: AbortSignal
  ) => Promise<() => void>
} {
  const order: string[] = []
  return {
    order,
    async start(gate, name, lane, signal) {
      const release = await gate.acquire(lane, 'chat', signal)
      order.push(name)
      return release
    }
  }
}

describe('LocalResourceGate', () => {
  beforeEach(() => {
    resetLocalResourceGates()
    metrics.reset()
  })

  it('serves a foreground request before background requests that queued earlier', async () => {
    const gate = new LocalResourceGate(policy(), 'llm')
    const t = tracker()
    const releaseA = await t.start(gate, 'A background', 'background')
    void t.start(gate, 'B background', 'background')
    void t.start(gate, 'C foreground', 'foreground')
    await tick()
    expect(t.order).toEqual(['A background'])

    releaseA()
    await tick()
    // C jumped over B; the request that was running was left alone
    expect(t.order).toEqual(['A background', 'C foreground'])
    expect(gate.queued).toBe(1)
  })

  it('does not start background work while a foreground request is running', async () => {
    const gate = new LocalResourceGate(policy({ maxInFlight: 2 }), 'llm')
    const t = tracker()
    const releaseForeground = await t.start(gate, 'foreground', 'foreground')
    void t.start(gate, 'background', 'background')
    await tick(10)
    // A second slot is free — background still waits for the user's request
    expect(t.order).toEqual(['foreground'])

    releaseForeground()
    await tick()
    expect(t.order).toEqual(['foreground', 'background'])
  })

  it('bounds concurrent background requests and keeps serving in order', async () => {
    const gate = new LocalResourceGate(policy({ maxInFlight: 2, maxBackgroundInFlight: 2 }), 'llm')
    const t = tracker()
    // Four requests at once; only two may start, so the others stay queued
    const releases = ['1', '2', '3', '4'].map((name) => t.start(gate, name, 'background'))
    await tick()
    expect(t.order).toEqual(['1', '2'])
    expect(gate.queued).toBe(2)
    expect(gate.inFlightPeak).toBe(2)

    ;(await releases[0])()
    await tick()
    expect(t.order).toEqual(['1', '2', '3'])
    ;(await releases[1])()
    await tick()
    expect(t.order).toEqual(['1', '2', '3', '4'])
    ;(await releases[2])()
    ;(await releases[3])()
  })

  it('admits a background request that waited too long, one at a time, keeping a slot free', async () => {
    const gate = new LocalResourceGate(policy({ maxInFlight: 2, backgroundMaxWaitMs: 30 }), 'llm')
    const t = tracker()
    const releaseForeground = await t.start(gate, 'foreground', 'foreground')
    void t.start(gate, 'promoted', 'background')
    await tick(60)
    // The user's request still runs; the aged background request got in anyway
    expect(t.order).toEqual(['foreground', 'promoted'])
    expect(metrics.snapshot().counters['ai.provider.promoted']).toBe(1)

    void t.start(gate, 'second background', 'background')
    void t.start(gate, 'new foreground', 'foreground')
    await tick(60)
    // One promoted request at a time; the newer foreground request is next
    expect(t.order).toEqual(['foreground', 'promoted'])

    releaseForeground()
    await tick()
    expect(t.order).toEqual(['foreground', 'promoted', 'new foreground'])
  })

  it('lets background work progress under continuous foreground use (no starvation)', async () => {
    const gate = new LocalResourceGate(policy({ maxInFlight: 2, backgroundMaxWaitMs: 40 }), 'llm')
    let backgroundStarted = false
    const background = gate.acquire('background', 'chat').then((release) => {
      backgroundStarted = true
      release()
    })
    // Foreground requests back to back, each occupying the resource for 15 ms
    const deadline = performance.now() + 1_000
    while (performance.now() < deadline && !backgroundStarted) {
      const release = await gate.acquire('foreground', 'chat')
      await tick(15)
      release()
    }
    await background
    expect(backgroundStarted).toBe(true)
  })

  it('alternates aged background and queued foreground on a saturated serial resource', async () => {
    const gate = new LocalResourceGate(policy({ backgroundMaxWaitMs: 20 }), 'apple-fm')
    const t = tracker()
    const running = await t.start(gate, 'running', 'foreground')
    const firstForeground = t.start(gate, 'foreground 1', 'foreground')
    const firstBackground = t.start(gate, 'background 1', 'background')
    const secondBackground = t.start(gate, 'background 2', 'background')
    const secondForeground = t.start(gate, 'foreground 2', 'foreground')
    await tick(40)

    running()
    ;(await firstBackground)()
    ;(await firstForeground)()
    ;(await secondBackground)()
    ;(await secondForeground)()
    expect(t.order).toEqual([
      'running',
      'background 1',
      'foreground 1',
      'background 2',
      'foreground 2'
    ])
  })

  it('forgets a request aborted while it waits and frees its place', async () => {
    const gate = new LocalResourceGate(policy(), 'llm')
    const t = tracker()
    const releaseA = await t.start(gate, 'A', 'background')
    const controller = new AbortController()
    const aborted = t.start(gate, 'B aborted', 'foreground', controller.signal)
    await tick()
    expect(gate.queuedForeground).toBe(1)

    controller.abort()
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' })
    expect(gate.queued).toBe(0)
    expect(metrics.snapshot().counters['ai.provider.abortedWhileQueued']).toBe(1)

    releaseA()
    await tick()
    // The aborted request never started
    expect(t.order).toEqual(['A'])
  })

  it('rejects immediately when the signal is already aborted', async () => {
    const gate = new LocalResourceGate(policy(), 'llm')
    const controller = new AbortController()
    controller.abort()
    await expect(gate.acquire('foreground', 'chat', controller.signal)).rejects.toMatchObject({
      name: 'AbortError'
    })
    expect(gate.queued).toBe(0)
  })

  it('never cancels a running request: it keeps its slot until it settles', async () => {
    const gate = localResourceGate('test:running', policy(), 'llm')
    const run = vi.fn(async () => {
      await sleep(30)
      return 'done'
    })
    const running = withLocalResource({
      resource: 'test:running',
      policy: policy(),
      label: 'llm',
      kind: 'chat',
      run
    })
    const later: string[] = []
    const waiting = gate.acquire('foreground', 'chat').then((release) => {
      later.push('started after the running request')
      release()
    })
    await tick(10)
    expect(run).toHaveBeenCalledTimes(1)
    expect(later).toEqual([])
    await expect(settle(running)).resolves.toBe('done')
    await settle(waiting)
    expect(later).toHaveLength(1)
  })

  it('frees the slot when the request fails, so the queue moves on', async () => {
    const failing = withLocalResource({
      resource: 'test:failure',
      policy: policy(),
      label: 'llm',
      kind: 'chat',
      run: async () => {
        throw new Error('provider down')
      }
    })
    await expect(failing).rejects.toThrow('provider down')
    await expect(
      withLocalResource({
        resource: 'test:failure',
        policy: policy(),
        label: 'llm',
        kind: 'chat',
        run: async () => 'next'
      })
    ).resolves.toBe('next')
  })

  it('holds background back while the user is active elsewhere', async () => {
    const gate = new LocalResourceGate(policy({ backgroundMaxWaitMs: 60_000 }), 'llm')
    noteForegroundActivity(150)
    const t = tracker()
    void t.start(gate, 'background', 'background')
    await tick(149)
    expect(t.order).toEqual([])
    // The hold ends after exactly 150 ms; the gate wakes itself for that moment
    await tick(1)
    expect(t.order).toEqual(['background'])
  })

  it('admits aged background work even while foreground activity keeps renewing the hold', async () => {
    expect(LOCAL_LLM_POLICY.backgroundMaxWaitMs).toBe(5_000)
    const gate = new LocalResourceGate(policy({ backgroundMaxWaitMs: 120 }), 'llm')
    noteForegroundActivity(250)
    const t = tracker()
    const waiting = t.start(gate, 'background', 'background')
    await tick(70)
    noteForegroundActivity(250)
    expect(t.order).toEqual([])
    await tick(100)
    expect(t.order).toEqual(['background'])
    ;(await waiting)()
  })

  it('publishes request counts, waits and in-flight peaks per lane', async () => {
    const gate = new LocalResourceGate(policy({ maxInFlight: 2 }), 'llm')
    const releaseForeground = await gate.acquire('foreground', 'chat')
    const background = gate.acquire('background', 'systemone')
    releaseForeground()
    const releaseBackground = await background
    releaseBackground()

    const snapshot = metrics.snapshot()
    expect(snapshot.counters['ai.provider.request.chat.foreground']).toBe(1)
    expect(snapshot.counters['ai.provider.request.systemone.background']).toBe(1)
    expect(snapshot.gauges['ai.provider.inFlight.llm']).toBe(0)
    expect(snapshot.gauges['ai.provider.queued.llm']).toBe(0)
    expect(snapshot.gauges['ai.provider.inFlightPeak.llm']).toBe(1)
    for (const name of [
      'ai.provider.wait.chat.foreground',
      'ai.provider.service.systemone.background'
    ]) {
      expect(snapshot.timings.find((timing) => timing.name === name)?.count, name).toBe(1)
    }
  })

  it('derives the resource key from the origin only and leaves cloud APIs alone', () => {
    // Loopback and private hosts are local regardless of the flag
    expect(localModelResource('http://127.0.0.1:11434/v1', false)).toBe(
      'llm:http://127.0.0.1:11434'
    )
    expect(localModelResource('http://localhost:1234/v1/', false)).toBe('llm:http://localhost:1234')
    expect(localModelResource('http://192.168.1.20:8080/v1', false)).toBe(
      'llm:http://192.168.1.20:8080'
    )
    expect(localModelResource('http://ollama.local/v1', false)).toBe('llm:http://ollama.local')
    // A server the user flagged as local/on-prem
    expect(localModelResource('https://llm.example.org/v1', true)).toBe(
      'llm:https://llm.example.org'
    )
    // Cloud endpoints are not gated at all
    expect(localModelResource('https://openrouter.ai/api/v1', false)).toBeNull()
    expect(localModelResource('https://api.anthropic.com', false)).toBeNull()
    expect(localModelResource('https://api.openai.com/v1', false)).toBeNull()
    expect(localModelResource('not a url', true)).toBeNull()
    // The same server is one resource, whatever path a profile uses
    expect(localModelResource('http://127.0.0.1:11434/api/chat', true)).toBe(
      localModelResource('http://127.0.0.1:11434/v1', true)
    )
  })

  it('preserves active slot accounting when a resource policy changes', async () => {
    const a = localResourceGate('r', LOCAL_LLM_POLICY, 'llm')
    expect(localResourceGate('r', LOCAL_LLM_POLICY, 'llm')).toBe(a)
    const release = await a.acquire('foreground', 'chat')
    expect(localResourceGate('r', APPLE_FM_POLICY, 'llm')).toBe(a)
    let started = false
    const waiting = a.acquire('foreground', 'chat').then((end) => {
      started = true
      return end
    })
    await tick()
    expect(started).toBe(false)
    release()
    ;(await waiting)()
    expect(started).toBe(true)
    expect(localResourceGate('other', LOCAL_LLM_POLICY, 'llm')).not.toBe(a)
  })

  it('keeps the policies explicit: two slots for local text models with one for background, one for Apple FM, queries unbounded', () => {
    expect(LOCAL_LLM_POLICY).toEqual({
      maxInFlight: 2,
      maxBackgroundInFlight: 1,
      backgroundMaxWaitMs: 5_000
    })
    expect(APPLE_FM_POLICY).toMatchObject({ maxInFlight: 1, maxBackgroundInFlight: 1 })
    // Query embeddings never queue behind a running batch; one batch at a time
    expect(EMBED_POLICY.maxInFlight).toBe(Number.POSITIVE_INFINITY)
    expect(EMBED_POLICY.maxBackgroundInFlight).toBe(1)
  })

  it('always keeps a slot free for the foreground: background never takes both', async () => {
    const gate = new LocalResourceGate(LOCAL_LLM_POLICY, 'llm')
    const t = tracker()
    const releases = ['1', '2', '3'].map((name) => t.start(gate, name, 'background'))
    await tick()
    // Three background requests: only one runs, the second slot stays free
    expect(t.order).toEqual(['1'])
    expect(gate.inFlight).toBe(1)

    // The user's request does not wait for a slot: it starts at once
    const releaseForeground = await t.start(gate, 'foreground', 'foreground')
    expect(t.order).toEqual(['1', 'foreground'])
    expect(gate.inFlight).toBe(2)

    releaseForeground()
    ;(await releases[0])()
    await tick()
    expect(t.order).toEqual(['1', 'foreground', '2'])
    ;(await releases[1])()
    ;(await releases[2])()
    expect(gate.inFlightPeak).toBe(2)
  })

  it('lets NOCTUA_LOCAL_AI_MAX_BACKGROUND allow two background requests, ignoring invalid values', () => {
    // vi.stubEnv is undone after the test (unstubEnvs in the config)
    vi.stubEnv('NOCTUA_LOCAL_AI_MAX_BACKGROUND', undefined)
    expect(localLlmPolicy()).toEqual(LOCAL_LLM_POLICY)
    for (const raw of ['2']) {
      vi.stubEnv('NOCTUA_LOCAL_AI_MAX_BACKGROUND', raw)
      expect(localLlmPolicy()).toEqual({ ...LOCAL_LLM_POLICY, maxBackgroundInFlight: 2 })
    }
    for (const raw of ['', '0', '3', '-1', '1.5', 'two']) {
      vi.stubEnv('NOCTUA_LOCAL_AI_MAX_BACKGROUND', raw)
      expect(localLlmPolicy(), JSON.stringify(raw)).toEqual(LOCAL_LLM_POLICY)
    }
  })
})

describe('request lanes', () => {
  beforeEach(() => {
    resetLocalResourceGates()
    metrics.reset()
  })

  it('defaults to the foreground and marks whole background jobs, across awaits', async () => {
    expect(currentAiLane()).toBe('foreground')
    await runAsBackground(async () => {
      expect(currentAiLane()).toBe('background')
      await tick(5)
      expect(currentAiLane()).toBe('background')
      // A request made inside the job inherits the lane: it waits for a
      // foreground request that is running instead of running alongside.
      const gate = localResourceGate('lane', LOCAL_LLM_POLICY, 'llm')
      const release = await gate.acquire('foreground', 'chat')
      let started = false
      const nested = withLocalResource({
        resource: 'lane',
        policy: LOCAL_LLM_POLICY,
        label: 'llm',
        kind: 'systemone',
        run: async () => {
          started = true
        }
      })
      // (two slots: one free, but background does not use it while the foreground runs)
      await tick(10)
      expect(started).toBe(false)
      release()
      await nested
      expect(started).toBe(true)
      expect(metrics.snapshot().counters['ai.provider.request.systemone.background']).toBe(1)
    })
    expect(currentAiLane()).toBe('foreground')
  })

  it('runs parallel work started from a job in the background lane too', async () => {
    const lanes: string[] = []
    await settle(
      runAsBackground(() =>
        Promise.all(
          [3, 2, 1].map(async (i) => {
            await sleep(i * 5)
            lanes.push(currentAiLane())
          })
        )
      )
    )
    expect(lanes).toEqual(['background', 'background', 'background'])
  })
})

/** Injected OpenAI SDK client (the factory is the test seam of the adapters). */
const injectedClient = vi.hoisted(() => ({ factory: null as ((opts: unknown) => unknown) | null }))
const injected = { calls: 0, inFlightPeak: 0, holdStream: null as (() => Promise<void>) | null }

vi.mock('@main/ai/providers/openai-factory', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@main/ai/providers/openai-factory')>()
  return {
    ...actual,
    createOpenAiClient: (opts: Parameters<typeof actual.createOpenAiClient>[0]) =>
      injectedClient.factory ? injectedClient.factory(opts) : actual.createOpenAiClient(opts)
  }
})

function useFakeOpenAiClient(): void {
  let inFlight = 0
  const enter = (): void => {
    injected.calls += 1
    inFlight += 1
    injected.inFlightPeak = Math.max(injected.inFlightPeak, inFlight)
  }
  const exit = (): void => {
    inFlight -= 1
  }
  injectedClient.factory = () => ({
    chat: {
      completions: {
        create: async (body: { stream?: boolean }) => {
          enter()
          try {
            if (body.stream) {
              await injected.holdStream?.()
              return {
                async *[Symbol.asyncIterator]() {
                  yield { choices: [{ delta: { content: 'ok' } }] }
                }
              }
            }
            await sleep(20)
            return { choices: [{ message: { content: '{}' } }], usage: {} }
          } finally {
            exit()
          }
        }
      }
    }
  })
}

/** System One answer for whatever questions the request asks. */
function systemOneResponse(init: RequestInit | undefined): Response {
  const body = JSON.parse(String(init?.body)) as { model: string; questions: Questions }
  return new Response(
    JSON.stringify({
      model: body.model,
      answers: Object.fromEntries(
        Object.entries(body.questions).map(([name, question]) => [
          name,
          question.type === 'noul'
            ? { type: 'noul', noul: 0.1 }
            : { type: 'score', score: 0, legend: {}, probabilities: { '0': 1 }, confidence: 0.5 }
        ])
      ),
      usage: { input_tokens: 10, output_tokens: 1 }
    }),
    { status: 200 }
  )
}

describe('production seams', () => {
  let db: Database.Database

  beforeEach(() => {
    resetLocalResourceGates()
    metrics.reset()
    runTriageMock.mockReset()
    injected.calls = 0
    injected.inFlightPeak = 0
    injected.holdStream = null
    injectedClient.factory = null
    db = createTestDb()
  })
  afterEach(() => {
    setEmbedBackend(null)
    injectedClient.factory = null
    closeTestDb(db)
  })

  it('gates the client of a local profile: bounded, foreground first', async () => {
    useFakeOpenAiClient()
    const local = createProfile(
      { name: 'Local', baseUrl: 'http://127.0.0.1:11434/v1', apiStyle: 'chat', isLocal: true },
      db
    )
    const client = getClient(local)
    void client.complete({ model: 'm', messages: [] })
    void client.complete({ model: 'm', messages: [] })
    const third = client.complete({ model: 'm', messages: [] })
    await tick(10)
    expect(injected.calls).toBe(2)
    await settle(third)
    expect(injected.calls).toBe(3)
    expect(injected.inFlightPeak).toBe(2)
    expect(metrics.snapshot().gauges['ai.provider.inFlightPeak.llm']).toBe(2)
  })

  it('keeps background requests of a local profile behind a running foreground stream', async () => {
    useFakeOpenAiClient()
    const local = createProfile(
      { name: 'Local', baseUrl: 'http://127.0.0.1:11434/v1', apiStyle: 'chat', isLocal: true },
      db
    )
    const client = getClient(local)
    let finishStream!: () => void
    injected.holdStream = () => new Promise<void>((resolve) => (finishStream = resolve))
    const stream = client.stream({ model: 'm', messages: [] }, () => {})
    await tick(5)
    let backgroundDone = false
    const background = runAsBackground(() => client.complete({ model: 'm', messages: [] })).then(
      () => (backgroundDone = true)
    )
    await tick(30)
    // The stream holds the resource; the background request waits
    expect(backgroundDone).toBe(false)
    expect(injected.calls).toBe(1)

    finishStream()
    await settle(stream)
    await settle(background)
    expect(backgroundDone).toBe(true)
  })

  it('does not gate cloud profiles at all', async () => {
    useFakeOpenAiClient()
    const cloud = createProfile(
      { name: 'Cloud', baseUrl: 'https://cloud.example/v1', apiStyle: 'chat', isLocal: false },
      db
    )
    const client = getClient(cloud)
    const requests = Array.from({ length: 5 }, () => client.complete({ model: 'm', messages: [] }))
    await tick(10)
    expect(injected.inFlightPeak).toBe(5)
    await settle(Promise.all(requests))
    expect(metrics.snapshot().counters['ai.provider.request.chat.foreground']).toBeUndefined()
  })

  it('bounds the nested System One requests of a decision (per-question fan-out)', async () => {
    let inFlight = 0
    let peak = 0
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await sleep(15)
      inFlight -= 1
      return systemOneResponse(init)
    })
    const questions: Questions = {
      category: { type: 'noul', instructions: 'c' },
      needs_reply: { type: 'noul', instructions: 'n' },
      has_request: { type: 'noul', instructions: 'h' },
      phishing: { type: 'noul', instructions: 'p' },
      proposes_meeting: { type: 'noul', instructions: 'm' }
    }
    await settle(
      runAsBackground(() =>
        Promise.all(
          Object.keys(questions).map((name) =>
            decide({
              baseUrl: 'http://127.0.0.1:11434/v1',
              model: 'clef-flash',
              state: 'Subject: test',
              questions: { [name]: questions[name] },
              fetchImpl: fetchImpl as typeof fetch
            })
          )
        )
      )
    )
    expect(fetchImpl).toHaveBeenCalledTimes(5)
    // Five nested requests at once on one local server: one at a time, so the
    // second slot stays free for a request the user is waiting for
    expect(peak).toBe(1)
    expect(metrics.snapshot().counters['ai.provider.request.systemone.background']).toBe(5)
  })

  it('keeps the last slot free for a foreground request beside the nested fan-out', async () => {
    let inFlight = 0
    let peak = 0
    const started: string[] = []
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      const body = JSON.parse(String(init?.body)) as { state?: string }
      started.push(String(body.state))
      await sleep(20)
      inFlight -= 1
      return systemOneResponse(init)
    })
    const question: Questions = { needs_reply: { type: 'noul', instructions: 'n' } }
    const decideOne = (state: string): Promise<unknown> =>
      decide({
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'clef-flash',
        state,
        questions: question,
        fetchImpl: fetchImpl as typeof fetch
      })
    const background = runAsBackground(() =>
      Promise.all([1, 2, 3].map((i) => decideOne(`background ${i}`)))
    )
    await tick(5)
    expect(started).toEqual(['background 1'])
    // A user request arrives while the background fan-out is queued: it does
    // not wait for the fan-out (which would be three requests long) but for
    // the one request already running — the free slot is its
    const foreground = decideOne('foreground')
    await tick(25)
    expect(started.slice(0, 2)).toEqual(['background 1', 'foreground'])
    await settle(Promise.all([background, foreground]))
    expect(fetchImpl).toHaveBeenCalledTimes(4)
    expect(peak).toBe(2)
  })

  it('starts the request timeout only once a waiting System One request may run', async () => {
    // Like real fetch, the fake fails when its signal has already timed out
    const fast = vi.fn(async (_url: string, init?: RequestInit) => {
      init?.signal?.throwIfAborted()
      return systemOneResponse(init)
    })
    const question: Questions = { needs_reply: { type: 'noul', instructions: 'n' } }
    // Both slots of the local server are held for longer than the request timeout
    const holders = [1, 2].map(() =>
      decide({
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'clef-flash',
        state: 'Subject: holder',
        questions: question,
        timeoutMs: 5_000,
        fetchImpl: (async (_url: string, init?: RequestInit) => {
          await sleep(120)
          return systemOneResponse(init)
        }) as typeof fetch
      })
    )
    await tick(10)
    const waiting = decide({
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'clef-flash',
      state: 'Subject: waiting',
      questions: question,
      timeoutMs: 40,
      fetchImpl: fast as typeof fetch
    })
    await settle(Promise.all(holders))
    // Had the timeout started when the request queued, it would have expired
    await expect(settle(waiting)).resolves.toMatchObject({ model: 'clef-flash' })
    expect(fast).toHaveBeenCalledTimes(1)
    // The wait was measured: two requests started at once, the third after a slot freed
    const waits = metrics
      .snapshot()
      .timings.find((timing) => timing.name === 'ai.provider.wait.systemone.foreground')
    expect(waits?.count).toBe(3)
    expect(waits?.maxMs).toBeGreaterThan(60)
  })

  it('gives query embeddings priority over indexing batches without waiting for a running batch', async () => {
    const events: string[] = []
    setEmbedBackend({
      embed: async (texts, prefix) => {
        events.push(`start:${prefix}`)
        await sleep(60)
        events.push(`end:${prefix}`)
        return texts.map(() => new Float32Array(768))
      }
    })
    const batch = embed(['mail body'], 'passage', true)
    await tick(10)
    const query = embedQuery('suche')
    await tick(10)
    // The query shares the worker with the running batch instead of queueing behind it
    expect(events).toEqual(['start:passage', 'start:query'])
    await settle(batch)
    await settle(query)
    expect(events).toEqual(['start:passage', 'start:query', 'end:passage', 'end:query'])
  })

  it('runs one indexing batch at a time and starts none while a query is running', async () => {
    const events: string[] = []
    setEmbedBackend({
      embed: async (texts, prefix) => {
        events.push(`start:${prefix}`)
        await sleep(40)
        events.push(`end:${prefix}`)
        return texts.map(() => new Float32Array(768))
      }
    })
    const first = embed(['a'], 'passage', true)
    const second = embed(['b'], 'passage', true)
    await tick(10)
    expect(events).toEqual(['start:passage'])
    await settle(Promise.all([first, second]))
    expect(events).toEqual(['start:passage', 'end:passage', 'start:passage', 'end:passage'])

    events.length = 0
    const query = embedQuery('suche')
    const pending = embed(['c'], 'passage', true)
    await tick(15)
    // A running query holds the next batch back…
    expect(events).toEqual(['start:query'])
    await settle(Promise.all([query, pending]))
    // …and the batch runs afterwards instead of being starved
    expect(events).toEqual(['start:query', 'end:query', 'start:passage', 'end:passage'])
  })

  function seedJobs(prefix: string): void {
    const account = seedAccount(db)
    const inbox = seedFolder(db, account, '\\Inbox')
    for (const uid of [1, 2, 3]) {
      const { messageId } = upsertEnvelope(
        db,
        account,
        inbox,
        makeEnvelope({ uid, messageId: `<${prefix}${uid}@t>` })
      )!
      db.prepare(
        `INSERT INTO ai_jobs (message_id, kind, status) VALUES (?, 'triage', 'pending')`
      ).run(messageId)
    }
  }

  it('keeps two parallel triage jobs for a local model as for a cloud API', async () => {
    // Deliberately not reduced to one job for local models: the request gate
    // bounds the nested requests, and a single job measured no faster against
    // a serial mock but 25 % slower against a parallel one (classic triage).
    runTriageMock.mockImplementation(() => new Promise<void>(() => {}))
    for (const profile of [
      { name: 'Local', baseUrl: 'http://127.0.0.1:11434/v1', apiStyle: 'chat', isLocal: true },
      { name: 'Cloud', baseUrl: 'https://cloud.example/v1', apiStyle: 'chat', isLocal: false }
    ] as const) {
      runTriageMock.mockClear()
      db.prepare('DELETE FROM ai_jobs').run()
      const created = createProfile(profile, db)
      setTaskAssignment('triage', created.id, 'm')
      seedJobs(created.id)
      const queue = new AiQueue()
      queue.init(db, vi.fn())
      try {
        queue.kick()
        await tick(30)
        expect(runTriageMock, profile.name).toHaveBeenCalledTimes(2)
      } finally {
        queue.stop()
      }
    }
    expect(metrics.snapshot().gauges['ai.queue.concurrency']).toBe(2)
  })

  it('switches the local scheduling off with NOCTUA_LOCAL_AI_SCHEDULING=off', async () => {
    vi.stubEnv('NOCTUA_LOCAL_AI_SCHEDULING', 'off')
    let inFlight = 0
    let peak = 0
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await sleep(15)
      inFlight -= 1
      return systemOneResponse(init)
    })
    const question: Questions = { needs_reply: { type: 'noul', instructions: 'n' } }
    await settle(
      Promise.all(
        [1, 2, 3, 4, 5].map(() =>
          decide({
            baseUrl: 'http://127.0.0.1:11434/v1',
            model: 'clef-flash',
            state: 'Subject: test',
            questions: question,
            fetchImpl: fetchImpl as typeof fetch
          })
        )
      )
    )
    // Ungated again: all five requests ran at once, nothing was measured
    expect(peak).toBe(5)
    expect(metrics.snapshot().counters['ai.provider.request.systemone.foreground']).toBeUndefined()
  })
})

describe('Apple Foundation Models helper', () => {
  beforeEach(() => {
    resetLocalResourceGates()
    metrics.reset()
    fm.written.length = 0
  })

  it('serialises the helper process and keeps background triage behind the foreground', async () => {
    const first = appleGate('gate', 'mail 1')
    await tick(5)
    expect(fm.written.map((request) => request.mode)).toEqual(['gate'])

    let backgroundDone = false
    const background = runAsBackground(() => appleGate('gate', 'mail 2')).then(
      () => (backgroundDone = true)
    )
    const secondForeground = appleGate('gate', 'mail 3')
    await tick(10)
    // One request at a time; nothing else reached the helper yet
    expect(fm.written).toHaveLength(1)

    fm.onStdout?.(
      JSON.stringify({ id: fm.written[0].id, ok: true, result: { is_personal_request: false } }) +
        '\n'
    )
    await expect(first).resolves.toBe(false)
    await tick(5)
    // The foreground request went next; the background request is still waiting
    expect(backgroundDone).toBe(false)
    expect(fm.written.map((request) => request.mode)).toEqual(['gate', 'gate'])

    fm.onStdout?.(
      JSON.stringify({ id: fm.written[1].id, ok: true, result: { is_personal_request: false } }) +
        '\n'
    )
    await settle(secondForeground)
    await tick(5)
    // Now the background request gets its turn
    expect(fm.written).toHaveLength(3)
    fm.onStdout?.(
      JSON.stringify({ id: fm.written[2].id, ok: true, result: { is_personal_request: false } }) +
        '\n'
    )
    await settle(background)
    expect(metrics.snapshot().counters['ai.provider.request.apple-fm.background']).toBe(1)
    expect(metrics.snapshot().counters['ai.provider.request.apple-fm.foreground']).toBe(2)
  })
})
