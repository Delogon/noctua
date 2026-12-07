import { emptyHistogram, observe, summarize, type Histogram } from '@shared/histogram'
import {
  isRendererBudgetMetricName,
  isRendererCounterName,
  isRendererTimingName,
  MAX_RENDERER_SAMPLES,
  RENDERER_CLOCK_SCOPE,
  type BudgetSampleMessage,
  type RendererBudgetMetricName,
  type RendererCounterName,
  type RendererTimingName,
  type RendererTimingSample
} from '@shared/diagnostics-metrics'

// Renderer side of the performance diagnostics: response time of every IPC call (incl.
// serialization), bounded fixed-name startup & foreground UI paint timings/samples,
// counters, and long tasks (> 50 ms blocked UI thread = jank).
// Stays in memory; only typed diagnostics export/collection sends a summary to main.
// Never records thread keys, folder names/IDs, account identifiers, subjects, or content.

const ipc = new Map<string, Histogram>()
const timings = new Map<RendererTimingName, Histogram>()
const counters = new Map<RendererCounterName, number>()
const samples: RendererTimingSample[] = []
const longTasks = {
  count: 0,
  totalMs: 0,
  maxMs: 0,
  recent: [] as Array<{ at: number; ms: number }>
}
let observing = false
let enabled = true
const clearListeners = new Set<() => void>()
const enabledListeners = new Set<(enabled: boolean) => void>()

export function isRendererDiagnosticsEnabled(): boolean {
  return enabled
}

export function setRendererDiagnosticsEnabled(next: boolean): void {
  enabled = next
  for (const listener of enabledListeners) listener(next)
}

export function onRendererDiagnosticsClear(listener: () => void): () => void {
  clearListeners.add(listener)
  return () => clearListeners.delete(listener)
}

export function onRendererDiagnosticsEnabledChange(
  listener: (enabled: boolean) => void
): () => void {
  enabledListeners.add(listener)
  return () => enabledListeners.delete(listener)
}

// ---------------------------------------------------------------------------
// Always-on budget samples
//
// The performance budget view in Settings must work without the user having
// enabled the detailed diagnostics above, so the fixed subset of timings that
// the budgets need leaves the renderer on its own tiny channel. Bounded: at most
// MAX_BUDGET_OUTBOX samples are buffered before a transport is wired, and only
// allowlisted names ever pass. Fixed names and numbers only — no identifiers.
// ---------------------------------------------------------------------------

const MAX_BUDGET_OUTBOX = 50
const budgetOutbox: BudgetSampleMessage[] = []
let budgetTransport: ((sample: BudgetSampleMessage) => void) | null = null

/** Production: wired in lib/perf-budget.ts (IPC). Tests inject their own sink. */
export function setBudgetSampleTransport(
  next: ((sample: BudgetSampleMessage) => void) | null
): void {
  budgetTransport = next
  if (!next) return
  const pending = budgetOutbox.splice(0, budgetOutbox.length)
  for (const sample of pending) next(sample)
}

/** Test helper: samples buffered because no transport was wired yet. */
export function pendingBudgetSampleCount(): number {
  return budgetOutbox.length
}

function forwardBudgetSample(name: RendererBudgetMetricName, ms: number): void {
  const sample: BudgetSampleMessage = { name, ms: Math.round(ms * 100) / 100, at: Date.now() }
  if (budgetTransport) {
    budgetTransport(sample)
    return
  }
  budgetOutbox.push(sample)
  if (budgetOutbox.length > MAX_BUDGET_OUTBOX) budgetOutbox.shift()
}

export function recordInvoke(channel: string, ms: number): void {
  if (!enabled || !Number.isFinite(ms) || ms < 0) return
  let h = ipc.get(channel)
  if (!h) {
    if (ipc.size >= 300) return
    h = emptyHistogram()
    ipc.set(channel, h)
  }
  observe(h, ms)
}

/**
 * Record a bounded fixed-name renderer timing (startup milestone or foreground
 * interaction duration, strictly on renderer's monotonic performance.now() clock).
 */
export function recordRendererTiming(name: RendererTimingName, ms: number, at = Date.now()): void {
  // Always-on budget sample first: independent of the diagnostics switch and
  // limited to the fixed budget names (see shared/diagnostics-metrics.ts).
  if (isRendererBudgetMetricName(name) && Number.isFinite(ms) && ms >= 0) {
    forwardBudgetSample(name, ms)
  }
  if (!enabled || !Number.isFinite(ms) || ms < 0) return
  if (!isRendererTimingName(name)) return
  let h = timings.get(name)
  if (!h) {
    h = emptyHistogram()
    timings.set(name, h)
  }
  observe(h, ms)
  samples.push({
    name,
    ms: Math.round(ms * 100) / 100,
    at: Number.isFinite(at) && at >= 0 ? at : Date.now()
  })
  if (samples.length > MAX_RENDERER_SAMPLES) {
    samples.shift()
  }
}

export function countRendererMetric(name: RendererCounterName, n = 1): void {
  if (!enabled || !Number.isInteger(n) || n <= 0) return
  if (!isRendererCounterName(name)) return
  counters.set(name, (counters.get(name) ?? 0) + n)
}

/** Observe long tasks (Chromium: PerformanceObserver 'longtask'). */
export function startLongTaskObserver(): void {
  if (observing || typeof PerformanceObserver === 'undefined') return
  if (!PerformanceObserver.supportedEntryTypes?.includes('longtask')) return
  observing = true
  new PerformanceObserver((list) => {
    if (!enabled) return
    for (const entry of list.getEntries()) {
      longTasks.count += 1
      longTasks.totalMs += entry.duration
      longTasks.maxMs = Math.max(longTasks.maxMs, entry.duration)
      longTasks.recent.push({ at: Date.now(), ms: Math.round(entry.duration) })
      if (longTasks.recent.length > 100) longTasks.recent.shift()
    }
  }).observe({ type: 'longtask', buffered: true })
}

export interface RendererDiagnosticsSnapshot {
  clockScope: typeof RENDERER_CLOCK_SCOPE
  ipc: ReturnType<typeof summarize>[]
  timings: Array<ReturnType<typeof summarize> & { name: RendererTimingName }>
  counters: Partial<Record<RendererCounterName, number>>
  samples: RendererTimingSample[]
  longTasks: typeof longTasks
  heapUsedMb: number | null
}

export function rendererDiagnostics(): RendererDiagnosticsSnapshot {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory
  const counterEntries: Partial<Record<RendererCounterName, number>> = {}
  for (const [k, v] of counters) counterEntries[k] = v
  return {
    clockScope: RENDERER_CLOCK_SCOPE,
    ipc: [...ipc].map(([name, h]) => summarize(name, h)).sort((a, b) => b.totalMs - a.totalMs),
    timings: [...timings]
      .map(([name, h]) => ({ ...summarize(name, h), name }))
      .sort((a, b) => b.totalMs - a.totalMs),
    counters: counterEntries,
    samples: [...samples],
    longTasks: {
      count: longTasks.count,
      totalMs: Math.round(longTasks.totalMs),
      maxMs: Math.round(longTasks.maxMs),
      recent: [...longTasks.recent]
    },
    heapUsedMb: memory ? Math.round((memory.usedJSHeapSize / 1024 / 1024) * 10) / 10 : null
  }
}

export function clearRendererDiagnostics(): void {
  ipc.clear()
  timings.clear()
  counters.clear()
  samples.length = 0
  budgetOutbox.length = 0
  longTasks.count = 0
  longTasks.totalMs = 0
  longTasks.maxMs = 0
  longTasks.recent = []
  for (const listener of clearListeners) listener()
}
