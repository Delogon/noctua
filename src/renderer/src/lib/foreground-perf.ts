import type { RendererCounterName, RendererTimingName } from '@shared/diagnostics-metrics'
import {
  countRendererMetric,
  isRendererDiagnosticsEnabled,
  onRendererDiagnosticsClear,
  onRendererDiagnosticsEnabledChange,
  recordRendererTiming
} from './diagnostics'

// Foreground startup & interaction latency tracker (renderer-monotonic-ms clock).
// Tracks:
// - Renderer boot, React mount, first resolved inbox view painted (rows or empty),
//   and first auto-selected thread painted.
// - Real foreground folder/mailbox navigation and thread open from click/trigger
//   to committed paint, accounting for cache hits/misses, loading/error/empty states,
//   cancellations, unrelated rerenders, and React StrictMode double-invocations.
//
// Privacy boundary: internal matching keys (targetKey, threadKey) live strictly in
// volatile in-memory state and are NEVER passed to recordTiming or countMetric.

export type QueryLoadStatus = 'pending' | 'success' | 'error'
export type PaintScheduler = (callback: () => void) => () => void
export type QueryCacheProbe = (queryKey: readonly unknown[]) => boolean

export interface FolderNavTarget {
  accountId: number | null
  mbox: 'inbox' | 'sent' | 'spam'
  folderId: number | null
}

/** Internal volatile matching key only — never exported in telemetry. */
export function folderTargetKey(
  accountId: number | null,
  mbox: 'inbox' | 'sent' | 'spam',
  folderId: number | null
): string {
  return `${accountId ?? 'all'}:${mbox}:${folderId ?? 'none'}`
}

/**
 * Schedules `callback` right after the next frame commits paint in Chromium:
 * rAF runs inside BeginMainFrame before Style/Layout/Paint/Commit; a MessageChannel
 * macrotask posted inside rAF runs immediately after BeginMainFrame returns,
 * avoiding double-rAF's artificial extra vsync wait.
 */
export function defaultAfterNextPaint(callback: () => void): () => void {
  let cancelled = false
  let rafId: number | null = null
  let timerId: ReturnType<typeof setTimeout> | null = null
  let channel: MessageChannel | null = null

  const fire = (): void => {
    if (cancelled) return
    cancelled = true
    callback()
  }

  const queuePostPaint = (): void => {
    if (cancelled) return
    if (typeof MessageChannel !== 'undefined') {
      channel = new MessageChannel()
      channel.port1.onmessage = () => {
        channel?.port1.close()
        channel?.port2.close()
        channel = null
        fire()
      }
      channel.port2.postMessage(null)
    } else {
      timerId = setTimeout(fire, 0)
    }
  }

  if (typeof requestAnimationFrame === 'function') {
    rafId = requestAnimationFrame(() => {
      rafId = null
      queuePostPaint()
    })
  } else {
    timerId = setTimeout(fire, 0)
  }

  return () => {
    if (cancelled) return
    cancelled = true
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    if (timerId !== null) {
      clearTimeout(timerId)
      timerId = null
    }
    if (channel) {
      channel.port1.onmessage = null
      channel.port1.close()
      channel.port2.close()
      channel = null
    }
  }
}

export interface ForegroundPerfDeps {
  now: () => number
  schedulePaint: PaintScheduler
  recordTiming: (name: RendererTimingName, ms: number) => void
  countMetric: (name: RendererCounterName, n?: number) => void
  isEnabled: () => boolean
  /**
   * Always-on budget sampling. The paint latencies needed for the performance
   * budgets must be measured even when the detailed diagnostics are switched
   * off — otherwise the evidence never exists when the app feels slow. Omitted
   * in tests that only cover the diagnostics behaviour.
   */
  isAlwaysOn?: () => boolean
  probeCache?: () => QueryCacheProbe | null
}

interface PendingFolderNav {
  id: number
  targetKey: string
  startedAt: number
  cacheHit: boolean | null
  sawLoading: boolean
  cancelPaint: (() => void) | null
}

interface PendingThreadOpen {
  id: number
  threadKey: string
  startedAt: number
  cacheHit: boolean | null
  sawLoading: boolean
  cancelPaint: (() => void) | null
}

export class ForegroundPerfTracker {
  private bootMarked = false
  private mountedMarked = false
  private startupInboxState: 'pending' | 'done' = 'pending'
  private startupInboxResolvedAt: number | null = null
  private startupInboxCancelPaint: (() => void) | null = null
  private startupThreadState: 'pending' | 'done' = 'pending'
  private startupThreadCancelPaint: (() => void) | null = null

  private nextId = 0
  private pendingFolderNav: PendingFolderNav | null = null
  private pendingThreadOpen: PendingThreadOpen | null = null

  constructor(private readonly deps: ForegroundPerfDeps) {}

  /**
   * Whether a measurement is worth starting: either the detailed diagnostics are
   * on, or the always-on budget sample is (the recorder itself decides what it
   * stores — diagnostics stay off, only the fixed budget names are forwarded).
   */
  private tracking(): boolean {
    return this.deps.isEnabled() || (this.deps.isAlwaysOn?.() ?? false)
  }

  private queryHasCachedData(queryKey: readonly unknown[]): boolean | null {
    const probe = this.deps.probeCache?.()
    if (!probe) return null
    try {
      return probe(queryKey)
    } catch {
      return null
    }
  }

  markBoot(): void {
    if (!this.deps.isEnabled() || this.bootMarked) return
    this.bootMarked = true
    this.deps.recordTiming('startup.renderer.boot', Math.max(0, this.deps.now()))
  }

  markReactMounted(): void {
    if (!this.deps.isEnabled() || this.mountedMarked) return
    this.mountedMarked = true
    this.deps.recordTiming('startup.renderer.reactMounted', Math.max(0, this.deps.now()))
  }

  abortStartupInbox(reason: 'onboarding' | 'cancelled'): void {
    if (this.startupInboxState === 'done') {
      this.abortStartupThread()
      return
    }
    this.startupInboxState = 'done'
    this.startupInboxResolvedAt = null
    this.startupInboxCancelPaint?.()
    this.startupInboxCancelPaint = null
    this.startupThreadState = 'done'
    this.startupThreadCancelPaint?.()
    this.startupThreadCancelPaint = null
    if (this.deps.isEnabled()) {
      this.deps.countMetric(
        reason === 'onboarding'
          ? 'startup.renderer.firstInbox.onboarding'
          : 'startup.renderer.firstInbox.cancelled'
      )
    }
  }

  abortStartupThread(): void {
    if (this.startupThreadState === 'done') return
    this.startupThreadState = 'done'
    this.startupThreadCancelPaint?.()
    this.startupThreadCancelPaint = null
    if (this.startupInboxState === 'done' && this.deps.isEnabled()) {
      this.deps.countMetric('startup.renderer.firstThread.cancelled')
    }
  }

  observeStartupInbox(opts: {
    status: QueryLoadStatus
    isFetching: boolean
    hasRows: boolean
  }): (() => void) | undefined {
    if (!this.tracking() || this.startupInboxState !== 'pending') return undefined
    if (opts.status === 'pending' || (opts.status === 'error' && opts.isFetching)) {
      return undefined
    }

    if (this.startupInboxResolvedAt === null) {
      this.startupInboxResolvedAt = Math.max(0, this.deps.now())
    }
    const outcome = opts.status === 'error' ? 'error' : opts.hasRows ? 'rows' : 'empty'
    this.startupInboxCancelPaint?.()
    const cancel = this.deps.schedulePaint(() => {
      if (this.startupInboxState !== 'pending' || !this.tracking()) return
      this.startupInboxState = 'done'
      this.startupInboxCancelPaint = null
      const paintedAt = Math.max(0, this.deps.now())
      const resolvedAt = this.startupInboxResolvedAt ?? paintedAt
      this.startupInboxResolvedAt = null

      if (outcome === 'error') {
        this.deps.recordTiming('startup.renderer.firstInboxError', paintedAt)
        this.deps.countMetric('startup.renderer.firstInbox.error')
        this.startupThreadState = 'done'
        return
      }
      this.deps.recordTiming('startup.renderer.firstInboxResolved', resolvedAt)
      this.deps.recordTiming('startup.renderer.firstInboxPaint', paintedAt)
      if (outcome === 'rows') {
        this.deps.recordTiming('startup.renderer.firstInboxPaint.rows', paintedAt)
        this.deps.countMetric('startup.renderer.firstInbox.rows')
      } else {
        this.deps.recordTiming('startup.renderer.firstInboxPaint.empty', paintedAt)
        this.deps.countMetric('startup.renderer.firstInbox.empty')
        this.startupThreadState = 'done'
      }
    })
    this.startupInboxCancelPaint = cancel
    return () => {
      cancel()
      if (this.startupInboxCancelPaint === cancel) this.startupInboxCancelPaint = null
    }
  }

  observeStartupThread(opts: {
    hasThreadKey: boolean
    status: QueryLoadStatus
    isFetching: boolean
    hasMessages: boolean
    selThreadKey: string | null
  }): (() => void) | undefined {
    if (!this.tracking() || this.startupThreadState !== 'pending') return undefined
    if (opts.selThreadKey !== null || !opts.hasThreadKey) return undefined
    if (opts.status === 'pending' || (opts.status === 'error' && opts.isFetching)) {
      return undefined
    }

    this.startupThreadCancelPaint?.()
    const cancel = this.deps.schedulePaint(() => {
      if (this.startupThreadState !== 'pending' || !this.tracking()) return
      this.startupThreadState = 'done'
      this.startupThreadCancelPaint = null
      const paintedAt = Math.max(0, this.deps.now())
      if (opts.status === 'error') {
        this.deps.countMetric('startup.renderer.firstThread.error')
        return
      }
      this.deps.recordTiming('startup.renderer.firstThreadPaint', paintedAt)
      this.deps.countMetric(
        opts.hasMessages
          ? 'startup.renderer.firstThread.loaded'
          : 'startup.renderer.firstThread.empty'
      )
    })
    this.startupThreadCancelPaint = cancel
    return () => {
      cancel()
      if (this.startupThreadCancelPaint === cancel) this.startupThreadCancelPaint = null
    }
  }

  beginFolderNav(target: FolderNavTarget): void {
    this.abortStartupInbox('cancelled')
    this.cancelThreadOpen()
    if (!this.tracking()) {
      this.cancelInFlightFolderNav(false)
      return
    }
    this.cancelInFlightFolderNav(true)
    const targetKey = folderTargetKey(target.accountId, target.mbox, target.folderId)
    const cacheHit = this.queryHasCachedData([
      'threads',
      target.accountId,
      target.mbox,
      target.folderId
    ])
    this.pendingFolderNav = {
      id: ++this.nextId,
      targetKey,
      startedAt: this.deps.now(),
      cacheHit,
      sawLoading: false,
      cancelPaint: null
    }
    this.deps.countMetric('ui.folderNav.started')
  }

  cancelFolderNav(): void {
    this.cancelInFlightFolderNav(true)
  }

  activeFolderNavId(): number {
    return this.pendingFolderNav?.id ?? 0
  }

  observeFolderNav(opts: {
    targetKey: string
    status: QueryLoadStatus
    isFetching: boolean
    hasRows: boolean
  }): (() => void) | undefined {
    const pending = this.pendingFolderNav
    if (!this.tracking() || !pending || pending.targetKey !== opts.targetKey) return undefined
    if (opts.status === 'pending' || (opts.status === 'error' && opts.isFetching)) {
      pending.sawLoading = true
      return undefined
    }

    const id = pending.id
    pending.cancelPaint?.()
    const cancel = this.deps.schedulePaint(() => {
      const current = this.pendingFolderNav
      if (!current || current.id !== id || !this.tracking()) return
      this.pendingFolderNav = null
      const durationMs = Math.max(0, this.deps.now() - current.startedAt)
      if (opts.status === 'error') {
        this.deps.recordTiming('ui.folderNav.error', durationMs)
        this.deps.countMetric('ui.folderNav.error')
        return
      }
      const isCacheHit =
        current.cacheHit !== null ? current.cacheHit && !current.sawLoading : !current.sawLoading
      this.deps.recordTiming('ui.folderNav.paint', durationMs)
      this.deps.recordTiming(
        isCacheHit ? 'ui.folderNav.paint.cached' : 'ui.folderNav.paint.uncached',
        durationMs
      )
      this.deps.countMetric('ui.folderNav.completed')
      this.deps.countMetric(isCacheHit ? 'ui.folderNav.cacheHit' : 'ui.folderNav.cacheMiss')
      if (!opts.hasRows) {
        this.deps.recordTiming('ui.folderNav.paint.empty', durationMs)
        this.deps.countMetric('ui.folderNav.empty')
      }
    })
    pending.cancelPaint = cancel
    return () => {
      cancel()
      if (
        this.pendingFolderNav &&
        this.pendingFolderNav.id === id &&
        this.pendingFolderNav.cancelPaint === cancel
      ) {
        this.pendingFolderNav.cancelPaint = null
      }
    }
  }

  beginThreadOpen(threadKey: string): void {
    this.abortStartupThread()
    if (!this.tracking()) {
      this.cancelInFlightThreadOpen(false)
      return
    }
    this.cancelInFlightThreadOpen(true)
    const cacheHit = this.queryHasCachedData(['thread', threadKey])
    this.pendingThreadOpen = {
      id: ++this.nextId,
      threadKey,
      startedAt: this.deps.now(),
      cacheHit,
      sawLoading: false,
      cancelPaint: null
    }
    this.deps.countMetric('ui.threadOpen.started')
  }

  cancelThreadOpen(): void {
    this.cancelInFlightThreadOpen(true)
  }

  activeThreadOpenId(): number {
    return this.pendingThreadOpen?.id ?? 0
  }

  observeThreadOpen(opts: {
    threadKey: string | null
    status: QueryLoadStatus
    isFetching: boolean
    hasMessages: boolean
  }): (() => void) | undefined {
    const pending = this.pendingThreadOpen
    if (!this.tracking() || !pending || pending.threadKey !== opts.threadKey) return undefined
    if (opts.status === 'pending' || (opts.status === 'error' && opts.isFetching)) {
      pending.sawLoading = true
      return undefined
    }

    const id = pending.id
    pending.cancelPaint?.()
    const cancel = this.deps.schedulePaint(() => {
      const current = this.pendingThreadOpen
      if (!current || current.id !== id || !this.tracking()) return
      this.pendingThreadOpen = null
      const durationMs = Math.max(0, this.deps.now() - current.startedAt)
      if (opts.status === 'error') {
        this.deps.recordTiming('ui.threadOpen.error', durationMs)
        this.deps.countMetric('ui.threadOpen.error')
        return
      }
      const isCacheHit =
        current.cacheHit !== null ? current.cacheHit && !current.sawLoading : !current.sawLoading
      this.deps.recordTiming('ui.threadOpen.paint', durationMs)
      this.deps.recordTiming(
        isCacheHit ? 'ui.threadOpen.paint.cached' : 'ui.threadOpen.paint.uncached',
        durationMs
      )
      this.deps.countMetric('ui.threadOpen.completed')
      this.deps.countMetric(isCacheHit ? 'ui.threadOpen.cacheHit' : 'ui.threadOpen.cacheMiss')
      if (!opts.hasMessages) {
        this.deps.recordTiming('ui.threadOpen.paint.empty', durationMs)
        this.deps.countMetric('ui.threadOpen.empty')
      }
    })
    pending.cancelPaint = cancel
    return () => {
      cancel()
      if (
        this.pendingThreadOpen &&
        this.pendingThreadOpen.id === id &&
        this.pendingThreadOpen.cancelPaint === cancel
      ) {
        this.pendingThreadOpen.cancelPaint = null
      }
    }
  }

  /** Cancels in-flight paint timers without counting user cancellations (for reset/disable). */
  cancelInFlight(): void {
    this.startupInboxCancelPaint?.()
    this.startupInboxCancelPaint = null
    this.startupThreadCancelPaint?.()
    this.startupThreadCancelPaint = null
    this.cancelInFlightFolderNav(false)
    this.cancelInFlightThreadOpen(false)
  }

  reset(opts?: { resetStartup?: boolean }): void {
    this.cancelInFlight()
    this.startupInboxResolvedAt = null
    if (opts?.resetStartup) {
      this.bootMarked = false
      this.mountedMarked = false
      this.startupInboxState = 'pending'
      this.startupThreadState = 'pending'
    } else {
      // After a mid-session diagnostics clear, do not spuriously re-emit startup milestones.
      this.startupInboxState = 'done'
      this.startupThreadState = 'done'
    }
  }

  private cancelInFlightFolderNav(countCancellation: boolean): void {
    if (!this.pendingFolderNav) return
    this.pendingFolderNav.cancelPaint?.()
    this.pendingFolderNav = null
    if (countCancellation && this.deps.isEnabled()) {
      this.deps.countMetric('ui.folderNav.cancelled')
    }
  }

  private cancelInFlightThreadOpen(countCancellation: boolean): void {
    if (!this.pendingThreadOpen) return
    this.pendingThreadOpen.cancelPaint?.()
    this.pendingThreadOpen = null
    if (countCancellation && this.deps.isEnabled()) {
      this.deps.countMetric('ui.threadOpen.cancelled')
    }
  }
}

let registeredCacheProbe: QueryCacheProbe | null = null

export function registerQueryCacheProbe(probe: QueryCacheProbe | null): void {
  registeredCacheProbe = probe
}

export const foregroundPerf = new ForegroundPerfTracker({
  now: () => performance.now(),
  schedulePaint: defaultAfterNextPaint,
  recordTiming: (name, ms) => recordRendererTiming(name, ms),
  countMetric: (name, n) => countRendererMetric(name, n),
  isEnabled: () => isRendererDiagnosticsEnabled(),
  // Budget sampling runs regardless of the diagnostics switch (bounded + local).
  isAlwaysOn: () => true,
  probeCache: () => registeredCacheProbe
})

onRendererDiagnosticsClear(() => foregroundPerf.reset())
onRendererDiagnosticsEnabledChange((next) => {
  if (!next) foregroundPerf.cancelInFlight()
})
