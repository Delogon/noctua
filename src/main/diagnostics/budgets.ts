import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import {
  BUDGET_FILE_FORMAT,
  BUDGET_FILE_NAME,
  BUDGET_LAUNCH_METRIC,
  BUDGET_POOLS,
  MAX_BUDGET_DETAIL_LAUNCHES,
  MAX_BUDGET_LAUNCH_HISTORY,
  MAX_BUDGET_POOL_SAMPLES,
  PERFORMANCE_BUDGETS,
  budgetPoolFor,
  budgetSplitsByActivity,
  type BudgetActivityCounts,
  type BudgetActivityMode,
  type BudgetBreakdownEntry,
  type BudgetLaunchClass,
  type BudgetLaunchInfo,
  type BudgetLaunchReason,
  type BudgetPoolName,
  type BudgetReport,
  type BudgetResult
} from '@shared/diagnostics-metrics'

/**
 * Always-on performance budgets (on-device only).
 *
 * The ring-buffer sampler (>`diagnostics.enabled`) is opt-in and records a full
 * time series. A user who never enabled it would have no evidence at the moment
 * the app feels slow — so this store keeps a small, fixed set of aggregates for
 * exactly the budgets the Leistungsdiagnose shows. It reuses the *existing*
 * metric names and measurement points (main phases, renderer paint latencies);
 * it is not a second timing namespace: the same name is recorded into both the
 * detailed diagnostics and this bounded budget store.
 *
 * Cost per sample is one Set lookup plus one array push; every pool is capped,
 * so the memory and the persisted file stay bounded (last launches only).
 *
 * Launch attribution: every sample belongs to a launch record. Launches are
 * classified structurally, never from a duration:
 *  - `cold` (`process-start`): first window of a fresh app process.
 *  - `warm` (`window-reopen`): additional window in a running process.
 */

/** Ignore nonsense timings (also guards the persisted file against garbage). */
const MAX_SAMPLE_MS = 10 * 60_000
const MAX_BREAKDOWN_ENTRIES = 10
const LOOP_SAMPLE_INTERVAL_MS = 2_000

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** Latest value which is a usable duration, or null. */
function usable(ms: unknown): number | null {
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 && ms <= MAX_SAMPLE_MS
    ? round2(ms)
    : null
}

/**
 * Exact nearest-rank percentile of the given samples (sorted copy, no mutation).
 * Returns null for an empty pool; the value is rounded to 0.01 ms.
 */
export function percentileOf(samples: readonly number[], q: number): number | null {
  if (samples.length === 0) return null
  const sorted = [...samples].sort((a, b) => a - b)
  const rank = Math.ceil(Math.min(1, Math.max(0, q)) * sorted.length)
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1))
  return round2(sorted[index])
}

export interface BudgetEvidence {
  /** Launch-to-actionable-inbox durations, one per cold launch. */
  coldLaunchMs: number[]
  /** Launch-to-actionable-inbox durations, one per warm launch. */
  warmLaunchMs: number[]
  /** Cached interactions without AI/sync work in flight. */
  cachedIdleMs: number[]
  /** Cached interactions while AI/sync work was in flight. */
  cachedActiveMs: number[]
  /** Cached interactions whose activity state was not available (never a baseline). */
  cachedUnknownMs: number[]
  /** p99 of each 2 s event-loop window while background work was active. */
  loopWindowMs: number[]
}

function statusFor(
  budget: (typeof PERFORMANCE_BUDGETS)[number],
  measuredMs: number | null,
  samples: number,
  baselineSamples: number
): 'pass' | 'fail' | 'insufficient' {
  if (measuredMs === null) return 'insufficient'
  if (samples < budget.minSamples) return 'insufficient'
  if (baselineSamples < budget.minBaselineSamples) return 'insufficient'
  return measuredMs <= budget.thresholdMs ? 'pass' : 'fail'
}

/**
 * Evaluates every budget against the collected evidence. Pure: same evidence in,
 * same rows out — the boundary rules (`<= threshold` passes, below the minimum
 * sample count is `insufficient`, never pass/fail) are unit-tested directly.
 */
export function evaluateBudgets(evidence: BudgetEvidence): BudgetResult[] {
  // Unknown-mode samples still count as cached interactions for the absolute
  // budget, but never as the idle baseline of the delta budget.
  const cachedAll = [
    ...evidence.cachedIdleMs,
    ...evidence.cachedActiveMs,
    ...evidence.cachedUnknownMs
  ]
  const idleP95 = percentileOf(evidence.cachedIdleMs, 0.95)
  const activeP95 = percentileOf(evidence.cachedActiveMs, 0.95)
  const deltaMs = idleP95 === null || activeP95 === null ? null : round2(activeP95 - idleP95)

  return PERFORMANCE_BUDGETS.map((budget): BudgetResult => {
    const base = {
      id: budget.id,
      kind: budget.kind,
      metric: budget.metric,
      thresholdMs: budget.thresholdMs
    }
    switch (budget.id) {
      case 'coldLaunch': {
        const measured = percentileOf(evidence.coldLaunchMs, 0.95)
        const samples = evidence.coldLaunchMs.length
        return {
          ...base,
          measuredMs: measured,
          baselineMs: null,
          samples,
          baselineSamples: 0,
          status: statusFor(budget, measured, samples, 0)
        }
      }
      case 'warmLaunch': {
        const measured = percentileOf(evidence.warmLaunchMs, 0.95)
        const samples = evidence.warmLaunchMs.length
        return {
          ...base,
          measuredMs: measured,
          baselineMs: null,
          samples,
          baselineSamples: 0,
          status: statusFor(budget, measured, samples, 0)
        }
      }
      case 'cachedInteraction': {
        const measured = percentileOf(cachedAll, 0.95)
        return {
          ...base,
          measuredMs: measured,
          baselineMs: null,
          samples: cachedAll.length,
          baselineSamples: 0,
          status: statusFor(budget, measured, cachedAll.length, 0)
        }
      }
      case 'contentionDelta': {
        const baselineSamples = evidence.cachedIdleMs.length
        return {
          ...base,
          measuredMs: deltaMs,
          baselineMs: idleP95,
          samples: evidence.cachedActiveMs.length,
          baselineSamples,
          status: statusFor(budget, deltaMs, evidence.cachedActiveMs.length, baselineSamples)
        }
      }
      case 'loopDelay': {
        const measured = percentileOf(evidence.loopWindowMs, 0.99)
        const samples = evidence.loopWindowMs.length
        return {
          ...base,
          measuredMs: measured,
          baselineMs: null,
          samples,
          baselineSamples: 0,
          status: statusFor(budget, measured, samples, 0)
        }
      }
    }
  })
}

/** Event-loop histogram surface (injectable, so the sampler is testable). */
export interface LoopDelayMonitor {
  enable: () => void
  disable: () => void
  reset: () => void
  /** p99 of the current window in ms. */
  p99Ms: () => number
}

function createLoopDelayMonitor(): LoopDelayMonitor {
  // 1 ms resolution: the loop budget is p99 <= 25 ms, so a coarse histogram
  // (e.g. the 20 ms default) could report tens of ms of error. The histogram is
  // read and reset every window, so the extra buckets cost a few kB at most.
  const histogram = monitorEventLoopDelay({ resolution: 1 })
  return {
    enable: () => histogram.enable(),
    disable: () => histogram.disable(),
    reset: () => histogram.reset(),
    p99Ms: () => round2(histogram.percentile(99) / 1e6)
  }
}

export interface BudgetTrackerInit {
  /** Folder for the bounded history; `null` keeps everything in memory (tests). */
  dir: string | null
  warn?: (message: string, detail?: unknown) => void
  now?: () => number
  /** `null` disables event-loop sampling entirely. */
  loopMonitor?: LoopDelayMonitor | null
}

interface MutablePool {
  idle: number[]
  active: number[]
  unknown: number[]
}

interface DetailLaunch extends BudgetLaunchInfo {
  pools: Map<BudgetPoolName, MutablePool>
}

interface PersistedPool {
  idle?: number[]
  active?: number[]
  unknown?: number[]
}

interface PersistedDetail {
  id?: unknown
  startedAt?: unknown
  classification?: unknown
  reason?: unknown
  firstProfileLaunch?: unknown
  inboxReadyMs?: unknown
  pools?: Record<string, PersistedPool>
}

interface PersistedFile {
  format?: unknown
  savedAt?: unknown
  nextLaunchId?: unknown
  launches?: Array<Partial<BudgetLaunchInfo>>
  details?: PersistedDetail[]
}

function numbersOf(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  const out: number[] = []
  for (const raw of value) {
    const ms = usable(raw)
    if (ms !== null) out.push(ms)
  }
  // Keep the newest samples of an over-long pool (defensive read of a stale file).
  return out.length > MAX_BUDGET_POOL_SAMPLES ? out.slice(-MAX_BUDGET_POOL_SAMPLES) : out
}

function emptyPool(): MutablePool {
  return { idle: [], active: [], unknown: [] }
}

export class BudgetTracker {
  private dir: string | null = null
  private warn: (message: string, detail?: unknown) => void = () => {}
  private now: () => number = () => Date.now()
  private loopMonitor: LoopDelayMonitor | null = null
  private loopTimer: NodeJS.Timeout | null = null
  private activityProbe: (() => boolean) | null = null
  private launches: BudgetLaunchInfo[] = []
  private details: DetailLaunch[] = []
  private nextLaunchId = 1
  private currentLaunchId: number | null = null
  private lastClassification: BudgetLaunchClass = 'cold'

  init(opts: BudgetTrackerInit): void {
    this.dir = opts.dir
    this.warn = opts.warn ?? (() => {})
    this.now = opts.now ?? (() => Date.now())
    this.loopMonitor = opts.loopMonitor === undefined ? createLoopDelayMonitor() : opts.loopMonitor
    this.load()
  }

  beginLaunch(classification: BudgetLaunchClass): BudgetLaunchInfo {
    this.lastClassification = classification
    return this.addLaunch(classification, true)
  }

  private addLaunch(classification: BudgetLaunchClass, persist: boolean): BudgetLaunchInfo {
    const reason: BudgetLaunchReason = classification === 'cold' ? 'process-start' : 'window-reopen'
    const info: BudgetLaunchInfo = {
      id: this.nextLaunchId++,
      startedAt: this.now(),
      classification,
      reason,
      firstProfileLaunch: this.launches.length === 0,
      inboxReadyMs: null
    }
    this.launches.push(info)
    if (this.launches.length > MAX_BUDGET_LAUNCH_HISTORY) {
      this.launches.splice(0, this.launches.length - MAX_BUDGET_LAUNCH_HISTORY)
    }
    this.details.push({ ...info, pools: new Map() })
    if (this.details.length > MAX_BUDGET_DETAIL_LAUNCHES) {
      this.details.splice(0, this.details.length - MAX_BUDGET_DETAIL_LAUNCHES)
    }
    this.currentLaunchId = info.id
    // Persist right away: a crash during the launch must not lose the bound history.
    if (persist) this.persist()
    return info
  }

  /** `true` while AI or sync work is in flight; absent = activity state unknown. */
  setActivityProbe(probe: (() => boolean) | null): void {
    this.activityProbe = probe
  }

  activityMode(): BudgetActivityMode {
    if (!this.activityProbe) return 'unknown'
    try {
      return this.activityProbe() ? 'active' : 'idle'
    } catch {
      return 'unknown'
    }
  }

  /**
   * Feed one measurement in under its existing diagnostic metric name. Anything
   * that is not a budget metric is ignored, so `metrics.record()` can call this
   * unconditionally.
   */
  observe(name: string, ms: number, at = this.now()): void {
    const value = usable(ms)
    if (value === null) return
    if (name === BUDGET_LAUNCH_METRIC) {
      this.recordLaunchInbox(value, at)
      return
    }
    const pool = budgetPoolFor(name)
    if (!pool) return
    const mode: BudgetActivityMode = budgetSplitsByActivity(pool) ? this.activityMode() : 'unknown'
    this.pushSample(pool, mode, value)
  }

  /** One event-loop window; only windows with background work are stored. */
  recordLoopWindow(p99Ms: number, mode: BudgetActivityMode = this.activityMode()): void {
    if (mode !== 'active') return
    const value = usable(p99Ms)
    if (value === null) return
    this.pushSample('loop.windowP99', 'active', value)
  }

  startLoopSampling(intervalMs = LOOP_SAMPLE_INTERVAL_MS): void {
    if (this.loopTimer || !this.loopMonitor) return
    this.loopMonitor.enable()
    this.loopTimer = setInterval(() => this.sampleLoopWindow(), intervalMs)
    this.loopTimer.unref?.()
  }

  stopLoopSampling(): void {
    if (this.loopTimer) clearInterval(this.loopTimer)
    this.loopTimer = null
    this.loopMonitor?.disable()
  }

  /** Reads the current window and resets it (public: the sampler's unit of work). */
  sampleLoopWindow(): void {
    if (!this.loopMonitor) return
    const p99 = this.loopMonitor.p99Ms()
    this.loopMonitor.reset()
    this.recordLoopWindow(p99)
  }

  report(): BudgetReport {
    const current = this.launches.at(-1) ?? null
    const evidence = this.evidence()
    return {
      launch: current
        ? {
            id: current.id,
            startedAt: current.startedAt,
            classification: current.classification,
            reason: current.reason,
            firstProfileLaunch: current.firstProfileLaunch
          }
        : null,
      results: evaluateBudgets(evidence),
      breakdown: this.breakdown(),
      launches: this.launches.map((l) => ({ ...l })),
      detailLaunches: this.details.length,
      activity: this.activityCounts()
    }
  }

  evidence(): BudgetEvidence {
    const launchMs = (classification: BudgetLaunchClass): number[] =>
      this.launches
        .filter((l) => l.classification === classification)
        .map((l) => l.inboxReadyMs)
        .filter((ms): ms is number => ms !== null)

    const cached = (mode: 'idle' | 'active' | 'unknown'): number[] => {
      const out: number[] = []
      for (const detail of this.details) {
        for (const pool of ['ui.folderNav.cached', 'ui.threadOpen.cached'] as const) {
          out.push(...(detail.pools.get(pool)?.[mode] ?? []))
        }
      }
      return out
    }

    const loopWindowMs: number[] = []
    for (const detail of this.details) {
      loopWindowMs.push(...(detail.pools.get('loop.windowP99')?.active ?? []))
    }

    return {
      coldLaunchMs: launchMs('cold'),
      warmLaunchMs: launchMs('warm'),
      cachedIdleMs: cached('idle'),
      cachedActiveMs: cached('active'),
      cachedUnknownMs: cached('unknown'),
      loopWindowMs
    }
  }

  activityCounts(): BudgetActivityCounts {
    let idleSamples = 0
    let activeSamples = 0
    let unknownSamples = 0
    let loopWindows = 0
    for (const detail of this.details) {
      for (const [pool, samples] of detail.pools) {
        idleSamples += samples.idle.length
        activeSamples += samples.active.length
        unknownSamples += samples.unknown.length
        if (pool === 'loop.windowP99') loopWindows += samples.active.length
      }
    }
    return { idleSamples, activeSamples, unknownSamples, loopWindows }
  }

  /** Slowest phases/operations first (count, p50, p95, max over the kept launches). */
  private breakdown(): BudgetBreakdownEntry[] {
    const entries: BudgetBreakdownEntry[] = []
    for (const pool of BUDGET_POOLS) {
      const merged: number[] = []
      for (const detail of this.details) {
        const samples = detail.pools.get(pool)
        if (!samples) continue
        merged.push(...samples.idle, ...samples.active, ...samples.unknown)
      }
      if (merged.length === 0) continue
      const maxMs = round2(merged.reduce((max, ms) => (ms > max ? ms : max), 0))
      entries.push({
        pool,
        count: merged.length,
        p50Ms: percentileOf(merged, 0.5) ?? 0,
        p95Ms: percentileOf(merged, 0.95) ?? 0,
        maxMs
      })
    }
    return entries
      .sort((a, b) => b.p95Ms - a.p95Ms || b.count - a.count || a.pool.localeCompare(b.pool))
      .slice(0, MAX_BREAKDOWN_ENTRIES)
  }

  private recordLaunchInbox(ms: number, at: number): void {
    // The first painted inbox of a window wins; a second report (e.g. a
    // re-render) must not overwrite the launch sample.
    const launch = this.launches.at(-1)
    const detail = this.details.at(-1)
    if (!launch || !detail || launch.inboxReadyMs !== null) return
    if (this.currentLaunchId !== launch.id) return
    // Wall-clock `at` is only used to reject samples that clearly belong to an
    // earlier launch (e.g. a late paint after a window reopen).
    if (at < launch.startedAt - 1000) return
    launch.inboxReadyMs = ms
    detail.inboxReadyMs = ms
    // Once per launch: the completed launch record survives a later crash.
    this.persist()
  }

  private pushSample(pool: BudgetPoolName, mode: BudgetActivityMode, ms: number): void {
    const detail = this.details.at(-1)
    if (!detail || detail.id !== this.currentLaunchId) return
    let samples = detail.pools.get(pool)
    if (!samples) {
      samples = emptyPool()
      detail.pools.set(pool, samples)
    }
    const list = samples[mode]
    list.push(ms)
    if (list.length > MAX_BUDGET_POOL_SAMPLES) {
      list.splice(0, list.length - MAX_BUDGET_POOL_SAMPLES)
    }
  }

  /** Writes the bounded history (no-op without a folder). */
  persist(): void {
    if (!this.dir) return
    try {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 })
      const file = {
        format: BUDGET_FILE_FORMAT,
        savedAt: this.now(),
        nextLaunchId: this.nextLaunchId,
        launches: this.launches,
        details: this.details.map((detail) => ({
          id: detail.id,
          startedAt: detail.startedAt,
          classification: detail.classification,
          reason: detail.reason,
          firstProfileLaunch: detail.firstProfileLaunch,
          inboxReadyMs: detail.inboxReadyMs,
          pools: Object.fromEntries(detail.pools)
        }))
      }
      const target = join(this.dir, BUDGET_FILE_NAME)
      const temp = `${target}.tmp`
      writeFileSync(temp, JSON.stringify(file), { mode: 0o600 })
      renameSync(temp, target)
    } catch (error) {
      this.warn('[budgets] Budgetverlauf nicht gespeichert:', error)
    }
  }

  /** Discard everything (user pressed „Messwerte löschen“). */
  clear(): void {
    const classification = this.lastClassification
    this.launches = []
    this.details = []
    this.nextLaunchId = 1
    this.currentLaunchId = null
    if (this.dir) rmSync(join(this.dir, BUDGET_FILE_NAME), { force: true })
    // Keep measuring: a fresh record of the current launch class, in memory only
    // (the file stays deleted until the next launch or quit).
    this.addLaunch(classification, false)
  }

  private load(): void {
    if (!this.dir) return
    const path = join(this.dir, BUDGET_FILE_NAME)
    let raw: unknown
    try {
      raw = JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      return
    }
    if (typeof raw !== 'object' || raw === null) return
    const file = raw as PersistedFile
    if (file.format !== BUDGET_FILE_FORMAT) return

    const launches: BudgetLaunchInfo[] = []
    for (const entry of Array.isArray(file.launches) ? file.launches : []) {
      const id = typeof entry?.id === 'number' && Number.isInteger(entry.id) ? entry.id : null
      const classification =
        entry?.classification === 'cold' || entry?.classification === 'warm'
          ? entry.classification
          : null
      if (id === null || classification === null) continue
      launches.push({
        id,
        startedAt:
          typeof entry.startedAt === 'number' && Number.isFinite(entry.startedAt)
            ? entry.startedAt
            : 0,
        classification,
        reason: classification === 'cold' ? 'process-start' : 'window-reopen',
        firstProfileLaunch: entry.firstProfileLaunch === true,
        inboxReadyMs: usable(entry.inboxReadyMs)
      })
    }
    this.launches = launches.slice(-MAX_BUDGET_LAUNCH_HISTORY)

    const details: DetailLaunch[] = []
    for (const entry of Array.isArray(file.details) ? file.details : []) {
      const base = this.launches.find((l) => l.id === entry?.id)
      if (!base) continue
      const pools = new Map<BudgetPoolName, MutablePool>()
      for (const pool of BUDGET_POOLS) {
        const stored = entry.pools?.[pool]
        if (!stored) continue
        const idle = numbersOf(stored.idle)
        const active = numbersOf(stored.active)
        const unknown = numbersOf(stored.unknown)
        if (idle.length + active.length + unknown.length === 0) continue
        pools.set(pool, { idle, active, unknown })
      }
      details.push({ ...base, pools })
    }
    this.details = details.slice(-MAX_BUDGET_DETAIL_LAUNCHES)

    const maxId = Math.max(0, ...this.launches.map((l) => l.id))
    const storedNext =
      typeof file.nextLaunchId === 'number' && Number.isInteger(file.nextLaunchId)
        ? file.nextLaunchId
        : 0
    this.nextLaunchId = Math.max(maxId + 1, storedNext, 1)
    this.currentLaunchId = this.launches.at(-1)?.id ?? null
  }
}

/** Singleton: the budget store of this launch (mirrors the `metrics` singleton). */
export const budgets = new BudgetTracker()

/** True if the metric feeds an always-on performance budget pool. */
export function isBudgetMetric(name: string): boolean {
  return name !== BUDGET_LAUNCH_METRIC && budgetPoolFor(name) !== null
}

/**
 * Cheap always-on tap used by the metrics store. Ignores everything that is not
 * a budget metric, so it can run before the `enabled` check.
 */
export function budgetTap(name: string, ms: number): void {
  if (name === BUDGET_LAUNCH_METRIC) return // comes from the renderer, not main
  budgets.observe(name, ms)
}
