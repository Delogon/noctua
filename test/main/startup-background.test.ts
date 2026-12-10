import { describe, it, expect, beforeEach } from 'vitest'
import {
  StartupBackgroundScheduler,
  type BackgroundStage,
  type BackgroundStageId,
  type StageTimerApi
} from '@main/startup/background-start'
import { metrics } from '@main/diagnostics/metrics'

/** Deterministic timer stub: nothing runs until the test fires it. */
class FakeTimers implements StageTimerApi {
  public entries: FakeTimerEntry[] = []
  private nextId = 1

  set(fn: () => void, ms: number): unknown {
    const id = this.nextId++
    this.entries.push({ id, fn, ms, cancelled: false })
    return id
  }

  clear(handle: unknown): void {
    const entry = this.entries.find((candidate) => candidate.id === handle)
    if (entry) entry.cancelled = true
  }

  /** Runs the earliest still-pending timer callback. */
  runNext(): boolean {
    const entry = this.entries.find((candidate) => !candidate.cancelled && !candidate.done)
    if (!entry) return false
    entry.done = true
    entry.fn()
    return true
  }

  runAll(limit = 100): number {
    let runs = 0
    while (runs < limit && this.runNext()) runs += 1
    return runs
  }

  pending(): number {
    return this.entries.filter((candidate) => !candidate.cancelled && !candidate.done).length
  }

  /** The single armed fallback timer (delay > 0). */
  fallback(): { id: number; fn: () => void; ms: number; cancelled: boolean } | undefined {
    return this.entries.find((candidate) => candidate.ms > 0)
  }
}

interface FakeTimerEntry {
  id: number
  fn: () => void
  ms: number
  cancelled: boolean
  done?: boolean
}

function makeStages(order: string[]): BackgroundStage[] {
  const ids: BackgroundStageId[] = ['network', 'ai', 'calendar', 'updates']
  return ids.map((id) => ({
    id,
    start: () => {
      order.push(id)
    }
  }))
}

function counter(name: string): number {
  return metrics.snapshot().counters[name] ?? 0
}

function timingCount(name: string): number {
  return metrics.snapshot().timings.find((t) => t.name === name)?.count ?? 0
}

describe('startup background staging', () => {
  let timers: FakeTimers
  let order: string[]
  let clock: number

  beforeEach(() => {
    timers = new FakeTimers()
    order = []
    clock = 0
    metrics.reset()
  })

  const makeScheduler = (
    stages: BackgroundStage[] = makeStages(order),
    fallbackDelayMs = 1500
  ): StartupBackgroundScheduler =>
    new StartupBackgroundScheduler({
      stages,
      fallbackDelayMs,
      timers,
      now: () => clock,
      warn: () => {}
    })

  it('starts nothing before arm() (window creation is the release point)', () => {
    const scheduler = makeScheduler()
    expect(scheduler.markInboxUsable()).toBe(true) // buffered, not started
    expect(order).toEqual([])
    expect(timers.pending()).toBe(0)

    scheduler.arm()
    timers.runAll()
    expect(order).toEqual(['network', 'ai', 'calendar', 'updates'])
  })

  it('is one-shot: repeated inbox signals never restart the group', () => {
    const scheduler = makeScheduler()
    scheduler.arm()
    expect(scheduler.markInboxUsable()).toBe(true)
    expect(scheduler.markInboxUsable()).toBe(false)
    expect(scheduler.markInboxUsable()).toBe(false)
    timers.runAll()

    expect(order).toEqual(['network', 'ai', 'calendar', 'updates'])
    expect(counter('startup.background.signalIgnored')).toBe(2)
    // Fallback timer was cancelled by the accepted signal.
    expect(timers.fallback()?.cancelled).toBe(true)
    expect(counter('startup.background.fallbackUsed')).toBe(0)
  })

  it('starts the whole group in separate macrotask slices (prompt progress)', () => {
    const scheduler = makeScheduler()
    scheduler.arm()
    scheduler.markInboxUsable()
    // Nothing runs inside the signal handler itself.
    expect(order).toEqual([])
    expect(timers.pending()).toBe(1)

    timers.runNext()
    expect(order).toEqual(['network'])
    timers.runNext()
    expect(order).toEqual(['network', 'ai'])
    timers.runNext()
    expect(order).toEqual(['network', 'ai', 'calendar'])
    timers.runNext()
    expect(order).toEqual(['network', 'ai', 'calendar', 'updates'])
    expect(timingCount('startup.background.total')).toBe(1)
  })

  it('uses the bounded fallback when no renderer signal arrives (hidden/no window)', () => {
    const scheduler = makeScheduler(makeStages(order), 1500)
    scheduler.arm()
    clock = 1500
    const fallback = timers.fallback()
    expect(fallback?.ms).toBe(1500)
    timers.runNext() // the fallback timer itself (marks it done)
    timers.runAll()

    expect(order).toEqual(['network', 'ai', 'calendar', 'updates'])
    expect(counter('startup.background.fallbackUsed')).toBe(1)
    expect(scheduler.state().trigger).toBe('fallback')
    // A late renderer signal cannot run the stages a second time.
    expect(scheduler.markInboxUsable()).toBe(false)
    expect(order.filter((id) => id === 'network')).toHaveLength(1)
  })

  it('releases the group when the startup window is gone before the inbox', () => {
    const scheduler = makeScheduler()
    scheduler.arm()
    scheduler.markWindowGone()
    timers.runAll()
    expect(order).toEqual(['network', 'ai', 'calendar', 'updates'])
    expect(scheduler.state().trigger).toBe('window-closed')
    expect(counter('startup.background.windowGone')).toBe(1)
  })

  it('isolates a failing stage: later stages still run, the error is counted', () => {
    const stages: BackgroundStage[] = [
      {
        id: 'network',
        start: () => {
          throw new Error('IMAP credentials gone')
        }
      },
      { id: 'ai', start: () => order.push('ai') },
      { id: 'calendar', start: () => order.push('calendar') },
      { id: 'updates', start: () => order.push('updates') }
    ]
    const scheduler = makeScheduler(stages)
    scheduler.arm()
    scheduler.markInboxUsable()
    timers.runAll()

    expect(order).toEqual(['ai', 'calendar', 'updates'])
    expect(counter('startup.background.stageErrors')).toBe(1)
    expect(scheduler.state().ranStages).toContain('network')
  })

  it('drops pending stages on early quit and never starts afterwards', () => {
    const scheduler = makeScheduler()
    scheduler.arm()
    scheduler.markInboxUsable()
    timers.runNext() // network ran
    expect(order).toEqual(['network'])

    scheduler.dispose()
    timers.runAll()
    expect(order).toEqual(['network'])
    expect(counter('startup.background.skippedShutdown')).toBeGreaterThanOrEqual(1)
    expect(scheduler.state().pendingStages).toEqual([])

    // Signals/ensures after dispose are no-ops.
    expect(scheduler.markInboxUsable()).toBe(false)
    scheduler.ensure('ai')
    timers.runAll()
    expect(order).toEqual(['network'])
  })

  it('quit before the signal arms nothing further and starts nothing', () => {
    const scheduler = makeScheduler()
    scheduler.arm()
    scheduler.dispose()
    timers.runAll()
    expect(order).toEqual([])
    expect(timers.fallback()?.cancelled).toBe(true)
    expect(counter('startup.background.trigger.fallback')).toBe(0)
  })

  it('a second window (re-arm / second signal) does not restart the group', () => {
    const scheduler = makeScheduler()
    scheduler.arm()
    scheduler.markInboxUsable()
    timers.runAll()
    expect(order).toHaveLength(4)

    scheduler.arm() // activate → new window
    scheduler.markInboxUsable()
    timers.runAll()
    expect(order).toHaveLength(4)
    expect(scheduler.state().started).toBe(true)
  })

  it('a user-invoked action forces its stage immediately, the rest follow', () => {
    const scheduler = makeScheduler()
    scheduler.arm()
    // No inbox signal yet: the user hits refresh.
    scheduler.ensure('network')
    expect(order).toEqual(['network'])
    expect(counter('startup.background.forced')).toBe(1)

    timers.runAll()
    expect(order).toEqual(['network', 'ai', 'calendar', 'updates'])
    expect(scheduler.state().trigger).toBe('user-action')

    // Already-run stages are not started twice.
    scheduler.ensure('network')
    expect(order.filter((id) => id === 'network')).toHaveLength(1)
  })

  it('ensure() after the group started skips the queued stage and runs it now', () => {
    const scheduler = makeScheduler()
    scheduler.arm()
    scheduler.markInboxUsable()
    timers.runNext() // network
    scheduler.ensure('calendar')
    expect(order).toEqual(['network', 'calendar'])
    timers.runAll()
    expect(order).toEqual(['network', 'calendar', 'ai', 'updates'])
  })

  it('records the main-clock milestones and bounded start delay', () => {
    const scheduler = makeScheduler()
    clock = 400
    scheduler.arm()
    clock = 405
    scheduler.markInboxUsable()
    timers.runAll()
    clock = 410

    const snapshot = metrics.snapshot()
    const armed = snapshot.timings.find((t) => t.name === 'startup.background.armed')
    const usable = snapshot.timings.find((t) => t.name === 'startup.main.inboxUsable')
    const afterArm = snapshot.timings.find((t) => t.name === 'startup.background.startAfterArm')
    expect(armed?.maxMs).toBeCloseTo(400, 3)
    expect(usable?.maxMs).toBeCloseTo(405, 3)
    expect(afterArm?.maxMs).toBeCloseTo(5, 3)
    expect(counter('startup.background.trigger.renderer-inbox-usable')).toBe(1)
  })

  it('hasRun() reflects staged order for message-triggered work gating', () => {
    const scheduler = makeScheduler()
    scheduler.arm()
    scheduler.markInboxUsable()
    expect(scheduler.hasRun('ai')).toBe(false)
    timers.runNext() // network
    expect(scheduler.hasRun('ai')).toBe(false)
    timers.runNext() // ai
    expect(scheduler.hasRun('ai')).toBe(true)
  })

  it('does not schedule a phantom fallback when ensure() runs before arm()', () => {
    const scheduler = makeScheduler()
    scheduler.ensure('network')
    scheduler.arm()
    timers.runAll()
    expect(timers.fallback()).toBeUndefined()
    expect(counter('startup.background.fallbackUsed')).toBe(0)
    expect(scheduler.state().trigger).toBe('user-action')
  })

  it('records startup.main.inboxUsable when markInboxUsable() arrived before arm()', () => {
    const scheduler = makeScheduler()
    clock = 350
    expect(scheduler.markInboxUsable()).toBe(true)
    clock = 400
    scheduler.arm()
    timers.runAll()
    expect(timingCount('startup.main.inboxUsable')).toBe(1)
  })
})
