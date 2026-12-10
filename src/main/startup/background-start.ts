import { performance } from 'node:perf_hooks'
import { metrics } from '../diagnostics/metrics'

/**
 * Startup background-start staging (S1).
 *
 * Today every autonomous engine starts before `createWindow()`: IMAP sync
 * (credential decrypt + connects), the AI queue (`recoverRunning` +
 * `discoverEvents` + triage discovery scans), the follow-up radar, the
 * embedding indexer timers, the calendar sync and the reminder tick. That work
 * competes with the critical path that ends in the first actionable inbox.
 *
 * This scheduler keeps *initialization* (everything IPC handlers and window
 * creation need) strictly before `createWindow()` and stages only the
 * autonomous background starts:
 *
 *  - one shot: the group starts exactly once; later signals are ignored
 *    (counted), so a second window / `activate` cannot restart it,
 *  - renderer signal first: the renderer reports "inbox usable"; the group then
 *    starts on the next macrotask,
 *  - bounded fallback: without a renderer signal (onboarding, hidden/tray or
 *    macOS windowless start, renderer failure) the group starts after
 *    `fallbackDelayMs` — the wait is always bounded, never indefinite,
 *  - prompt progress: every stage runs in its own macrotask slice, so the main
 *    loop can answer IPC and paint between stages,
 *  - bounded waits and error isolation: a throwing stage is logged, counted and
 *    never blocks the remaining stages,
 *  - shutdown: `dispose()` (app `quit`) drops pending stages and no stage
 *    starts afterwards,
 *  - user actions are never deferred: `ensure(stageId)` starts a stage
 *    immediately when a user-invoked action needs it.
 */

export type BackgroundStageId = 'network' | 'ai' | 'calendar' | 'updates' | 'synthetic-workload'

export interface BackgroundStage {
  id: BackgroundStageId
  start: () => void
}

/** Timer surface injected for deterministic tests. */
export interface StageTimerApi {
  set: (fn: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
}

export type StartupTrigger = 'renderer-inbox-usable' | 'fallback' | 'user-action' | 'window-closed'

export interface StartupBackgroundSchedulerDeps {
  stages: BackgroundStage[]
  /** Bounded fallback after `arm()`, in ms. */
  fallbackDelayMs: number
  timers: StageTimerApi
  now?: () => number
  warn?: (message: string, detail: unknown) => void
  /** Time origin used only for the absolute milestone metrics (main monotonic clock). */
  timeOriginNow?: () => number
}

export interface StartupBackgroundSchedulerState {
  armed: boolean
  started: boolean
  disposed: boolean
  trigger: StartupTrigger | null
  ranStages: BackgroundStageId[]
  pendingStages: BackgroundStageId[]
}

const delay = (id: BackgroundStageId): string => `startup.background.stage.${id}`

export class StartupBackgroundScheduler {
  private readonly stages: BackgroundStage[]
  private readonly now: () => number
  private readonly warn: (message: string, detail: unknown) => void
  private armedAt: number | null = null
  private started = false
  private disposed = false
  private trigger: StartupTrigger | null = null
  private bufferedSignal = false
  private fallbackHandle: unknown = null
  private pendingSlice: unknown = null
  private readonly ran = new Set<BackgroundStageId>()
  private readonly queue: BackgroundStageId[] = []

  constructor(private readonly deps: StartupBackgroundSchedulerDeps) {
    this.stages = deps.stages
    this.now = deps.now ?? (() => performance.now())
    this.warn = deps.warn ?? ((message, detail) => console.warn(message, detail))
  }

  /**
   * Arms the bounded fallback. Called once, right after the startup window is
   * created (or once the app decided that no window will exist).
   */
  arm(): void {
    if (this.armedAt !== null || this.disposed) return
    this.armedAt = this.now()
    // Absolute milestone on the main monotonic clock (compare with
    // startup.main.readyToShow / windowShown, never with renderer values).
    metrics.record('startup.background.armed', this.armedAt)
    if (this.started) {
      this.bufferedSignal = false
      return
    }
    this.fallbackHandle = this.deps.timers.set(() => {
      this.fallbackHandle = null
      metrics.count('startup.background.fallbackUsed')
      this.begin('fallback')
    }, this.deps.fallbackDelayMs)
    if (this.bufferedSignal) {
      this.bufferedSignal = false
      metrics.record('startup.main.inboxUsable', this.now())
      this.begin('renderer-inbox-usable')
    }
  }

  /**
   * One-shot renderer signal: the inbox is usable (rows or empty state painted,
   * or onboarding is on screen). Returns whether it was accepted.
   */
  markInboxUsable(): boolean {
    if (this.disposed) return false
    if (this.armedAt === null) {
      // Defensive: a signal may only arrive after the window exists. Buffer it.
      this.bufferedSignal = true
      return true
    }
    if (this.started) {
      metrics.count('startup.background.signalIgnored')
      return false
    }
    // Absolute milestone: first actionable inbox, seen on the main clock.
    metrics.record('startup.main.inboxUsable', this.now())
    this.begin('renderer-inbox-usable')
    return true
  }

  /** The startup window was closed before the inbox became usable. */
  markWindowGone(): void {
    if (this.started || this.disposed || this.armedAt === null) return
    metrics.count('startup.background.windowGone')
    this.begin('window-closed')
  }

  /**
   * Starts a single stage right away because a user-invoked action needs it
   * (refresh, send, calendar refresh, …). Never waits for the renderer signal.
   */
  ensure(id: BackgroundStageId): void {
    if (this.disposed || this.ran.has(id)) return
    metrics.count('startup.background.forced')
    if (!this.started) {
      // The user action needs the stage now: start it synchronously and let the
      // remaining stages follow in their own macrotask slices.
      this.begin('user-action', [id], true)
      return
    }
    const index = this.queue.indexOf(id)
    if (index >= 0) this.queue.splice(index, 1)
    this.runStage(id)
  }

  /** App `quit`: drop pending stages, never start anything afterwards. */
  dispose(): void {
    this.disposed = true
    if (this.fallbackHandle !== null) {
      this.deps.timers.clear(this.fallbackHandle)
      this.fallbackHandle = null
    }
    if (this.pendingSlice !== null) {
      this.deps.timers.clear(this.pendingSlice)
      this.pendingSlice = null
    }
    if (this.queue.length > 0) {
      metrics.count('startup.background.skippedShutdown', this.queue.length)
      this.queue.length = 0
    }
  }

  /** True once the given stage has run (used to gate message-triggered work). */
  hasRun(id: BackgroundStageId): boolean {
    return this.ran.has(id)
  }

  state(): StartupBackgroundSchedulerState {
    return {
      armed: this.armedAt !== null,
      started: this.started,
      disposed: this.disposed,
      trigger: this.trigger,
      ranStages: [...this.ran],
      pendingStages: [...this.queue]
    }
  }

  private begin(
    trigger: StartupTrigger,
    first: BackgroundStageId[] = [],
    runFirstNow = false
  ): void {
    if (this.started || this.disposed) return
    this.started = true
    this.trigger = trigger
    if (this.fallbackHandle !== null) {
      this.deps.timers.clear(this.fallbackHandle)
      this.fallbackHandle = null
    }
    const now = this.now()
    if (this.armedAt !== null) {
      metrics.record('startup.background.startAfterArm', Math.max(0, now - this.armedAt), {
        renderer: trigger === 'renderer-inbox-usable',
        fallback: trigger === 'fallback'
      })
    }
    metrics.count(`startup.background.trigger.${trigger}`)

    const ordered = [...first]
    for (const stage of this.stages) {
      if (!ordered.includes(stage.id)) ordered.push(stage.id)
    }
    this.queue.length = 0
    this.queue.push(...ordered.filter((id) => !this.ran.has(id)))
    if (this.queue.length === 0) return
    if (runFirstNow) {
      const immediate = this.queue.shift()
      if (immediate !== undefined) this.runStage(immediate)
    }
    if (this.queue.length === 0) {
      this.finish()
      return
    }
    // First stage in this slice (keeps the signal handler short), the rest in
    // their own macrotask slices so paint/IPC interleave.
    this.pendingSlice = this.deps.timers.set(() => {
      this.pendingSlice = null
      this.pump()
    }, 0)
  }

  private pump(): void {
    if (this.disposed) return
    const next = this.queue.shift()
    if (next === undefined) {
      this.finish()
      return
    }
    this.runStage(next)
    if (this.disposed) return
    if (this.queue.length > 0) {
      this.pendingSlice = this.deps.timers.set(() => {
        this.pendingSlice = null
        this.pump()
      }, 0)
      return
    }
    this.finish()
  }

  private finish(): void {
    const total = this.armedAt === null ? 0 : Math.max(0, this.now() - this.armedAt)
    metrics.record('startup.background.total', total, { stages: this.ran.size })
    metrics.gauge('startup.background.stagesRan', this.ran.size)
  }

  private runStage(id: BackgroundStageId): void {
    if (this.disposed) {
      metrics.count('startup.background.skippedShutdown')
      return
    }
    if (this.ran.has(id)) return
    const stage = this.stages.find((candidate) => candidate.id === id)
    if (!stage) return
    this.ran.add(id)
    const startedAt = this.now()
    try {
      metrics.time(delay(id), () => stage.start())
    } catch (error) {
      metrics.count('startup.background.stageErrors')
      this.warn(`[startup] background stage "${id}" failed:`, error)
    } finally {
      metrics.record(`startup.background.stage.${id}.total`, Math.max(0, this.now() - startedAt))
    }
  }
}
