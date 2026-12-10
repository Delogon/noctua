import { AsyncLocalStorage } from 'node:async_hooks'
import { suggestIsLocal } from '@shared/local-host'
import { metrics } from '../diagnostics/metrics'

// Timing uses the global performance (the same object as node:perf_hooks'),
// not an imported binding, so tests can drive the gate with fake timers.

/**
 * Scheduling of requests to LOCAL AI resources (Ollama / OpenAI-compatible
 * local servers, Apple Foundation Models, the ONNX embedding model).
 *
 * Local models are a shared, mostly serial resource: a request that arrives
 * while the model is busy waits behind everything already queued. Background
 * work (triage jobs, rule checks, follow-up scans, embedding batches) must
 * therefore never be able to pile up in front of a request the user is
 * waiting for — neither as whole jobs nor as their nested requests (one
 * System One call per triage question).
 *
 * A gate per resource keeps two lanes:
 *  - foreground (default): user-initiated requests — chat, drafts, search,
 *    settings tests. Served before any queued background request.
 *  - background: set explicitly by runAsBackground() around job execution.
 *    Bounded, never in the last free slot, and not started while a
 *    foreground request is waiting or running.
 *
 * Guarantees:
 *  - In-flight requests are never cancelled or reordered (a running request
 *    keeps its slot until it settles), so retry/backoff/breaker semantics of
 *    the callers stay untouched: the gate only decides WHEN a request starts.
 *  - Anti-starvation: a background request that waited `backgroundMaxWaitMs`
 *    is served before newer foreground requests (at most one at a time), so
 *    continuous interactive use still lets the queue catch up.
 *  - A request aborted while queued never starts and frees its place.
 *  - Cloud providers are not gated (no gate is created for them).
 *
 * Metrics (names are code identifiers, no data): per request kind and lane
 * ai.provider.request/wait/service, plus in-flight and queue gauges per gate.
 */

export type AiLane = 'foreground' | 'background'

const laneStorage = new AsyncLocalStorage<AiLane>()

/** Runs `fn` as background work: every provider request inside joins the background lane. */
export async function runAsBackground<T>(fn: () => Promise<T>): Promise<T> {
  return laneStorage.run('background', fn)
}

/** Lane of the current async context; foreground unless explicitly marked. */
export function currentAiLane(): AiLane {
  return laneStorage.getStore() ?? 'foreground'
}

export interface GatePolicy {
  /** Requests of this resource served at the same time (Infinity: not limited here). */
  maxInFlight: number
  /** Of which at most this many ordinary background requests. */
  maxBackgroundInFlight: number
  /** A background request that waited this long is served before newer foreground
   *  requests (anti-starvation). One such promoted request at a time. */
  backgroundMaxWaitMs: number
}

export type ProviderKind = 'systemone' | 'chat' | 'responses' | 'transcribe' | 'apple-fm' | 'embed'

/** Fixed code label for the gauges of a gate — never a URL, host or user data. */
export type GateLabel = 'llm' | 'apple-fm' | 'embed'

type Slot = AiLane | 'promoted'

interface Waiter {
  lane: AiLane
  enqueuedAt: number
  /** Set when the request starts */
  slot?: Slot
  resolve: () => void
  reject: (error: Error) => void
  signal?: AbortSignal
  onAbort?: () => void
}

function stopListening(waiter: Waiter): void {
  if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort)
}

function samePolicy(a: GatePolicy, b: GatePolicy): boolean {
  return (
    a.maxInFlight === b.maxInFlight &&
    a.maxBackgroundInFlight === b.maxBackgroundInFlight &&
    a.backgroundMaxWaitMs === b.backgroundMaxWaitMs
  )
}

function abortError(): Error {
  const error = new Error('The operation was aborted')
  error.name = 'AbortError'
  return error
}

/** Until this time background requests hold back because the foreground is active. */
let foregroundBusyUntil = 0

/**
 * Tells the scheduler that the user is interacting right now (an interactive
 * IPC, a search, …). Background requests on every local resource wait for up
 * to `holdMs` before they start — unless they are promoted by the
 * anti-starvation rule. Callers that already pass through a gate (foreground
 * provider requests, query embeddings) need no extra call.
 */
export function noteForegroundActivity(holdMs = 250): void {
  const until = performance.now() + Math.max(0, holdMs)
  if (until <= foregroundBusyUntil) return
  foregroundBusyUntil = until
  for (const gate of gates.values()) gate.pump()
}

export class LocalResourceGate {
  private readonly waiters: Waiter[] = []
  private readonly inFlightCount: Record<Slot, number> = {
    foreground: 0,
    background: 0,
    promoted: 0
  }
  private peak = 0
  private promotedSinceForeground = false
  private wakeUpTimer: NodeJS.Timeout | null = null

  constructor(
    public policy: GatePolicy,
    /** Fixed code label for the gauges of this gate. */
    readonly label: GateLabel
  ) {}

  updatePolicy(policy: GatePolicy): void {
    this.policy = policy
    this.pump()
  }

  get inFlight(): number {
    return (
      this.inFlightCount.foreground + this.inFlightCount.background + this.inFlightCount.promoted
    )
  }

  get queued(): number {
    return this.waiters.length
  }

  get queuedForeground(): number {
    return this.waiters.filter((w) => w.lane === 'foreground').length
  }

  /** Highest number of requests served at the same time since creation. */
  get inFlightPeak(): number {
    return this.peak
  }

  /**
   * Resolves once the request may start; the resolved function ends the slot.
   * A signal that aborts while the request is still queued rejects immediately.
   */
  acquire(lane: AiLane, kind: ProviderKind, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(abortError())
    const enqueuedAt = performance.now()
    return new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = {
        lane,
        enqueuedAt,
        signal,
        resolve: () => {
          const slot = waiter.slot!
          stopListening(waiter)
          metrics.record(`ai.provider.wait.${kind}.${slot}`, performance.now() - enqueuedAt)
          metrics.count(`ai.provider.request.${kind}.${slot}`)
          const startedAt = performance.now()
          resolve(() => {
            metrics.record(`ai.provider.service.${kind}.${slot}`, performance.now() - startedAt)
            this.inFlightCount[slot] -= 1
            this.publish()
            this.pump()
          })
        },
        reject: (error) => {
          stopListening(waiter)
          reject(error)
        }
      }
      if (signal) {
        waiter.onAbort = (): void => {
          const index = this.waiters.indexOf(waiter)
          if (index < 0) return // already started: the request itself handles the abort
          this.waiters.splice(index, 1)
          metrics.count('ai.provider.abortedWhileQueued')
          this.publish()
          waiter.reject(abortError())
          this.pump()
        }
        signal.addEventListener('abort', waiter.onAbort, { once: true })
      }
      this.waiters.push(waiter)
      this.publish()
      this.pump()
    })
  }

  /** Serves every request that may start now (also called when something settles). */
  pump(): void {
    for (let served = true; served;) {
      served = false
      const now = performance.now()
      // Once aged, background work takes precedence even over foreground
      // requests already in the queue. Alternate with waiting foreground work
      // so an old backlog cannot monopolise a serial resource either.
      const foregroundWaiting = this.waiters.some((waiter) => waiter.lane === 'foreground')
      const promotedIndex = this.waiters.findIndex(
        (waiter) =>
          waiter.lane === 'background' &&
          now - waiter.enqueuedAt >= this.policy.backgroundMaxWaitMs &&
          this.slotFor(waiter, now) === 'promoted'
      )
      const indices = this.waiters.map((_, index) => index)
      if (promotedIndex >= 0 && (!this.promotedSinceForeground || !foregroundWaiting)) {
        indices.splice(promotedIndex, 1)
        indices.unshift(promotedIndex)
      }
      for (const i of indices) {
        const waiter = this.waiters[i]
        const slot = this.slotFor(waiter, now)
        if (!slot) continue
        if (slot === 'promoted' && this.promotedSinceForeground && foregroundWaiting) continue
        this.waiters.splice(i, 1)
        waiter.slot = slot
        this.inFlightCount[slot] += 1
        if (slot === 'promoted') this.promotedSinceForeground = true
        else if (slot === 'foreground') this.promotedSinceForeground = false
        if (slot === 'promoted') metrics.count('ai.provider.promoted')
        if (this.inFlight > this.peak) {
          this.peak = this.inFlight
          metrics.gauge(`ai.provider.inFlightPeak.${this.label}`, this.peak)
        }
        this.publish()
        waiter.resolve()
        served = true
        break
      }
    }
    this.scheduleWakeUp()
  }

  /**
   * A waiting background request can become admissible without any other
   * event: when it is old enough to be promoted (anti-starvation), or when a
   * foreground activity hold ends. Wake up for that moment, so neither
   * depends on new traffic arriving — a long foreground stream with no other
   * request in flight must not starve the background queue.
   */
  private scheduleWakeUp(): void {
    if (this.wakeUpTimer) {
      clearTimeout(this.wakeUpTimer)
      this.wakeUpTimer = null
    }
    const now = performance.now()
    let at = Infinity
    for (const waiter of this.waiters) {
      if (waiter.lane !== 'background') continue
      const promotionAt = waiter.enqueuedAt + this.policy.backgroundMaxWaitMs
      if (promotionAt > now && promotionAt < at) at = promotionAt
    }
    if (foregroundBusyUntil > now && foregroundBusyUntil < at) at = foregroundBusyUntil
    if (!Number.isFinite(at)) return
    this.wakeUpTimer = setTimeout(() => {
      this.wakeUpTimer = null
      this.pump()
    }, at - now)
    this.wakeUpTimer.unref?.()
  }

  /** Which slot `waiter` may take now, or null if it has to keep waiting. */
  private slotFor(waiter: Waiter, now: number): Slot | null {
    const total = this.inFlight
    if (waiter.lane === 'foreground') {
      return total < this.policy.maxInFlight ? 'foreground' : null
    }
    if (now - waiter.enqueuedAt >= this.policy.backgroundMaxWaitMs) {
      // Promoted: one at a time, so a slot stays free for the foreground.
      return total < this.policy.maxInFlight && this.inFlightCount.promoted === 0
        ? 'promoted'
        : null
    }
    // Background yields to everything foreground: queued, running, or just active.
    if (
      this.inFlightCount.foreground > 0 ||
      now < foregroundBusyUntil ||
      this.waiters.some((other) => other.lane === 'foreground')
    ) {
      return null
    }
    return total < this.policy.maxInFlight &&
      this.inFlightCount.background < this.policy.maxBackgroundInFlight
      ? 'background'
      : null
  }

  private publish(): void {
    metrics.gauge(`ai.provider.inFlight.${this.label}`, this.inFlight)
    metrics.gauge(`ai.provider.queued.${this.label}`, this.queued)
    metrics.gauge(`ai.provider.queuedForeground.${this.label}`, this.queuedForeground)
  }
}

const gates = new Map<string, LocalResourceGate>()

/** The gate of a local resource, created on first use. */
export function localResourceGate(
  resource: string,
  policy: GatePolicy,
  label: GateLabel
): LocalResourceGate {
  let gate = gates.get(resource)
  if (!gate) {
    gate = new LocalResourceGate(policy, label)
    gates.set(resource, gate)
  } else if (!samePolicy(gate.policy, policy)) {
    // Keep active and queued requests on the same resource when a runtime
    // policy changes; replacing the gate would lose their slot accounting.
    gate.updatePolicy(policy)
  }
  return gate
}

/** Test seam: forgets all gates (requests in flight keep their own slot accounting). */
export function resetLocalResourceGates(): void {
  gates.clear()
  foregroundBusyUntil = 0
}

/**
 * Resource key of a local model server: its origin (scheme, host, port) — no
 * path, key or user data, and it never leaves memory. null for endpoints that
 * are neither flagged local nor on a loopback/private host (cloud APIs): they
 * are not gated, their behaviour stays exactly as before.
 */
export function localModelResource(baseUrl: string, isLocal: boolean): string | null {
  if (!isLocal && !suggestIsLocal(baseUrl)) return null
  try {
    const { origin } = new URL(baseUrl)
    return origin && origin !== 'null' ? `llm:${origin}` : null
  } catch {
    return null
  }
}

/**
 * Emergency switch: NOCTUA_LOCAL_AI_SCHEDULING=off removes the local AI
 * scheduling (requests start immediately, the AI queue keeps two parallel
 * jobs) without a restart — for diagnosing a suspected scheduling problem.
 * Default: on.
 */
export function localSchedulingEnabled(): boolean {
  const raw = process.env.NOCTUA_LOCAL_AI_SCHEDULING?.trim().toLowerCase()
  return raw !== 'off' && raw !== '0' && raw !== 'false'
}

/** Runs `run` on a local resource, in the lane of the current context unless given explicitly. */
export async function withLocalResource<T>(options: {
  resource: string
  policy: GatePolicy
  label: GateLabel
  kind: ProviderKind
  signal?: AbortSignal
  lane?: AiLane
  run: () => Promise<T>
}): Promise<T> {
  if (!localSchedulingEnabled()) return options.run()
  const gate = localResourceGate(options.resource, options.policy, options.label)
  const release = await gate.acquire(options.lane ?? currentAiLane(), options.kind, options.signal)
  try {
    return await options.run()
  } finally {
    release()
  }
}

/**
 * Text models on a local server: two slots, and background work never in
 * front of the user.
 *  - Two slots, so one long request (a generation the user is waiting for)
 *    never blocks a second one, and anti-starvation can let a background
 *    request in beside it.
 *  - Background work uses only ONE of the two slots. A request the user is
 *    waiting for therefore never waits for a slot: it starts at once and
 *    shares the server with at most one background request. With two
 *    background requests in flight it waited twice as long behind the queue
 *    of a serial server (measured on a 20 ms mock: Δp50 28.5 ms vs 15.4 ms)
 *    and waited for a slot even on a server that serves in parallel. The
 *    price is that background work runs at the model's single-stream rate
 *    instead of up to twice that on a parallel server — which is the floor
 *    the performance targets ask for.
 *  - A background request that waited five seconds under continuous
 *    foreground use is let in (anti-starvation).
 */
export const LOCAL_LLM_POLICY: GatePolicy = {
  maxInFlight: 2,
  maxBackgroundInFlight: 1,
  backgroundMaxWaitMs: 5_000
}

/**
 * The text-model policy as applied. NOCTUA_LOCAL_AI_MAX_BACKGROUND (integer
 * from 1 to the slot count) overrides how many requests background work may
 * keep in flight at a local server: 2 lets a server that really serves
 * requests in parallel catch up faster, at the foreground cost described
 * above. Invalid values are ignored.
 */
export function localLlmPolicy(): GatePolicy {
  const raw = Number(process.env.NOCTUA_LOCAL_AI_MAX_BACKGROUND)
  const maxBackgroundInFlight =
    Number.isInteger(raw) && raw >= 1 && raw <= LOCAL_LLM_POLICY.maxInFlight
      ? raw
      : LOCAL_LLM_POLICY.maxBackgroundInFlight
  return maxBackgroundInFlight === LOCAL_LLM_POLICY.maxBackgroundInFlight
    ? LOCAL_LLM_POLICY
    : { ...LOCAL_LLM_POLICY, maxBackgroundInFlight }
}

/** Apple Foundation Models: one serial helper process. */
export const APPLE_FM_POLICY: GatePolicy = {
  maxInFlight: 1,
  maxBackgroundInFlight: 1,
  backgroundMaxWaitMs: 5_000
}

/**
 * Embeddings: query embeddings (search, chat) never wait for a running batch —
 * they share the worker with it, as before. What the gate adds: only one
 * passage batch at a time, no new batch while a query is waiting or running
 * or the user is active, and a guaranteed start within backgroundMaxWaitMs.
 */
export const EMBED_POLICY: GatePolicy = {
  maxInFlight: Number.POSITIVE_INFINITY,
  maxBackgroundInFlight: 1,
  backgroundMaxWaitMs: 2_000
}
