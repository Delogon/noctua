// Fixed-name allowlists and clock boundary constants for on-device startup and
// foreground UI latency diagnostics. Only these fixed identifiers and finite
// numbers may be recorded or exported — never thread keys, folder names/IDs,
// account identifiers, subjects, addresses, content, or file paths.

/**
 * Clock scopes are strictly process-local and monotonic (performance.now()).
 * Main-process and renderer-process milestones MUST NEVER be subtracted across
 * processes: each process has its own timeOrigin.
 */
export const MAIN_CLOCK_SCOPE = 'main-monotonic-ms' as const
export const RENDERER_CLOCK_SCOPE = 'renderer-monotonic-ms' as const

/** Maximum retained exact numeric timing samples in the renderer ring buffer. */
export const MAX_RENDERER_SAMPLES = 500

/**
 * Main-process startup timings recorded into main's Metrics store (metrics.json).
 * - Milestone metrics (moduleLoaded, appReady, readyToShow, windowShown, didFinishLoad)
 *   are ms since main process performance.timeOrigin.
 * - Phase metrics (dbOpen, dbMigrate, servicesInit, windowCreate, windowCreateToReadyToShow)
 *   are single-phase durations on main's monotonic clock.
 * - Boundary note: readyToShow/windowShown are NOT the first actionable inbox;
 *   SQL durations are NOT UI latency.
 */
export const MAIN_STARTUP_TIMINGS = [
  'startup.main.moduleLoaded',
  'startup.main.appReady',
  'startup.main.dbOpen',
  'startup.main.dbMigrate',
  'startup.main.servicesInit',
  'startup.main.windowCreate',
  'startup.main.readyToShow',
  'startup.main.windowCreateToReadyToShow',
  'startup.main.windowShown',
  'startup.main.didFinishLoad'
] as const

export type MainStartupTimingName = (typeof MAIN_STARTUP_TIMINGS)[number]

/**
 * Fixed-name renderer timings exported in renderer.json (both as TimingSummary
 * histograms and as bounded exact numeric samples for percentile scoring / replay).
 * - startup.renderer.* values are ms since renderer performance.timeOrigin.
 * - ui.folderNav.* and ui.threadOpen.* values are click/navigation trigger -> committed paint
 *   durations on renderer's monotonic clock.
 */
export const RENDERER_TIMING_NAMES = [
  'startup.renderer.boot',
  'startup.renderer.reactMounted',
  'startup.renderer.firstInboxResolved',
  'startup.renderer.firstInboxPaint',
  'startup.renderer.firstInboxPaint.rows',
  'startup.renderer.firstInboxPaint.empty',
  'startup.renderer.firstInboxError',
  'startup.renderer.firstThreadPaint',
  'ui.folderNav.paint',
  'ui.folderNav.paint.cached',
  'ui.folderNav.paint.uncached',
  'ui.folderNav.paint.empty',
  'ui.folderNav.error',
  'ui.threadOpen.paint',
  'ui.threadOpen.paint.cached',
  'ui.threadOpen.paint.uncached',
  'ui.threadOpen.paint.empty',
  'ui.threadOpen.error'
] as const

export type RendererTimingName = (typeof RENDERER_TIMING_NAMES)[number]

export const RENDERER_COUNTER_NAMES = [
  'startup.renderer.firstInbox.rows',
  'startup.renderer.firstInbox.empty',
  'startup.renderer.firstInbox.error',
  'startup.renderer.firstInbox.onboarding',
  'startup.renderer.firstInbox.cancelled',
  'startup.renderer.firstThread.loaded',
  'startup.renderer.firstThread.empty',
  'startup.renderer.firstThread.error',
  'startup.renderer.firstThread.cancelled',
  'ui.folderNav.started',
  'ui.folderNav.completed',
  'ui.folderNav.cacheHit',
  'ui.folderNav.cacheMiss',
  'ui.folderNav.empty',
  'ui.folderNav.error',
  'ui.folderNav.cancelled',
  'ui.threadOpen.started',
  'ui.threadOpen.completed',
  'ui.threadOpen.cacheHit',
  'ui.threadOpen.cacheMiss',
  'ui.threadOpen.empty',
  'ui.threadOpen.error',
  'ui.threadOpen.cancelled'
] as const

export type RendererCounterName = (typeof RENDERER_COUNTER_NAMES)[number]

const RENDERER_TIMING_SET: ReadonlySet<string> = new Set(RENDERER_TIMING_NAMES)
const RENDERER_COUNTER_SET: ReadonlySet<string> = new Set(RENDERER_COUNTER_NAMES)

export function isRendererTimingName(name: string): name is RendererTimingName {
  return RENDERER_TIMING_SET.has(name)
}

export function isRendererCounterName(name: string): name is RendererCounterName {
  return RENDERER_COUNTER_SET.has(name)
}

export interface RendererTimingSample {
  name: RendererTimingName
  /** Exact intra-process duration/milestone in ms (rounded to 0.01 ms). */
  ms: number
  /** Wall-clock timestamp (ms) when recorded, for correlating replay windows (never subtracted against performance.now). */
  at: number
}

// ============================================================================
// Performance budgets (Settings → Leistungsdiagnose)
//
// The budget view answers "what felt slow, and was it within budget?" for the
// user alone. It therefore works without the opt-in ring-buffer sampler: it
// keeps small, bounded aggregates of the SAME metric names the diagnostics
// already record (no second timing namespace) — always on, in memory and on
// disk (last launches only), never sent anywhere.
// ============================================================================

/** The explicit budgets. Thresholds are the product targets, not measurements. */
export const BUDGET_IDS = [
  'coldLaunch',
  'warmLaunch',
  'cachedInteraction',
  'contentionDelta',
  'loopDelay'
] as const

export type BudgetId = (typeof BUDGET_IDS)[number]

/**
 * Launch classes are structural facts, never inferred from a duration:
 * - `cold`: the first window of a fresh app process (empty in-process caches).
 * - `warm`: an additional window in an already running process (main caches warm,
 *   only the renderer boots again, e.g. macOS: window closed, app still running).
 * A fresh process with a warm OS file cache still counts as `cold` (conservative).
 */
export const BUDGET_LAUNCH_CLASSES = ['cold', 'warm'] as const
export type BudgetLaunchClass = (typeof BUDGET_LAUNCH_CLASSES)[number]

/** Why a launch got its class — recorded, so the class can be audited later. */
export const BUDGET_LAUNCH_REASONS = ['process-start', 'window-reopen'] as const
export type BudgetLaunchReason = (typeof BUDGET_LAUNCH_REASONS)[number]

/** p95/p99 usage of the UI thread; `unknown` = activity state not available. */
export const BUDGET_ACTIVITY_MODES = ['idle', 'active', 'unknown'] as const
export type BudgetActivityMode = (typeof BUDGET_ACTIVITY_MODES)[number]

export interface PerformanceBudget {
  id: BudgetId
  /** Percentile the threshold applies to. */
  metric: 'p95' | 'p99'
  /** `absolute` compares the percentile, `delta` compares it against the idle baseline. */
  kind: 'absolute' | 'delta'
  thresholdMs: number
  /** Below this many samples the budget is reported as `insufficient`, never as pass/fail. */
  minSamples: number
  /** For `delta`: minimum samples of the idle baseline. */
  minBaselineSamples: number
}

export const PERFORMANCE_BUDGETS: readonly PerformanceBudget[] = [
  {
    id: 'coldLaunch',
    metric: 'p95',
    kind: 'absolute',
    thresholdMs: 1500,
    minSamples: 1,
    minBaselineSamples: 0
  },
  {
    id: 'warmLaunch',
    metric: 'p95',
    kind: 'absolute',
    thresholdMs: 750,
    minSamples: 1,
    minBaselineSamples: 0
  },
  {
    id: 'cachedInteraction',
    metric: 'p95',
    kind: 'absolute',
    thresholdMs: 150,
    minSamples: 5,
    minBaselineSamples: 0
  },
  {
    id: 'contentionDelta',
    metric: 'p95',
    kind: 'delta',
    thresholdMs: 50,
    minSamples: 5,
    minBaselineSamples: 5
  },
  {
    id: 'loopDelay',
    metric: 'p99',
    kind: 'absolute',
    thresholdMs: 25,
    minSamples: 3,
    minBaselineSamples: 0
  }
] as const

/**
 * Bounded history: detailed pools only for the most recent launches, the launch
 * budget samples for a longer window (one number per launch), and a hard cap per
 * pool so the file stays small (< ~250 kB worst case) and the main thread cost
 * stays a few array pushes per interaction.
 */
export const MAX_BUDGET_DETAIL_LAUNCHES = 10
export const MAX_BUDGET_LAUNCH_HISTORY = 50
export const MAX_BUDGET_POOL_SAMPLES = 100

/** File name inside the diagnostics folder (app data, owner-only). */
export const BUDGET_FILE_NAME = 'budgets.json'
export const BUDGET_FILE_FORMAT = 'noctua-performance-budgets/1'

/**
 * Breakdown pools: the operations/phases that can dominate a slow moment, named
 * by the existing diagnostic metric they come from (see the maps below).
 */
export const BUDGET_POOLS = [
  'main.dbOpen',
  'main.dbMigrate',
  'main.servicesInit',
  'main.windowCreateToReadyToShow',
  'main.didFinishLoad',
  'ui.folderNav.cached',
  'ui.folderNav.uncached',
  'ui.threadOpen.cached',
  'ui.threadOpen.uncached',
  'loop.windowP99'
] as const

export type BudgetPoolName = (typeof BUDGET_POOLS)[number]

/** The existing main-process timing that carries "launch to actionable inbox". */
export const BUDGET_LAUNCH_METRIC = 'startup.renderer.firstInboxPaint'

/**
 * Existing main-process metric names that feed the budget view. Same names,
 * same measurement points as `MAIN_STARTUP_TIMINGS` — the budget store only
 * keeps a bounded, always-on subset for ranking the slowest phases.
 */
export const MAIN_BUDGET_METRIC_NAMES = [
  'startup.main.dbOpen',
  'startup.main.dbMigrate',
  'startup.main.servicesInit',
  'startup.main.windowCreateToReadyToShow',
  'startup.main.didFinishLoad'
] as const

/** Existing renderer metric names that feed the budget view (always-on subset). */
export const RENDERER_BUDGET_METRIC_NAMES = [
  BUDGET_LAUNCH_METRIC,
  'ui.folderNav.paint.cached',
  'ui.folderNav.paint.uncached',
  'ui.threadOpen.paint.cached',
  'ui.threadOpen.paint.uncached'
] as const

export type RendererBudgetMetricName = (typeof RENDERER_BUDGET_METRIC_NAMES)[number]

/** Every metric name the renderer may report to the budget store (IPC allowlist). */
export const BUDGET_SAMPLE_NAMES = [
  ...MAIN_BUDGET_METRIC_NAMES,
  ...RENDERER_BUDGET_METRIC_NAMES
] as const

const POOL_BY_METRIC: Readonly<Record<string, BudgetPoolName>> = {
  'startup.main.dbOpen': 'main.dbOpen',
  'startup.main.dbMigrate': 'main.dbMigrate',
  'startup.main.servicesInit': 'main.servicesInit',
  'startup.main.windowCreateToReadyToShow': 'main.windowCreateToReadyToShow',
  'startup.main.didFinishLoad': 'main.didFinishLoad',
  'ui.folderNav.paint.cached': 'ui.folderNav.cached',
  'ui.folderNav.paint.uncached': 'ui.folderNav.uncached',
  'ui.threadOpen.paint.cached': 'ui.threadOpen.cached',
  'ui.threadOpen.paint.uncached': 'ui.threadOpen.uncached',
  'loop.windowP99': 'loop.windowP99'
}

/** Cached interaction pools are split by activity (idle vs AI-and-sync active). */
export const BUDGET_SPLIT_POOLS: readonly BudgetPoolName[] = [
  'ui.folderNav.cached',
  'ui.threadOpen.cached',
  'loop.windowP99'
]

const RENDERER_BUDGET_SET: ReadonlySet<string> = new Set(RENDERER_BUDGET_METRIC_NAMES)

/** Pool of a budget metric name; `null` for a launch sample or an unknown name. */
export function budgetPoolFor(name: string): BudgetPoolName | null {
  if (name === BUDGET_LAUNCH_METRIC) return null
  return POOL_BY_METRIC[name] ?? null
}

export function isRendererBudgetMetricName(name: string): name is RendererBudgetMetricName {
  return RENDERER_BUDGET_SET.has(name)
}

export function budgetSplitsByActivity(pool: BudgetPoolName): boolean {
  return BUDGET_SPLIT_POOLS.includes(pool)
}

export interface BudgetSampleMessage {
  name: RendererBudgetMetricName
  /** Duration in ms on the recording process's own clock (never compared across processes). */
  ms: number
  /** Wall clock (Date.now()) — used to order/attribute, never as a duration. */
  at: number
}

export interface BudgetResult {
  id: BudgetId
  kind: 'absolute' | 'delta'
  metric: 'p95' | 'p99'
  thresholdMs: number
  /** Measured percentile, or the delta for `kind: 'delta'` (absolute value). */
  measuredMs: number | null
  /** Idle baseline the delta was compared against (`null` for absolute budgets). */
  baselineMs: number | null
  samples: number
  baselineSamples: number
  status: 'pass' | 'fail' | 'insufficient'
}

export interface BudgetBreakdownEntry {
  pool: BudgetPoolName
  count: number
  p50Ms: number
  p95Ms: number
  maxMs: number
}

export interface BudgetLaunchInfo {
  id: number
  startedAt: number
  classification: BudgetLaunchClass
  reason: BudgetLaunchReason
  /** First launch of the install (no retained launch history before it). */
  firstProfileLaunch: boolean
  inboxReadyMs: number | null
}

export interface BudgetActivityCounts {
  idleSamples: number
  activeSamples: number
  unknownSamples: number
  loopWindows: number
}

export interface BudgetReport {
  /** Launch whose samples are currently being collected, `null` before the first launch. */
  launch: {
    id: number
    startedAt: number
    classification: BudgetLaunchClass
    reason: BudgetLaunchReason
    firstProfileLaunch: boolean
  } | null
  results: BudgetResult[]
  breakdown: BudgetBreakdownEntry[]
  /** Bounded launch history (newest last): the sample basis of the launch budgets. */
  launches: BudgetLaunchInfo[]
  /** Launches with retained per-operation pools (subset of `launches`). */
  detailLaunches: number
  activity: BudgetActivityCounts
}
