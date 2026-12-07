import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BUDGET_FILE_NAME,
  BUDGET_LAUNCH_METRIC,
  MAX_BUDGET_DETAIL_LAUNCHES,
  MAX_BUDGET_LAUNCH_HISTORY,
  MAX_BUDGET_POOL_SAMPLES,
  PERFORMANCE_BUDGETS
} from '@shared/diagnostics-metrics'
import { invokeContract } from '@shared/ipc-contract'
import {
  BudgetTracker,
  budgets,
  evaluateBudgets,
  percentileOf,
  type LoopDelayMonitor
} from '@main/diagnostics/budgets'
import { metrics } from '@main/diagnostics/metrics'
import { DiagnosticsService } from '@main/diagnostics/service'
import {
  clearRendererDiagnostics,
  pendingBudgetSampleCount,
  recordRendererTiming,
  rendererDiagnostics,
  setBudgetSampleTransport,
  setRendererDiagnosticsEnabled
} from '@renderer/lib/diagnostics'
import {
  folderTargetKey,
  ForegroundPerfTracker,
  type PaintScheduler
} from '@renderer/lib/foreground-perf'
import { closeTestDb, createTestDb } from '../helpers/db'

function makeTracker(opts: { dir?: string | null; now?: () => number } = {}): BudgetTracker {
  const tracker = new BudgetTracker()
  tracker.init({
    dir: opts.dir ?? null,
    now: opts.now ?? (() => Date.now()),
    loopMonitor: null
  })
  return tracker
}

function many(value: number, count: number): number[] {
  return new Array(count).fill(value)
}

describe('performance budget percentiles', () => {
  it('uses exact nearest-rank percentiles and returns null for empty pools', () => {
    expect(percentileOf([], 0.95)).toBeNull()
    expect(percentileOf([150], 0.95)).toBe(150)
    expect(percentileOf([10, 20, 30, 40, 50], 0.5)).toBe(30)
    expect(percentileOf([10, 20, 30, 40, 50], 0.95)).toBe(50)
    // 100 samples: p95 is the 95th value, not the maximum
    const wide = [...many(10, 95), ...many(500, 5)]
    expect(percentileOf(wide, 0.95)).toBe(10)
    expect(percentileOf(wide, 0.99)).toBe(500)
  })
})

describe('cold/warm launch classification', () => {
  it('classifies structurally, never from a duration', () => {
    let clock = 1_000
    const tracker = makeTracker({ now: () => clock })

    const cold = tracker.beginLaunch('cold')
    expect(cold).toMatchObject({
      id: 1,
      classification: 'cold',
      reason: 'process-start',
      firstProfileLaunch: true,
      inboxReadyMs: null
    })

    // A warm launch right after a cold one keeps its class, whatever the time gap
    // or the previous duration was — the class is a fact, not a threshold.
    clock += 3
    const warm = tracker.beginLaunch('warm')
    expect(warm).toMatchObject({
      id: 2,
      classification: 'warm',
      reason: 'window-reopen',
      firstProfileLaunch: false
    })

    clock += 900_000
    const warmAgain = tracker.beginLaunch('warm')
    expect(warmAgain.classification).toBe('warm')
    expect(warmAgain.firstProfileLaunch).toBe(false)
  })

  it('keeps launch classes independent of the retained history', () => {
    const tracker = makeTracker()
    // First window of the process is warm only if it structurally is (e.g. a
    // window re-opened after the fact) — not because it is the first record.
    const first = tracker.beginLaunch('warm')
    expect(first.classification).toBe('warm')
    expect(first.reason).toBe('window-reopen')
    expect(first.firstProfileLaunch).toBe(true)
  })

  it('attributes every sample to the launch it belongs to', () => {
    let clock = 5_000
    const tracker = makeTracker({ now: () => clock })

    tracker.beginLaunch('cold')
    clock += 1_400
    tracker.observe(BUDGET_LAUNCH_METRIC, 1_400, clock)
    // A late second report of the same launch must not overwrite the sample.
    clock += 100
    tracker.observe(BUDGET_LAUNCH_METRIC, 99, clock)

    clock += 10_000
    tracker.beginLaunch('warm')
    clock += 700
    tracker.observe(BUDGET_LAUNCH_METRIC, 700, clock)

    const report = tracker.report()
    expect(report.launches).toEqual([
      {
        id: 1,
        startedAt: 5_000,
        classification: 'cold',
        reason: 'process-start',
        firstProfileLaunch: true,
        inboxReadyMs: 1_400
      },
      {
        id: 2,
        startedAt: 16_500,
        classification: 'warm',
        reason: 'window-reopen',
        firstProfileLaunch: false,
        inboxReadyMs: 700
      }
    ])
    // Cold and warm samples stay separate pools (budget 1 vs budget 2).
    const cold = report.results.find((r) => r.id === 'coldLaunch')
    const warm = report.results.find((r) => r.id === 'warmLaunch')
    expect(cold).toMatchObject({ measuredMs: 1_400, samples: 1, status: 'pass' })
    expect(warm).toMatchObject({ measuredMs: 700, samples: 1, status: 'pass' })
  })

  it('ignores a launch sample that belongs to an earlier launch', () => {
    let clock = 5_000
    const tracker = makeTracker({ now: () => clock })
    tracker.beginLaunch('cold')
    clock += 10_000
    tracker.beginLaunch('warm')
    // A late paint from the closed cold window (much older than this launch).
    tracker.observe(BUDGET_LAUNCH_METRIC, 1_200, 1_000)
    expect(tracker.report().launches.at(-1)?.inboxReadyMs).toBeNull()
  })
})

describe('budget evaluation at the boundaries', () => {
  const empty = {
    coldLaunchMs: [],
    warmLaunchMs: [],
    cachedIdleMs: [],
    cachedActiveMs: [],
    cachedUnknownMs: [],
    loopWindowMs: []
  }

  const result = (
    evidence: Partial<typeof empty>,
    id: (typeof PERFORMANCE_BUDGETS)[number]['id']
  ): ReturnType<typeof evaluateBudgets>[number] => {
    const rows = evaluateBudgets({ ...empty, ...evidence })
    const row = rows.find((r) => r.id === id)
    if (!row) throw new Error(`missing budget ${id}`)
    return row
  }

  it('passes exactly at the threshold and fails just above it', () => {
    expect(result({ coldLaunchMs: [1500] }, 'coldLaunch')).toMatchObject({
      measuredMs: 1500,
      thresholdMs: 1500,
      status: 'pass'
    })
    expect(result({ coldLaunchMs: [1500.01] }, 'coldLaunch').status).toBe('fail')

    expect(result({ warmLaunchMs: [750] }, 'warmLaunch').status).toBe('pass')
    expect(result({ warmLaunchMs: [750.02] }, 'warmLaunch').status).toBe('fail')

    const cached = many(150, 20)
    expect(result({ cachedIdleMs: cached }, 'cachedInteraction')).toMatchObject({
      measuredMs: 150,
      status: 'pass'
    })
    // p95 of 20 samples is the 19th value: two slow ones push it over the threshold.
    expect(result({ cachedIdleMs: [...many(150, 18), 155, 160] }, 'cachedInteraction').status).toBe(
      'fail'
    )

    expect(result({ loopWindowMs: many(25, 20) }, 'loopDelay').status).toBe('pass')
    expect(result({ loopWindowMs: [...many(25, 19), 25.01] }, 'loopDelay').status).toBe('fail')
  })

  it('compares the active p95 against the idle p95, not the mean', () => {
    const idle = [...many(10, 19), 1000] // mean 59.5, p95 10
    const active = many(70, 20) // mean 70, p95 70

    const delta = result({ cachedIdleMs: idle, cachedActiveMs: active }, 'contentionDelta')
    expect(delta).toMatchObject({
      kind: 'delta',
      measuredMs: 60,
      baselineMs: 10,
      thresholdMs: 50,
      samples: 20,
      baselineSamples: 20,
      status: 'fail'
    })

    // Exactly +50 ms of p95 overhead passes, +50.01 fails.
    expect(
      result({ cachedIdleMs: many(100, 10), cachedActiveMs: many(150, 10) }, 'contentionDelta')
        .status
    ).toBe('pass')
    expect(
      result({ cachedIdleMs: many(100, 10), cachedActiveMs: many(150.01, 10) }, 'contentionDelta')
        .status
    ).toBe('fail')
  })

  it('reports insufficient instead of pass/fail below the minimum sample count', () => {
    expect(result({ cachedIdleMs: many(20, 4) }, 'cachedInteraction')).toMatchObject({
      status: 'insufficient',
      samples: 4
    })
    expect(result({ loopWindowMs: many(20, 2) }, 'loopDelay').status).toBe('insufficient')
    // Delta needs both sides: a missing idle baseline is never a pass.
    expect(result({ cachedActiveMs: many(200, 20) }, 'contentionDelta').status).toBe('insufficient')
    expect(
      result({ cachedIdleMs: many(20, 3), cachedActiveMs: many(200, 20) }, 'contentionDelta')
    ).toMatchObject({ status: 'insufficient', baselineSamples: 3 })
    // Launch budgets need only one launch, but never zero.
    expect(result({}, 'coldLaunch')).toMatchObject({ status: 'insufficient', measuredMs: null })
    expect(result({ coldLaunchMs: [2000] }, 'coldLaunch').status).toBe('fail')
  })
})

describe('idle vs AI-and-sync active', () => {
  it('splits cached interactions by the activity probe and reports a delta', () => {
    let busy = false
    const tracker = makeTracker()
    tracker.setActivityProbe(() => busy)
    tracker.beginLaunch('cold')

    for (let i = 0; i < 10; i += 1) tracker.observe('ui.folderNav.paint.cached', 100)
    busy = true
    for (let i = 0; i < 10; i += 1) tracker.observe('ui.threadOpen.paint.cached', 160)
    busy = false

    const report = tracker.report()
    expect(report.activity.idleSamples).toBe(10)
    expect(report.activity.activeSamples).toBe(10)
    expect(report.activity.unknownSamples).toBe(0)

    const cached = report.results.find((r) => r.id === 'cachedInteraction')
    expect(cached).toMatchObject({ measuredMs: 160, samples: 20, status: 'fail' })

    const delta = report.results.find((r) => r.id === 'contentionDelta')
    expect(delta).toMatchObject({ measuredMs: 60, baselineMs: 100, status: 'fail' })
  })

  it('treats a missing probe as unknown instead of guessing a mode', () => {
    const tracker = makeTracker()
    tracker.beginLaunch('cold')
    for (let i = 0; i < 10; i += 1) tracker.observe('ui.folderNav.paint.cached', 80)

    const report = tracker.report()
    expect(report.activity).toMatchObject({ idleSamples: 0, activeSamples: 0, unknownSamples: 10 })
    expect(report.results.find((r) => r.id === 'contentionDelta')?.status).toBe('insufficient')
    // The absolute cached budget still works (both modes are cached interactions).
    expect(report.results.find((r) => r.id === 'cachedInteraction')).toMatchObject({
      measuredMs: 80,
      status: 'pass'
    })
  })

  it('stores event-loop windows only while background work is active', () => {
    let busy = false
    const tracker = makeTracker()
    tracker.setActivityProbe(() => busy)
    tracker.beginLaunch('cold')

    tracker.recordLoopWindow(60) // idle: dropped
    busy = true
    tracker.recordLoopWindow(18)
    tracker.recordLoopWindow(30)

    const report = tracker.report()
    expect(report.activity.loopWindows).toBe(2)
    expect(report.results.find((r) => r.id === 'loopDelay')).toMatchObject({
      measuredMs: 30,
      samples: 2,
      status: 'insufficient'
    })
  })

  it('samples the injected loop monitor and resets it per window', () => {
    let busy = true
    let p99 = 12
    let resets = 0
    const monitor: LoopDelayMonitor = {
      enable: () => {},
      disable: () => {},
      reset: () => {
        resets += 1
      },
      p99Ms: () => p99
    }
    const tracker = new BudgetTracker()
    tracker.init({ dir: null, loopMonitor: monitor })
    tracker.setActivityProbe(() => busy)
    tracker.beginLaunch('cold')

    tracker.sampleLoopWindow()
    p99 = 40
    tracker.sampleLoopWindow()
    busy = false
    tracker.sampleLoopWindow()

    expect(resets).toBe(3)
    expect(tracker.report().activity.loopWindows).toBe(2)
    expect(tracker.report().results.find((r) => r.id === 'loopDelay')?.measuredMs).toBe(40)
  })
})

describe('bounded history', () => {
  it('caps launches, detailed launches and every pool', () => {
    const tracker = makeTracker()
    for (let i = 0; i < MAX_BUDGET_LAUNCH_HISTORY + 15; i += 1) {
      tracker.beginLaunch(i === 0 ? 'cold' : 'warm')
      tracker.observe(BUDGET_LAUNCH_METRIC, 400 + i)
      for (let n = 0; n < 5; n += 1) tracker.observe('ui.folderNav.paint.uncached', 30 + n)
    }
    for (let n = 0; n < MAX_BUDGET_POOL_SAMPLES + 60; n += 1) {
      tracker.observe('ui.folderNav.paint.uncached', 20)
    }

    const report = tracker.report()
    expect(report.launches).toHaveLength(MAX_BUDGET_LAUNCH_HISTORY)
    expect(report.detailLaunches).toBe(MAX_BUDGET_DETAIL_LAUNCHES)
    // Ids stay monotonic even when old records are dropped.
    const ids = report.launches.map((l) => l.id)
    expect(ids).toEqual([...ids].sort((a, b) => a - b))
    expect(ids.at(-1)).toBe(MAX_BUDGET_LAUNCH_HISTORY + 15)

    const uncached = report.breakdown.find((e) => e.pool === 'ui.folderNav.uncached')
    // 9 older kept launches with 5 samples each + the capped latest pool.
    expect(uncached?.count).toBe((MAX_BUDGET_DETAIL_LAUNCHES - 1) * 5 + MAX_BUDGET_POOL_SAMPLES)
  })

  it('keeps the persisted file bounded and restores it on the next launch', () => {
    const dir = mkdtempSync(join(tmpdir(), 'noctua-budgets-'))
    try {
      let clock = 1_000
      const first = makeTracker({ dir, now: () => clock })
      for (let i = 0; i < MAX_BUDGET_LAUNCH_HISTORY; i += 1) {
        first.beginLaunch(i === 0 ? 'cold' : 'warm')
        clock += 500
        first.observe(BUDGET_LAUNCH_METRIC, 300 + i, clock)
        for (let n = 0; n < MAX_BUDGET_POOL_SAMPLES; n += 1) {
          first.observe('ui.threadOpen.paint.cached', 40 + n)
          first.observe('ui.folderNav.paint.cached', 40 + n)
        }
      }

      const file = join(dir, BUDGET_FILE_NAME)
      // 50 launches × 2 pools × 100 samples stays far below any noticeable size.
      expect(statSync(file).size).toBeLessThan(400_000)

      const second = makeTracker({ dir, now: () => clock + 1 })
      const report = second.report()
      expect(report.launches).toHaveLength(MAX_BUDGET_LAUNCH_HISTORY)
      expect(report.detailLaunches).toBe(MAX_BUDGET_DETAIL_LAUNCHES)
      expect(report.launches.at(-1)?.classification).toBe('warm')
      expect(report.results.find((r) => r.id === 'warmLaunch')?.samples).toBe(
        MAX_BUDGET_LAUNCH_HISTORY - 1
      )
      expect(report.breakdown.some((e) => e.pool === 'ui.threadOpen.cached')).toBe(true)

      // A fresh launch continues the id sequence instead of reusing ids.
      const next = second.beginLaunch('cold')
      expect(next.id).toBe(MAX_BUDGET_LAUNCH_HISTORY + 1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('ignores a corrupt or foreign history file instead of failing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'noctua-budgets-corrupt-'))
    try {
      writeFileSync(join(dir, BUDGET_FILE_NAME), '{ not json')
      expect(makeTracker({ dir }).report().launches).toEqual([])

      writeFileSync(
        join(dir, BUDGET_FILE_NAME),
        JSON.stringify({ format: 'something-else/1', launches: [{ id: 1 }] })
      )
      expect(makeTracker({ dir }).report().launches).toEqual([])

      // Oversized arrays from an old file are clamped on read.
      const launches = Array.from({ length: 3 }, (_, i) => ({
        id: i + 1,
        startedAt: 1_000 + i,
        classification: i === 0 ? 'cold' : 'warm',
        reason: i === 0 ? 'process-start' : 'window-reopen',
        firstProfileLaunch: i === 0,
        inboxReadyMs: 500 + i
      }))
      writeFileSync(
        join(dir, BUDGET_FILE_NAME),
        JSON.stringify({
          format: 'noctua-performance-budgets/1',
          nextLaunchId: 4,
          launches,
          details: [
            {
              ...launches[2],
              pools: { 'ui.folderNav.cached': { idle: many(12, 500), active: [], unknown: [] } }
            }
          ]
        })
      )
      const report = makeTracker({ dir }).report()
      expect(report.launches).toHaveLength(3)
      expect(report.breakdown.find((e) => e.pool === 'ui.folderNav.cached')?.count).toBe(
        MAX_BUDGET_POOL_SAMPLES
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('clears measurements but keeps measuring', () => {
    const dir = mkdtempSync(join(tmpdir(), 'noctua-budgets-clear-'))
    try {
      const tracker = makeTracker({ dir })
      tracker.beginLaunch('cold')
      tracker.observe('ui.folderNav.paint.cached', 30)
      tracker.persist()
      expect(readFileSync(join(dir, BUDGET_FILE_NAME), 'utf8')).toContain('ui.folderNav.cached')

      tracker.clear()
      expect(() => readFileSync(join(dir, BUDGET_FILE_NAME), 'utf8')).toThrow()
      // A fresh record of the current class keeps collecting, so the view recovers.
      tracker.observe('ui.folderNav.paint.cached', 30)
      const report = tracker.report()
      expect(report.launches).toHaveLength(1)
      expect(report.breakdown.find((e) => e.pool === 'ui.folderNav.cached')?.count).toBe(1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('always-on aggregates', () => {
  const originalEnabled = metrics.enabled

  beforeEach(() => {
    budgets.init({ dir: null, loopMonitor: null })
    budgets.clear()
  })

  afterEach(() => {
    metrics.enabled = originalEnabled
  })

  it('feeds main-process phases into the budget store even with diagnostics off', () => {
    metrics.enabled = false
    metrics.record('startup.main.dbOpen', 42)
    metrics.record('startup.main.servicesInit', 18)
    // The detailed store stays empty, the budget store does not.
    expect(metrics.snapshot().timings).toEqual([])

    const breakdown = budgets.report().breakdown
    expect(breakdown.find((e) => e.pool === 'main.dbOpen')).toMatchObject({
      count: 1,
      p50Ms: 42,
      p95Ms: 42
    })
    expect(breakdown.find((e) => e.pool === 'main.servicesInit')?.p95Ms).toBe(18)
    // Slowest first.
    expect(breakdown[0].pool).toBe('main.dbOpen')
  })

  it('forwards only the budget names from the renderer, also with diagnostics off', () => {
    setRendererDiagnosticsEnabled(false)
    const seen: Array<{ name: string; ms: number }> = []
    setBudgetSampleTransport((sample) => seen.push({ name: sample.name, ms: sample.ms }))
    try {
      recordRendererTiming('ui.folderNav.paint.cached', 40)
      recordRendererTiming('ui.threadOpen.paint.cached', 55.555)
      // Not a budget metric: stays in the detailed diagnostics only.
      recordRendererTiming('startup.renderer.boot', 12)

      expect(seen).toEqual([
        { name: 'ui.folderNav.paint.cached', ms: 40 },
        { name: 'ui.threadOpen.paint.cached', ms: 55.56 }
      ])
      expect(rendererDiagnostics().timings).toEqual([])
      expect(rendererDiagnostics().samples).toEqual([])
      expect(rendererDiagnostics().counters).toEqual({})
    } finally {
      setBudgetSampleTransport(null)
      setRendererDiagnosticsEnabled(true)
      clearRendererDiagnostics()
    }
  })

  it('buffers a bounded number of samples until a transport is wired', () => {
    setBudgetSampleTransport(null)
    try {
      for (let i = 0; i < 80; i += 1) recordRendererTiming('ui.folderNav.paint.cached', 20)
      expect(pendingBudgetSampleCount()).toBe(50)

      const seen: number[] = []
      setBudgetSampleTransport((sample) => seen.push(sample.ms))
      expect(seen).toHaveLength(50)
      expect(pendingBudgetSampleCount()).toBe(0)
    } finally {
      setBudgetSampleTransport(null)
      clearRendererDiagnostics()
    }
  })
})

describe('foreground tracker with the diagnostics switched off', () => {
  function makeHarness(alwaysOn: boolean): {
    tracker: ForegroundPerfTracker
    timings: Array<{ name: string; ms: number }>
    counters: string[]
    advance: (ms: number) => void
  } {
    let clock = 500
    const timings: Array<{ name: string; ms: number }> = []
    const counters: string[] = []
    const paint: PaintScheduler = (callback) => {
      callback()
      return () => {}
    }
    const tracker = new ForegroundPerfTracker({
      now: () => clock,
      schedulePaint: paint,
      recordTiming: (name, ms) => timings.push({ name, ms }),
      countMetric: (name) => counters.push(name),
      isEnabled: () => false,
      isAlwaysOn: alwaysOn ? () => true : undefined,
      probeCache: () => () => true
    })
    return {
      tracker,
      timings,
      counters,
      advance: (ms: number) => {
        clock += ms
      }
    }
  }

  it('measures the launch and cached interactions, but stores no diagnostics', () => {
    const harness = makeHarness(true)
    harness.tracker.observeStartupInbox({ status: 'success', isFetching: false, hasRows: true })
    harness.tracker.beginFolderNav({ accountId: 1, mbox: 'inbox', folderId: 7 })
    harness.tracker.observeFolderNav({
      targetKey: folderTargetKey(1, 'inbox', 7),
      status: 'success',
      isFetching: false,
      hasRows: true
    })
    harness.tracker.beginThreadOpen('thread-key')
    harness.tracker.observeThreadOpen({
      threadKey: 'thread-key',
      status: 'success',
      isFetching: false,
      hasMessages: true
    })

    expect(harness.timings.map((t) => t.name)).toEqual([
      'startup.renderer.firstInboxResolved',
      'startup.renderer.firstInboxPaint',
      'startup.renderer.firstInboxPaint.rows',
      'ui.folderNav.paint',
      'ui.folderNav.paint.cached',
      'ui.threadOpen.paint',
      'ui.threadOpen.paint.cached'
    ])
  })

  it('records nothing when neither diagnostics nor budget sampling is on', () => {
    const harness = makeHarness(false)
    harness.tracker.observeStartupInbox({ status: 'success', isFetching: false, hasRows: true })
    harness.tracker.beginFolderNav({ accountId: 1, mbox: 'inbox', folderId: 7 })
    harness.tracker.observeFolderNav({
      targetKey: folderTargetKey(1, 'inbox', 7),
      status: 'success',
      isFetching: false,
      hasRows: true
    })
    expect(harness.timings).toEqual([])
  })
})

describe('budget IPC contract', () => {
  it('accepts the real status payload and rejects unknown budget identifiers', () => {
    const db = createTestDb()
    const service = new DiagnosticsService()
    const dir = mkdtempSync(join(tmpdir(), 'noctua-budgets-status-'))
    try {
      service.init({
        db,
        dbPath: null,
        dir,
        appInfo: () => ({ app: 'test' })
      })
      service.setActivityProbe(() => true)
      service.recordBudgetSample({
        name: 'ui.folderNav.paint.cached',
        ms: 44,
        at: Date.now()
      })

      const status = service.status()
      expect(status.budgets.results).toHaveLength(PERFORMANCE_BUDGETS.length)
      expect(status.budgets.launch).toMatchObject({ classification: 'cold' })
      expect(status.budgets.activity.activeSamples).toBe(1)

      const schema = invokeContract['diagnostics:status'].output
      expect(() => schema.parse(status)).not.toThrow()
      expect(() =>
        schema.parse({
          ...status,
          budgets: {
            ...status.budgets,
            results: [{ ...status.budgets.results[0], id: 'notABudget' }]
          }
        })
      ).toThrow()
      expect(() =>
        schema.parse({
          ...status,
          budgets: {
            ...status.budgets,
            results: [{ ...status.budgets.results[0], status: 'maybe' }]
          }
        })
      ).toThrow()
    } finally {
      service.stop()
      closeTestDb(db)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('accepts renderer budget samples only for allowlisted names', () => {
    const input = invokeContract['diagnostics:budgetSample'].input
    expect(() => input.parse({ name: 'ui.threadOpen.paint.cached', ms: 12, at: 1 })).not.toThrow()
    // Main-process phases never travel over IPC.
    expect(() => input.parse({ name: 'startup.main.dbOpen', ms: 12, at: 1 })).toThrow()
    expect(() => input.parse({ name: 'ui.folderNav.paint.cached', ms: -1, at: 1 })).toThrow()
    expect(() => input.parse({ name: 'ui.folderNav.paint.cached', ms: 1e9, at: 1 })).toThrow()
  })
})
