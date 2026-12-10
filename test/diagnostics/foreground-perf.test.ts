import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MAX_RENDERER_SAMPLES,
  RENDERER_CLOCK_SCOPE,
  type RendererCounterName,
  type RendererTimingName
} from '@shared/diagnostics-metrics'
import { invokeContract, pushContract } from '@shared/ipc-contract'
import { DiagnosticsService } from '@main/diagnostics/service'
import { metrics } from '@main/diagnostics/metrics'
import { assertPerfSmokeIsolation } from '@main/dev/perf-smoke-guard'
import { buildScrubbedSmokeEnv } from '../../scripts/perf-smoke-env.mjs'
import {
  clearRendererDiagnostics,
  countRendererMetric,
  recordInvoke,
  recordRendererTiming,
  rendererDiagnostics,
  setRendererDiagnosticsEnabled
} from '@renderer/lib/diagnostics'
import {
  folderTargetKey,
  foregroundPerf,
  ForegroundPerfTracker,
  registerQueryCacheProbe,
  type PaintScheduler
} from '@renderer/lib/foreground-perf'
import { usePaper } from '@renderer/stores/paper'
import { closeTestDb, createTestDb } from '../helpers/db'

function createFakeHarness(): {
  tracker: ForegroundPerfTracker
  timings: Array<{ name: RendererTimingName; ms: number }>
  counters: Partial<Record<RendererCounterName, number>>
  advance: (ms: number) => void
  flushNextPaint: () => void
  pendingPaintCount: () => number
  setEnabled: (on: boolean) => void
  setCachedKeys: (keys: string[]) => void
} {
  let clock = 10
  let enabled = true
  const cached = new Set<string>()
  const timings: Array<{ name: RendererTimingName; ms: number }> = []
  const counters: Partial<Record<RendererCounterName, number>> = {}
  const queue: Array<{ cb: () => void; cancelled: boolean }> = []

  const schedulePaint: PaintScheduler = (cb) => {
    const item = { cb, cancelled: false }
    queue.push(item)
    return () => {
      item.cancelled = true
    }
  }

  const tracker = new ForegroundPerfTracker({
    now: () => clock,
    schedulePaint,
    recordTiming: (name, ms) => timings.push({ name, ms }),
    countMetric: (name, n = 1) => {
      counters[name] = (counters[name] ?? 0) + n
    },
    isEnabled: () => enabled,
    probeCache: () => (queryKey) => cached.has(JSON.stringify(queryKey))
  })

  return {
    tracker,
    timings,
    counters,
    advance: (ms) => {
      clock += ms
    },
    flushNextPaint: () => {
      const batch = queue.splice(0, queue.length)
      for (const item of batch) {
        if (!item.cancelled) item.cb()
      }
    },
    pendingPaintCount: () => queue.filter((q) => !q.cancelled).length,
    setEnabled: (on) => {
      enabled = on
    },
    setCachedKeys: (keys) => {
      cached.clear()
      for (const k of keys) cached.add(k)
    }
  }
}

describe('ForegroundPerfTracker', () => {
  it('records renderer boot, StrictMode-safe mount, first inbox with rows, and initial thread once', () => {
    const h = createFakeHarness()

    h.tracker.markBoot()
    h.tracker.markBoot() // idempotent
    h.advance(15)
    h.tracker.markReactMounted()
    h.tracker.markReactMounted() // StrictMode double-mount

    // Still loading: must not arm paint yet
    expect(
      h.tracker.observeStartupInbox({ status: 'pending', isFetching: true, hasRows: false })
    ).toBeUndefined()
    expect(h.pendingPaintCount()).toBe(0)

    // Resolved with rows: simulate StrictMode mount -> cleanup -> remount before paint
    h.advance(40) // clock = 65
    const cleanup1 = h.tracker.observeStartupInbox({
      status: 'success',
      isFetching: false,
      hasRows: true
    })
    expect(cleanup1).toBeTypeOf('function')
    cleanup1!()
    expect(h.pendingPaintCount()).toBe(0)

    h.advance(2) // clock = 67
    const cleanup2 = h.tracker.observeStartupInbox({
      status: 'success',
      isFetching: false,
      hasRows: true
    })
    expect(cleanup2).toBeTypeOf('function')
    h.advance(8) // clock = 75
    h.flushNextPaint()

    // Unrelated rerender after paint must be a no-op
    expect(
      h.tracker.observeStartupInbox({ status: 'success', isFetching: false, hasRows: true })
    ).toBeUndefined()

    // Initial auto-selected thread resolves and paints
    h.advance(20) // clock = 95
    h.tracker.observeStartupThread({
      hasThreadKey: true,
      status: 'success',
      isFetching: false,
      hasMessages: true,
      selThreadKey: null
    })
    h.advance(5) // clock = 100
    h.flushNextPaint()

    expect(h.timings).toEqual([
      { name: 'startup.renderer.boot', ms: 10 },
      { name: 'startup.renderer.reactMounted', ms: 25 },
      { name: 'startup.renderer.firstInboxResolved', ms: 65 },
      { name: 'startup.renderer.firstInboxPaint', ms: 75 },
      { name: 'startup.renderer.firstInboxPaint.rows', ms: 75 },
      { name: 'startup.renderer.firstThreadPaint', ms: 100 }
    ])
    expect(h.counters).toEqual({
      'startup.renderer.firstInbox.rows': 1,
      'startup.renderer.firstThread.loaded': 1
    })
  })

  it('distinguishes empty, error, onboarding, and cancelled startup inbox states truthfully', () => {
    // Empty resolved inbox
    const emptyH = createFakeHarness()
    emptyH.advance(30) // clock = 40
    emptyH.tracker.observeStartupInbox({ status: 'success', isFetching: false, hasRows: false })
    emptyH.advance(5) // clock = 45
    emptyH.flushNextPaint()
    expect(emptyH.timings.map((t) => t.name)).toEqual([
      'startup.renderer.firstInboxResolved',
      'startup.renderer.firstInboxPaint',
      'startup.renderer.firstInboxPaint.empty'
    ])
    expect(emptyH.counters['startup.renderer.firstInbox.empty']).toBe(1)

    // Error inbox: must NOT record firstInboxPaint
    const errH = createFakeHarness()
    // Retrying error still counts as loading
    expect(
      errH.tracker.observeStartupInbox({ status: 'error', isFetching: true, hasRows: false })
    ).toBeUndefined()
    errH.advance(50)
    errH.tracker.observeStartupInbox({ status: 'error', isFetching: false, hasRows: false })
    errH.advance(4)
    errH.flushNextPaint()
    expect(errH.timings.map((t) => t.name)).toEqual(['startup.renderer.firstInboxError'])
    expect(errH.counters['startup.renderer.firstInbox.error']).toBe(1)

    // Onboarding aborts startup inbox without emitting firstInboxPaint
    const onbH = createFakeHarness()
    onbH.tracker.observeStartupInbox({ status: 'success', isFetching: false, hasRows: true })
    onbH.tracker.abortStartupInbox('onboarding')
    onbH.flushNextPaint()
    expect(onbH.timings).toEqual([])
    expect(onbH.counters).toEqual({ 'startup.renderer.firstInbox.onboarding': 1 })
  })

  it('tracks cached, uncached, empty, error, cancelled, and StrictMode folder navigations', () => {
    const h = createFakeHarness()
    h.tracker.reset() // skip startup

    // 1) Uncached miss -> loading -> empty resolved
    const sentTarget = { accountId: null, mbox: 'sent' as const, folderId: null }
    const sentKey = folderTargetKey(null, 'sent', null)
    h.tracker.beginFolderNav(sentTarget)
    expect(
      h.tracker.observeFolderNav({
        targetKey: sentKey,
        status: 'pending',
        isFetching: true,
        hasRows: false
      })
    ).toBeUndefined()
    h.advance(35)
    h.tracker.observeFolderNav({
      targetKey: sentKey,
      status: 'success',
      isFetching: false,
      hasRows: false
    })
    h.advance(7)
    h.flushNextPaint()

    expect(h.timings).toEqual([
      { name: 'ui.folderNav.paint', ms: 42 },
      { name: 'ui.folderNav.paint.uncached', ms: 42 },
      { name: 'ui.folderNav.paint.empty', ms: 42 }
    ])

    // 2) Cached hit with StrictMode double-effect
    h.setCachedKeys([JSON.stringify(['threads', null, 'inbox', null])])
    const inboxTarget = { accountId: null, mbox: 'inbox' as const, folderId: null }
    const inboxKey = folderTargetKey(null, 'inbox', null)
    h.tracker.beginFolderNav(inboxTarget)
    h.advance(3)
    const cleanup = h.tracker.observeFolderNav({
      targetKey: inboxKey,
      status: 'success',
      isFetching: false,
      hasRows: true
    })
    cleanup!()
    h.tracker.observeFolderNav({
      targetKey: inboxKey,
      status: 'success',
      isFetching: false,
      hasRows: true
    })
    h.advance(4)
    h.flushNextPaint()
    // Rerender after completion does nothing
    h.tracker.observeFolderNav({
      targetKey: inboxKey,
      status: 'success',
      isFetching: false,
      hasRows: true
    })

    // 3) Rapid click cancellation: spam -> folder 99 before paint
    h.tracker.beginFolderNav({ accountId: null, mbox: 'spam', folderId: null })
    h.tracker.observeFolderNav({
      targetKey: folderTargetKey(null, 'spam', null),
      status: 'success',
      isFetching: false,
      hasRows: true
    })
    h.advance(2)
    h.tracker.beginFolderNav({ accountId: 1, mbox: 'inbox', folderId: 99 })
    // Settled error after retry
    expect(
      h.tracker.observeFolderNav({
        targetKey: folderTargetKey(1, 'inbox', 99),
        status: 'error',
        isFetching: true,
        hasRows: false
      })
    ).toBeUndefined()
    h.advance(18)
    h.tracker.observeFolderNav({
      targetKey: folderTargetKey(1, 'inbox', 99),
      status: 'error',
      isFetching: false,
      hasRows: false
    })
    h.advance(2)
    h.flushNextPaint()

    expect(h.timings.slice(3)).toEqual([
      { name: 'ui.folderNav.paint', ms: 7 },
      { name: 'ui.folderNav.paint.cached', ms: 7 },
      { name: 'ui.folderNav.error', ms: 20 }
    ])
    expect(h.counters).toEqual({
      'ui.folderNav.started': 4,
      'ui.folderNav.completed': 2,
      'ui.folderNav.cacheMiss': 1,
      'ui.folderNav.cacheHit': 1,
      'ui.folderNav.empty': 1,
      'ui.folderNav.cancelled': 1,
      'ui.folderNav.error': 1
    })
  })

  it('tracks cached (including SWR), uncached, empty, error, and cancelled thread opens', () => {
    const h = createFakeHarness()
    h.tracker.reset()

    // 1) Uncached thread open
    h.tracker.beginThreadOpen('secret-thread-key-alice@example.org')
    expect(
      h.tracker.observeThreadOpen({
        threadKey: 'secret-thread-key-alice@example.org',
        status: 'pending',
        isFetching: true,
        hasMessages: false
      })
    ).toBeUndefined()
    h.advance(25)
    h.tracker.observeThreadOpen({
      threadKey: 'secret-thread-key-alice@example.org',
      status: 'success',
      isFetching: false,
      hasMessages: true
    })
    h.advance(5)
    h.flushNextPaint()

    // 2) Stale-while-revalidate cache hit (status='success' while background isFetching=true)
    h.setCachedKeys([JSON.stringify(['thread', 'secret-thread-key-alice@example.org'])])
    h.tracker.beginThreadOpen('secret-thread-key-alice@example.org')
    h.advance(2)
    h.tracker.observeThreadOpen({
      threadKey: 'secret-thread-key-alice@example.org',
      status: 'success',
      isFetching: true,
      hasMessages: true
    })
    h.advance(3)
    h.flushNextPaint()
    // Background refetch completes later: must not double-record
    h.tracker.observeThreadOpen({
      threadKey: 'secret-thread-key-alice@example.org',
      status: 'success',
      isFetching: false,
      hasMessages: true
    })

    // 3) Cancellation when navigating to a folder mid-open
    h.tracker.beginThreadOpen('another-secret-thread')
    h.tracker.beginFolderNav({ accountId: null, mbox: 'sent', folderId: null })
    h.tracker.cancelFolderNav()

    expect(h.timings).toEqual([
      { name: 'ui.threadOpen.paint', ms: 30 },
      { name: 'ui.threadOpen.paint.uncached', ms: 30 },
      { name: 'ui.threadOpen.paint', ms: 5 },
      { name: 'ui.threadOpen.paint.cached', ms: 5 }
    ])
    expect(h.counters['ui.threadOpen.cancelled']).toBe(1)
    expect(h.counters['ui.threadOpen.cacheHit']).toBe(1)
    expect(h.counters['ui.threadOpen.cacheMiss']).toBe(1)
    // Privacy: secret thread keys never appear in timings or counters
    expect(JSON.stringify({ timings: h.timings, counters: h.counters })).not.toContain('secret')
    expect(JSON.stringify({ timings: h.timings, counters: h.counters })).not.toContain('alice')
  })
})

describe('Renderer diagnostics store, IPC contract, and export privacy', () => {
  beforeEach(() => {
    setRendererDiagnosticsEnabled(true)
    clearRendererDiagnostics()
  })

  afterEach(() => {
    setRendererDiagnosticsEnabled(true)
    clearRendererDiagnostics()
  })

  it('enforces fixed allowlists, bounds samples FIFO, respects disable and clear', () => {
    recordRendererTiming('ui.folderNav.paint.cached', 6.25, 1000)
    // Non-allowlisted names must be ignored
    recordRendererTiming('secret:alice@example.org' as RendererTimingName, 5, 1001)
    countRendererMetric('ui.folderNav.cacheHit', 1)
    countRendererMetric('folder:Confidential' as RendererCounterName, 1)

    for (let i = 0; i < MAX_RENDERER_SAMPLES + 25; i++) {
      recordRendererTiming('ui.threadOpen.paint.cached', i + 1, 2000 + i)
    }

    const snap = rendererDiagnostics()
    expect(snap.clockScope).toBe(RENDERER_CLOCK_SCOPE)
    expect(snap.samples).toHaveLength(MAX_RENDERER_SAMPLES)
    expect(snap.samples[0].ms).toBe(26) // earliest retained after FIFO eviction
    expect(snap.samples.at(-1)?.ms).toBe(MAX_RENDERER_SAMPLES + 25)
    expect(JSON.stringify(snap)).not.toContain('alice@example.org')
    expect(JSON.stringify(snap)).not.toContain('Confidential')

    // Passes strict IPC contract validation
    expect(() => invokeContract['diagnostics:reportRenderer'].input.parse(snap)).not.toThrow()
    expect(() =>
      invokeContract['diagnostics:export'].input.parse({ renderer: snap, withBenchmark: false })
    ).not.toThrow()

    // Disable stops all recording
    setRendererDiagnosticsEnabled(false)
    clearRendererDiagnostics()
    recordInvoke('threads:list', 10)
    recordRendererTiming('ui.folderNav.paint', 10)
    countRendererMetric('ui.folderNav.started')
    const offSnap = rendererDiagnostics()
    expect(offSnap.ipc).toEqual([])
    expect(offSnap.timings).toEqual([])
    expect(offSnap.counters).toEqual({})
    expect(offSnap.samples).toEqual([])
  })

  it('rejects non-allowlisted names and arbitrary payloads in IPC contract', () => {
    const valid = rendererDiagnostics()
    expect(() =>
      invokeContract['diagnostics:reportRenderer'].input.parse({
        ...valid,
        timings: [
          {
            name: 'user@example.org',
            count: 1,
            totalMs: 1,
            meanMs: 1,
            maxMs: 1,
            p50Ms: 1,
            p95Ms: 1,
            p99Ms: 1
          }
        ]
      })
    ).toThrow()

    expect(() =>
      invokeContract['diagnostics:reportRenderer'].input.parse({
        ...valid,
        counters: { 'secret.thread.key': 1 }
      })
    ).toThrow()

    expect(() =>
      invokeContract['diagnostics:reportRenderer'].input.parse({
        ...valid,
        samples: [{ name: 'not.allowed', ms: 1, at: 1 }]
      })
    ).toThrow()

    expect(() => pushContract['diagnostics:request'].parse({ action: 'collect' })).not.toThrow()
    expect(() => pushContract['diagnostics:request'].parse({ action: 'reset' })).not.toThrow()
    expect(() => pushContract['diagnostics:request'].parse({ action: 'exec' })).toThrow()
  })

  it('exports stored renderer snapshot in bundle and clears it on reset', async () => {
    const db = createTestDb()
    const dir = mkdtempSync(join(tmpdir(), 'noctua-diag-fg-'))
    try {
      metrics.reset()
      metrics.enabled = true
      const service = new DiagnosticsService()
      service.init({ db, dbPath: null, dir, appInfo: () => ({ appVersion: '0.0.0-test' }) })

      recordRendererTiming('startup.renderer.boot', 12.3, 1000)
      recordRendererTiming('startup.renderer.firstInboxPaint', 88.5, 1076)
      countRendererMetric('startup.renderer.firstInbox.rows')
      service.setRendererSnapshot(rendererDiagnostics())

      const entries = await service.bundle(null, false)
      const rendererEntry = entries.find((e) => e.name === 'renderer.json')
      expect(rendererEntry).toBeDefined()
      const parsed = JSON.parse(rendererEntry!.data.toString())
      expect(parsed.clockScope).toBe(RENDERER_CLOCK_SCOPE)
      expect(parsed.timings.map((t: { name: string }) => t.name)).toContain(
        'startup.renderer.firstInboxPaint'
      )
      expect(parsed.samples).toHaveLength(2)

      service.clear()
      expect(service.getRendererSnapshot()).toBeNull()
      const afterClear = await service.bundle(null, false)
      expect(afterClear.find((e) => e.name === 'renderer.json')).toBeUndefined()
      service.stop()
    } finally {
      closeTestDb(db)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('wires real usePaper entry points to foregroundPerf, handles no-ops and cancellations, and keeps identifiers private', async () => {
    // Without requestAnimationFrame (Node) the paint callback is a setTimeout(0)
    // queued before this one, and timers of equal delay run in order: no slack needed
    const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
    const cached = new Set<string>([
      JSON.stringify(['threads', 2, 'sent', 42]),
      JSON.stringify(['thread', 'private-thread-subject@example.org'])
    ])
    registerQueryCacheProbe((queryKey) => cached.has(JSON.stringify(queryKey)))
    usePaper.setState({
      view: 'inbox',
      mbox: 'inbox',
      filter: null,
      folderId: null,
      selThreadKey: null,
      showList: true,
      onboarding: false
    })
    clearRendererDiagnostics()

    try {
      // 1) Cached openFolder through real usePaper action
      usePaper.getState().openFolder({ accountId: 2, mbox: 'sent', folderId: 42 })
      expect(foregroundPerf.activeFolderNavId()).toBeGreaterThan(0)
      foregroundPerf.observeFolderNav({
        targetKey: folderTargetKey(2, 'sent', 42),
        status: 'success',
        isFetching: false,
        hasRows: true
      })
      await tick()

      // Clicking the already-active folder in inbox is a no-op
      usePaper.getState().openFolder({ accountId: 2, mbox: 'sent', folderId: 42 })
      expect(foregroundPerf.activeFolderNavId()).toBe(0)

      // 2) Cached thread open through real setSelThreadKey
      usePaper.getState().setSelThreadKey('private-thread-subject@example.org')
      expect(foregroundPerf.activeThreadOpenId()).toBeGreaterThan(0)
      foregroundPerf.observeThreadOpen({
        threadKey: 'private-thread-subject@example.org',
        status: 'success',
        isFetching: false,
        hasMessages: true
      })
      await tick()

      // Selecting the already-selected thread in inbox is a no-op
      usePaper.getState().setSelThreadKey('private-thread-subject@example.org')
      expect(foregroundPerf.activeThreadOpenId()).toBe(0)

      // 3) Switching view away from inbox cancels in-flight thread open
      usePaper.getState().setSelThreadKey('another-private-thread')
      expect(foregroundPerf.activeThreadOpenId()).toBeGreaterThan(0)
      usePaper.getState().setView('settings')
      expect(foregroundPerf.activeThreadOpenId()).toBe(0)

      const snap = rendererDiagnostics()
      expect(snap.counters['ui.folderNav.cacheHit']).toBe(1)
      expect(snap.counters['ui.threadOpen.cacheHit']).toBe(1)
      expect(snap.counters['ui.threadOpen.cancelled']).toBe(1)
      expect(snap.timings.map((t) => t.name)).toEqual(
        expect.arrayContaining([
          'ui.folderNav.paint',
          'ui.folderNav.paint.cached',
          'ui.threadOpen.paint',
          'ui.threadOpen.paint.cached'
        ])
      )
      expect(() => invokeContract['diagnostics:reportRenderer'].input.parse(snap)).not.toThrow()
      expect(JSON.stringify(snap)).not.toContain('private-thread')
      expect(JSON.stringify(snap)).not.toContain('example.org')
    } finally {
      registerQueryCacheProbe(null)
      clearRendererDiagnostics()
      usePaper.setState({
        view: 'inbox',
        mbox: 'inbox',
        filter: null,
        folderId: null,
        selThreadKey: null,
        showList: true,
        onboarding: false
      })
    }
  })

  it('enforces scrubbed NOCTUA_* env, exact scratch userData path, demo mode, and mock keychain before openDb', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'noctua-smoke-guard-'))
    const other = mkdtempSync(join(tmpdir(), 'noctua-smoke-other-'))
    try {
      const scrubbed = buildScrubbedSmokeEnv(
        {
          PATH: '/usr/bin',
          NOCTUA_SEED_GMAIL_USER: 'real@gmail.com',
          NOCTUA_SEED_GMAIL_PASS: 'app-password',
          NOCTUA_SEED_OPENROUTER_KEY: 'sk-real',
          NOCTUA_TEST_SELF_SEND: '1',
          ELECTRON_RENDERER_URL: 'http://localhost:5173'
        },
        {
          NOCTUA_DEV: '1',
          NOCTUA_DEMO_SEED: '1',
          NOCTUA_PERF_SMOKE: '1',
          NOCTUA_PERF_SMOKE_USER_DATA_DIR: scratch
        }
      )
      expect(scrubbed.PATH).toBe('/usr/bin')
      expect(scrubbed.NOCTUA_SEED_GMAIL_USER).toBeUndefined()
      expect(scrubbed.NOCTUA_SEED_GMAIL_PASS).toBeUndefined()
      expect(scrubbed.NOCTUA_SEED_OPENROUTER_KEY).toBeUndefined()
      expect(scrubbed.NOCTUA_TEST_SELF_SEND).toBeUndefined()
      expect(scrubbed.ELECTRON_RENDERER_URL).toBeUndefined()

      expect(() =>
        assertPerfSmokeIsolation({
          env: scrubbed,
          actualUserDataDir: scratch,
          platform: 'darwin',
          hasMockKeychain: true
        })
      ).not.toThrow()

      // Mismatched userData path must fail before openDb/Keychain
      expect(() =>
        assertPerfSmokeIsolation({
          env: scrubbed,
          actualUserDataDir: other,
          platform: 'darwin',
          hasMockKeychain: true
        })
      ).toThrow(/userData mismatch/)

      // Any leaked NOCTUA_* var must fail
      expect(() =>
        assertPerfSmokeIsolation({
          env: { ...scrubbed, NOCTUA_SEED_GMAIL_USER: 'real@gmail.com' },
          actualUserDataDir: scratch,
          platform: 'darwin',
          hasMockKeychain: true
        })
      ).toThrow(/NOCTUA_SEED_GMAIL_USER/)

      // Missing demo seed must fail
      expect(() =>
        assertPerfSmokeIsolation({
          env: { ...scrubbed, NOCTUA_DEMO_SEED: '0' },
          actualUserDataDir: scratch,
          platform: 'darwin',
          hasMockKeychain: true
        })
      ).toThrow(/NOCTUA_DEMO_SEED=1/)

      // macOS without --use-mock-keychain must fail
      expect(() =>
        assertPerfSmokeIsolation({
          env: scrubbed,
          actualUserDataDir: scratch,
          platform: 'darwin',
          hasMockKeychain: false
        })
      ).toThrow(/use-mock-keychain/)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
      rmSync(other, { recursive: true, force: true })
    }
  })
})
