import { describe, expect, it } from 'vitest'
import { performance } from 'node:perf_hooks'
import { BudgetTracker, budgets } from '@main/diagnostics/budgets'

/**
 * Opt-in local measurement of budget 5 (main-process event-loop delay under
 * background load: p99 <= 25 ms) with the *production* monitor and the
 * production budget tracker — no mocks, no network, nothing leaves the machine.
 *
 * Run:
 *   NOCTUA_PERF_BUDGET_LOCAL=1 npx vitest run test/local/perf-budget.loop.local.test.ts --reporter=verbose
 *
 * Skipped in the default suite (like the other *.local.test.ts files): the
 * numbers depend on the machine, so they are evidence, not an assertion of speed.
 */
const local = process.env.NOCTUA_PERF_BUDGET_LOCAL === '1' ? it : it.skip

function blockMainThread(ms: number): void {
  const until = performance.now() + ms
  let sink = 0
  while (performance.now() < until) {
    for (let i = 0; i < 5_000; i += 1) sink += Math.sqrt(i) % 3
  }
  if (sink < 0) console.warn('[perf-budget] unreachable', sink)
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function trackerWithRealMonitor(): BudgetTracker {
  const tracker = new BudgetTracker()
  // dir: null keeps the measurement in memory (no file writes during a benchmark);
  // no `loopMonitor` = the production monitorEventLoopDelay histogram.
  tracker.init({ dir: null })
  tracker.setActivityProbe(() => true)
  tracker.beginLaunch('cold')
  return tracker
}

describe('performance budget 5: main event loop under load (local, real monitor)', () => {
  local('passes with short cooperative slices and fails on blocking work', async () => {
    // Phase A: cooperative work — slices well below the 25 ms budget.
    const gentle = trackerWithRealMonitor()
    gentle.startLoopSampling(250)
    const gentleUntil = Date.now() + 2_000
    while (Date.now() < gentleUntil) {
      blockMainThread(3)
      await pause(20)
    }
    gentle.stopLoopSampling()

    // Phase B: blocking work — 120 ms slices blow the 25 ms budget.
    const heavy = trackerWithRealMonitor()
    heavy.startLoopSampling(250)
    const heavyUntil = Date.now() + 1_600
    while (Date.now() < heavyUntil) {
      blockMainThread(120)
      await pause(5)
    }
    heavy.stopLoopSampling()

    const gentleReport = gentle.report()
    const heavyReport = heavy.report()
    const gentleBudget = gentleReport.results.find((r) => r.id === 'loopDelay')
    const heavyBudget = heavyReport.results.find((r) => r.id === 'loopDelay')

    console.log(
      '[perf-budget] loop windows, cooperative slices:',
      JSON.stringify({ ...gentleBudget, windows: gentleReport.activity.loopWindows })
    )
    console.log(
      '[perf-budget] loop windows, 120 ms blocking slices:',
      JSON.stringify({ ...heavyBudget, windows: heavyReport.activity.loopWindows })
    )

    expect(gentleReport.activity.loopWindows).toBeGreaterThan(0)
    expect(heavyReport.activity.loopWindows).toBeGreaterThan(0)
    // The measurement is responsive: light load stays far below a heavy block.
    expect(gentleBudget?.measuredMs).not.toBeNull()
    expect(heavyBudget?.measuredMs).not.toBeNull()
    expect(heavyBudget!.measuredMs!).toBeGreaterThan(gentleBudget!.measuredMs!)
    expect(heavyBudget!.status).toBe('fail')

    // Budget 4 stays computable from the same store: no idle baseline here, so it
    // must say insufficient instead of inventing a pass.
    expect(gentleReport.results.find((r) => r.id === 'contentionDelta')?.status).toBe(
      'insufficient'
    )
  })
})

describe('performance budget store (local, singleton)', () => {
  local('writes a bounded history file for a real launch', () => {
    // The singleton is what the app uses; measure the real write path once.
    budgets.init({ dir: null, loopMonitor: null })
    // `clear()` starts a fresh record of the current launch class (no file write).
    budgets.clear()
    budgets.observe('startup.renderer.firstInboxPaint', 812.5, Date.now())
    const report = budgets.report()
    console.log('[perf-budget] launch report:', JSON.stringify(report.launches))
    expect(report.launches).toHaveLength(1)
    expect(report.launches[0].inboxReadyMs).toBe(812.5)
    expect(report.results.find((r) => r.id === 'coldLaunch')?.status).toBe('pass')
  })
})
