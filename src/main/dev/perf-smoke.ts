import { writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { app, type BrowserWindow } from 'electron'
import type { PushChannel, PushPayload } from '@shared/ipc-contract'
import { diagnostics, type RendererDiagnostics } from '../diagnostics/service'
import { metrics, type MetricsSnapshot } from '../diagnostics/metrics'
import { ProcessSampler } from '../diagnostics/sampler'
import { DEMO_EMAIL } from './demo-seed'
import { createUiDriver } from './ui-drive'

type PushFn = <C extends PushChannel>(channel: C, payload: PushPayload<C>) => void

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * Synthetic post-start recovery window (S1): after the first actionable inbox
 * paint is observable, hold the app idle and sample the main process once per
 * second for `NOCTUA_PERF_SMOKE_RECOVERY_MS` (default 90 s, i.e. the 0–90 s
 * window from the architecture report) with the *landed* ProcessSampler
 * (event-loop delay, CPU, RSS, SQL/IPC load) — no synthetic input, so the
 * window is comparable between builds.
 */
const RECOVERY_WINDOW_MS = Math.max(
  0,
  Math.min(180_000, Number(process.env.NOCTUA_PERF_SMOKE_RECOVERY_MS ?? 90_000))
)
const RECOVERY_SAMPLE_INTERVAL_MS = 1_000

type NumericSummary = { count: number; medianMs: number; maxMs: number; meanMs: number }

interface SampleStats {
  count: number
  p50Ms: number
  p95Ms: number
  maxMs: number
  meanMs: number
}

/** Exact p50/p95 over the recorded samples (not histogram bucket bounds). */
function stats(values: number[]): SampleStats {
  if (values.length === 0) return { count: 0, p50Ms: 0, p95Ms: 0, maxMs: 0, meanMs: 0 }
  const sorted = [...values].sort((a, b) => a - b)
  const at = (q: number): number => {
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))
    return sorted[index]
  }
  const round = (v: number): number => Math.round(v * 100) / 100
  return {
    count: sorted.length,
    p50Ms: round(at(0.5)),
    p95Ms: round(at(0.95)),
    maxMs: round(sorted[sorted.length - 1]),
    meanMs: round(sorted.reduce((a, b) => a + b, 0) / sorted.length)
  }
}

/** Renderer-side probe sample (src/renderer/src/lib/render-probe.ts). */
interface ProbeInteractionSample {
  name: 'key' | 'pointer' | 'wheel' | 'compose'
  ms: number
  renders: Record<string, number>
  at: number
}

interface ProbeSnapshot {
  renders: Record<string, number>
  interactions: ProbeInteractionSample[]
  frames: Array<{ ms: number; at: number }>
  longTasks: { count: number; totalMs: number; maxMs: number }
}

interface PhaseReport {
  phase: string
  wallMs: number
  interactions: Record<string, SampleStats>
  /** Renders of each measured subtree caused by this phase's interactions. */
  renders: Record<string, number>
  frames: SampleStats
  longTasks: { count: number; totalMs: number; maxMs: number }
  samples: Record<string, number[]>
}

function summarize(values: number[]): NumericSummary {
  if (values.length === 0) return { count: 0, medianMs: 0, maxMs: 0, meanMs: 0 }
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
  const round = (v: number): number => Math.round(v * 100) / 100
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length
  return {
    count: sorted.length,
    medianMs: round(median),
    maxMs: round(sorted[sorted.length - 1]),
    meanMs: round(mean)
  }
}

/**
 * Dev-only (NOCTUA_DEV=1 NOCTUA_DEMO_SEED=1 NOCTUA_PERF_SMOKE=1):
 * Isolated foreground observability smoke run against synthetic demo data in a
 * throwaway userData profile. Drives real UI entry points via mouse clicks,
 * verifies startup + cached/uncached folder navigation + thread open timings,
 * checks privacy & export bundle, and verifies metric reset end-to-end.
 *
 * Phase order is fixed so before/after builds are matched:
 *  1. wait for the first actionable inbox paint (rows)
 *  2. idle recovery window (0–90 s), sampled once per second, no input
 *  3. foreground folder tab / thread row clicks (uncached + cached + rapid)
 *  4. privacy + reset verification
 */
export function runPerfSmoke(getWin: () => BrowserWindow | null, push: PushFn): void {
  if (process.env.NOCTUA_PERF_SMOKE_CONTENTION === '1') {
    // Integrated foreground + background contention run (dev-only): one isolated
    // launch per scenario, same action script, background replay per scenario
    // (see src/main/dev/foreground-contention.ts and scripts/perf-contention.mjs).
    void import('./foreground-contention').then(({ runForegroundContention }) =>
      runForegroundContention(getWin, push)
    )
    return
  }

  // Shared synthetic input driver (ui-drive.ts): real Chromium input events.
  const { js, clickSelector, waitFor, sendKey, wheelOverList, listScrollTop } = createUiDriver(getWin)

  const collectRenderer = async (): Promise<RendererDiagnostics> => {
    diagnostics.setRendererSnapshot(null)
    push('diagnostics:request', { action: 'collect' })
    await waitFor(
      'renderer diagnostics snapshot',
      async () => diagnostics.getRendererSnapshot() !== null
    )
    return diagnostics.getRendererSnapshot()!
  }

  void (async () => {
    try {
      await waitFor('main window with initial inbox rows', async () => {
        const rows = await js<number>('document.querySelectorAll(".list-row").length')
        return (rows ?? 0) > 0
      })
      // A hidden or occluded page has rAF callbacks and scroll events deferred by
      // Chromium, which would silence both the app's paint measurement and the
      // render probe. Measurement runs therefore never throttle the background.
      {
        const w = getWin()
        if (w && !w.isDestroyed()) w.webContents.setBackgroundThrottling(false)
      }
      // Allow post-paint callbacks and initial auto-selected thread to settle
      await wait(400)

      // --- Phase 2: synthetic post-start recovery window (no input) ----------
      const recoveryAnchorEpoch = Date.now()
      const recoveryAnchorPerf = performance.now()
      const sampler = new ProcessSampler(() => app.getAppMetrics())
      const recoverySamples: Array<Record<string, number | null>> = []
      const sampleOnce = (): void => {
        const s = sampler.sample()
        recoverySamples.push({
          tMs: Math.round(performance.now() - recoveryAnchorPerf),
          loopP50Ms: s.loopP50Ms,
          loopP99Ms: s.loopP99Ms,
          loopMaxMs: s.loopMaxMs,
          mainCpuPct: s.mainCpuPct,
          rendererCpuPct: s.rendererCpuPct,
          appCpuPct: s.appCpuPct,
          rssMb: s.rssMb,
          sqlCalls: s.sqlCalls,
          sqlMs: s.sqlMs,
          ipcCalls: s.ipcCalls,
          ipcMs: s.ipcMs
        })
      }
      sampleOnce()
      const recoveryDeadline = Date.now() + RECOVERY_WINDOW_MS
      while (Date.now() + RECOVERY_SAMPLE_INTERVAL_MS <= recoveryDeadline) {
        await wait(RECOVERY_SAMPLE_INTERVAL_MS)
        sampleOnce()
      }

      // --- Renderer probe: React render counts, interaction -> paint, frames --
      // The window must be frontmost before measuring: an occluded page has its
      // rAF callbacks and scroll events deferred, which would silence the probe
      // (and the app) rather than measure it.
      const measurementWindow = getWin()
      if (measurementWindow && !measurementWindow.isDestroyed()) {
        measurementWindow.show()
        measurementWindow.focus()
        measurementWindow.moveTop()
      }
      app.focus({ steal: true })
      await wait(400)
      await js('document.dispatchEvent(new CustomEvent("noctua:probe-enable")); true')
      const probeActive = await js<boolean>(
        'Boolean(window.__noctuaProbe && window.__noctuaProbe.isActive())'
      )
      if (!probeActive) throw new Error('renderer render probe did not activate')

      const probeSnapshot = async (): Promise<ProbeSnapshot | null> =>
        js<ProbeSnapshot | null>('window.__noctuaProbe ? window.__noctuaProbe.snapshot() : null')
      const probeReset = async (): Promise<void> => {
        await js('window.__noctuaProbe && window.__noctuaProbe.reset(); true')
      }
      const frameWindow = async (open: boolean): Promise<void> => {
        await js(
          `window.__noctuaProbe && window.__noctuaProbe.${open ? 'startFrames' : 'stopFrames'}(); true`
        )
      }

      const summarizePhase = (
        phase: string,
        snapshot: ProbeSnapshot | null,
        wallMs: number
      ): PhaseReport => {
        const interactions: Record<string, SampleStats> = {}
        const samples: Record<string, number[]> = {}
        const renders: Record<string, number> = {}
        for (const sample of snapshot?.interactions ?? []) {
          ;(samples[sample.name] ??= []).push(sample.ms)
          for (const [name, count] of Object.entries(sample.renders ?? {})) {
            renders[name] = (renders[name] ?? 0) + count
          }
        }
        for (const [name, values] of Object.entries(samples)) interactions[name] = stats(values)
        return {
          phase,
          wallMs,
          interactions,
          renders,
          frames: stats((snapshot?.frames ?? []).map((f) => f.ms)),
          longTasks: snapshot?.longTasks ?? { count: 0, totalMs: 0, maxMs: 0 },
          samples
        }
      }

      const phases: PhaseReport[] = []
      const runPhase = async (name: string, fn: () => Promise<void>): Promise<void> => {
        const w = getWin()
        if (w && !w.isDestroyed()) {
          w.focus()
          w.moveTop()
        }
        await probeReset()
        const startedAt = Date.now()
        await fn()
        const snapshot = await probeSnapshot()
        phases.push(summarizePhase(name, snapshot, Date.now() - startedAt))
      }

      // --- Phase 3: foreground folder switch + thread open (mouse) ----------
      await runPhase('folderSwitch', async () => {
        // Mailbox tabs order: 0=Inbox, 1=Sent, 2=Spam
        for (const tabIndex of [1, 0, 1, 2, 0]) {
          const ok = await clickSelector('.mailbox-tab', tabIndex)
          if (!ok) throw new Error(`Failed to click .mailbox-tab[${tabIndex}]`)
          await wait(250)
        }
      })

      await runPhase('threadOpen', async () => {
        for (const rowIndex of [1, 2, 1, 0]) {
          const ok = await clickSelector('.list-row', rowIndex)
          if (!ok) throw new Error(`Failed to click .list-row[${rowIndex}]`)
          await wait(250)
        }
        // Rapid click cancellation check: click row 2 then immediately click row 3
        const okA = await clickSelector('.list-row', 2)
        const okB = await clickSelector('.list-row', 3)
        if (!okA || !okB) throw new Error('Failed rapid click cancellation sequence')
        await wait(300)
      })

      // --- Phase 4: keyboard roving selection (j/k) -------------------------
      await runPhase('keyboard', async () => {
        for (let i = 0; i < 10; i++) await sendKey('j', 70)
        for (let i = 0; i < 4; i++) await sendKey('k', 70)
        // Roving selection must keep working past the first window: walk far
        // enough down that a virtualized list has to scroll to the selected row.
        for (let i = 0; i < 24; i++) await sendKey('j', 45)
        await wait(150)
        const visible = await js<{
          selected: boolean
          inViewport: boolean
          renderedRows: number
          scrollTop: number
        } | null>(`(() => {
          const scroller = document.querySelector('[data-mail-list-scroll]')
          const row = document.querySelector('.list-row[data-selected="true"]')
          const s = scroller ? scroller.getBoundingClientRect() : null
          const r = row ? row.getBoundingClientRect() : null
          return {
            selected: Boolean(row),
            inViewport: Boolean(s && r && r.top >= s.top - 1 && r.bottom <= s.bottom + 1),
            renderedRows: document.querySelectorAll('.list-row').length,
            scrollTop: scroller ? Math.round(scroller.scrollTop) : -1
          }
        })()`)
        if (!visible?.selected) {
          const windowInfo = await js<Record<string, unknown>>(`(() => {
            const dbg = window.__noctuaVirtual ? window.__noctuaVirtual() : null
            const positions = [...document.querySelectorAll('[role="listitem"]')].map((el) => Number(el.getAttribute('aria-posinset')))
            return {
              virtualizer: dbg,
              firstPos: Math.min(...positions),
              lastPos: Math.max(...positions),
              listRows: document.querySelectorAll('.list-row').length,
              scrollHeight: document.querySelector('[data-mail-list-scroll]')?.scrollHeight ?? -1
            }
          })()`)
          throw new Error(
            `keyboard roving lost the selected row (renderedRows=${visible?.renderedRows}, scrollTop=${visible?.scrollTop}, ${JSON.stringify(windowInfo)})`
          )
        }
        if (!visible.inViewport) {
          throw new Error('scroll-to-selected did not reach the row')
        }
      })

      // --- Phase 5: list scroll (variable row heights) ----------------------
      const scrollDiagnostics = await js<Record<string, number | string | null>>(`(() => {
        const scroller = document.querySelector('[data-mail-list-scroll]')
        const row = document.querySelector('.list-row')
        const r = scroller && scroller.getBoundingClientRect()
        const hit = r ? document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)) : null
        return {
          scrollHeight: scroller ? scroller.scrollHeight : 0,
          clientHeight: scroller ? scroller.clientHeight : 0,
          scrollTop: scroller ? scroller.scrollTop : 0,
          renderedRows: document.querySelectorAll('.list-row').length,
          rowHeightHint: row ? Math.round(row.getBoundingClientRect().height * 10) / 10 : 0,
          hitTag: hit ? hit.tagName : null,
          hitClass: hit ? String(hit.className) : null,
          devicePixelRatio: window.devicePixelRatio,
          innerHeight: window.innerHeight
        }
      })()`)
      await runPhase('scroll', async () => {
        const viewport = await js<{ scrollHeight: number; clientHeight: number } | null>(`(() => {
          const scroller = document.querySelector('[data-mail-list-scroll]')
          return scroller ? { scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight } : null
        })()`)
        if (!viewport || viewport.scrollHeight <= viewport.clientHeight) {
          // Short mailbox: nothing to scroll, the phase has no data.
          return
        }
        await frameWindow(true)
        const before = await listScrollTop()
        for (let i = 0; i < 14; i++) {
          if (!(await wheelOverList(220))) throw new Error('Could not wheel over the list')
          await wait(30)
        }
        await wait(220)
        const afterWheel = await listScrollTop()
        if (afterWheel <= before) {
          // Synthetic wheel input was swallowed: fall back to a real scrollTop
          // sequence so the phase still measures scroll rendering work.
          for (let i = 0; i < 14; i++) {
            await js(
              '(() => { const el = document.querySelector("[data-mail-list-scroll]"); if (el) el.scrollTop += 220; return true })()'
            )
            await wait(30)
          }
          await wait(220)
        }
        const after = await listScrollTop()
        if (!(after > before)) {
          throw new Error(`List did not scroll (scrollTop ${before} -> ${after})`)
        }
        await frameWindow(false)
      })

      // --- Phase 6: compose typing (keystrokes while the composer holds text)
      const composePhase = async (): Promise<void> => {
        const composerFocused = async (): Promise<boolean> =>
          (await js<boolean>(
            `document.activeElement !== null && (document.activeElement.closest('.mail-composer') !== null || document.activeElement.isContentEditable)`
          )) ?? false
        // The reply composer needs a loaded thread; on a slow start the first
        // 'r' can arrive before the thread resolved, so try again a few times.
        let focused = false
        for (let attempt = 0; attempt < 4 && !focused; attempt++) {
          await sendKey('r', 400)
          focused = await composerFocused()
        }
        if (!focused) {
          // No composer (nothing selected to reply to): the phase has no data.
          return
        }
        await frameWindow(true)
        // Only letters without a list shortcut, so a lost focus can never file
        // or reply to a thread while this phase measures typing latency.
        for (const char of 'wyb cusp mfgh qs') await sendKey(char, 65)
        await frameWindow(false)
        const typed = await js<number>(
          `(() => { const el = document.querySelector('.mail-composer [contenteditable="true"]'); return (el && el.textContent ? el.textContent.length : 0) })()`
        )
        if ((typed ?? 0) < 8) throw new Error(`Composer did not receive typed text (${typed})`)
      }

      // --- Phase 7: invalidation burst while the user keeps navigating -------
      // 60 change events + 20 AI annotations arrive while j/k is pressed: the
      // coalescer must keep this to a couple of list refetches per burst.
      const burstStartedCalls = metrics.snapshot()
      await runPhase('burst', async () => {
        await frameWindow(true)
        for (let i = 0; i < 60; i++) {
          push('messages:changed', {
            accountId: 1,
            folderId: null,
            threadKeys: [`perf-burst-${i}`]
          })
          if (i % 3 === 0) push('ai:annotated', { messageIds: [i + 1] })
          if (i % 3 === 0) await sendKey('j', 20)
          await wait(16)
        }
        await wait(1200)
        await frameWindow(false)
      })
      const burstEndedCalls = metrics.snapshot()
      const callsFor = (snapshot: MetricsSnapshot, name: string): number =>
        snapshot.timings.find((t) => t.name === name)?.count ?? 0
      const burstInvalidation = {
        messagesChangedEvents: 60,
        aiAnnotatedEvents: 20,
        threadsListRefetches:
          callsFor(burstEndedCalls, 'ipc.threads:list') -
          callsFor(burstStartedCalls, 'ipc.threads:list'),
        mboxCountsRefetches:
          callsFor(burstEndedCalls, 'ipc.threads:mboxCounts') -
          callsFor(burstStartedCalls, 'ipc.threads:mboxCounts'),
        foldersRefetches:
          callsFor(burstEndedCalls, 'ipc.folders:list') -
          callsFor(burstStartedCalls, 'ipc.folders:list'),
        tasksListRefetches:
          callsFor(burstEndedCalls, 'ipc.tasks:list') -
          callsFor(burstStartedCalls, 'ipc.tasks:list')
      }

      await runPhase('compose', composePhase)

      const renderer = await collectRenderer()
      const mainSnap: MetricsSnapshot = metrics.snapshot()
      // Always-on performance budgets: the same aggregate the Leistungsdiagnose
      // shows (p95/p99 per budget, ranked breakdown, launch class), captured from
      // this run's real startup and real folder/thread clicks.
      const budgetReport = diagnostics.status().budgets
      const bundleEntries = await diagnostics.bundle(renderer, false)

      // Privacy verification on exported diagnostics bundle
      const exportedText = bundleEntries.map((e) => e.data.toString()).join('\n')
      for (const forbidden of [DEMO_EMAIL, 'acme-corp.example', 'Nora Brandt']) {
        if (exportedText.includes(forbidden)) {
          throw new Error(`Privacy regression: exported diagnostics contained "${forbidden}"`)
        }
      }

      // Verify reset works cleanly across main + renderer
      push('diagnostics:request', { action: 'reset' })
      diagnostics.clear()
      await wait(150)
      const afterResetRenderer = await collectRenderer()
      const afterResetMain = metrics.snapshot()
      const resetClean =
        afterResetMain.timings.filter((t) => t.name.startsWith('startup.')).length === 0 &&
        (afterResetRenderer.timings?.length ?? 0) === 0 &&
        (afterResetRenderer.samples?.length ?? 0) === 0

      const loopMax = summarize(
        recoverySamples.map((s) => Number(s.loopMaxMs ?? 0)).filter((v) => Number.isFinite(v))
      )
      const loopP99 = summarize(
        recoverySamples.map((s) => Number(s.loopP99Ms ?? 0)).filter((v) => Number.isFinite(v))
      )
      const mainCpu = summarize(
        recoverySamples.map((s) => Number(s.mainCpuPct ?? 0)).filter((v) => Number.isFinite(v))
      )
      const sumOf = (key: string): number =>
        Math.round(recoverySamples.reduce((acc, s) => acc + Number(s[key] ?? 0), 0))

      const summary = {
        ok: resetClean,
        env: {
          recoveryWindowMs: RECOVERY_WINDOW_MS,
          recoverySampleIntervalMs: RECOVERY_SAMPLE_INTERVAL_MS,
          startupWorkloadMs: Number(process.env.NOCTUA_PERF_STARTUP_WORKLOAD_MS ?? 0),
          demoSeed: process.env.NOCTUA_DEMO_SEED === '1',
          demoLocalOnly: process.env.NOCTUA_DEMO_LOCAL_ONLY === '1'
        },
        boundaries: {
          mainClockScope: 'main-monotonic-ms',
          rendererClockScope: renderer.clockScope,
          note: 'Main and renderer clocks are process-local monotonic performance.now() clocks and are never subtracted across processes. readyToShow is not firstInboxPaint. recovery.tMs is ms since the first actionable inbox paint became observable in the main process.'
        },
        mainStartupTimings: mainSnap.timings.filter((t) => t.name.startsWith('startup.')),
        mainBackgroundTimings: mainSnap.timings.filter((t) =>
          t.name.startsWith('startup.background.')
        ),
        mainIpcTimings: mainSnap.timings.filter((t) => t.name.startsWith('ipc.')),
        mainCounters: mainSnap.counters,
        mainGauges: mainSnap.gauges,
        rendererTimings: renderer.timings ?? [],
        rendererCounters: renderer.counters ?? {},
        rendererSampleCount: renderer.samples?.length ?? 0,
        // Exact numeric samples (bounded ring buffer) so p50/p95 can be scored
        // from samples instead of histogram bucket bounds.
        rendererSamples: renderer.samples ?? [],
        rendererLongTasks: renderer.longTasks,
        // React commit / interaction / frame profile per fixed phase, from the
        // renderer render probe (render counts + trigger -> committed paint).
        phases,
        scrollDiagnostics,
        probeDebug: await js<Record<string, unknown>>(`(() => {
          const s = window.__noctuaProbeState
          return {
            hasState: Boolean(s),
            active: s ? s.active : null,
            installed: s ? s.installed : null,
            renderKeys: s ? Object.keys(s.renders) : null,
            interactions: s ? s.interactions.length : null,
            hasGlobal: Boolean(window.__noctuaProbe),
            rows: document.querySelectorAll('.list-row').length
          }
        })()`),
        burstInvalidation,
        phaseOrder: phases.map((p) => p.phase),
        probe: {
          clock: 'renderer-monotonic-ms',
          note: 'interactions[name].p50Ms/p95Ms are trigger -> committed paint inside the renderer. renders[name] counts React renders of that subtree during the phase (row = every visible list row rendered). frames = rAF-to-rAF deltas while a frame window was open.'
        },
        recovery: {
          windowMs: RECOVERY_WINDOW_MS,
          anchorEpochMs: recoveryAnchorEpoch,
          anchorPerfMs: Math.round(recoveryAnchorPerf * 100) / 100,
          sampleCount: recoverySamples.length,
          mainLoopMaxMs: loopMax,
          mainLoopP99Ms: loopP99,
          mainCpuPct: mainCpu,
          totals: {
            sqlCalls: sumOf('sqlCalls'),
            sqlMs: sumOf('sqlMs'),
            ipcCalls: sumOf('ipcCalls'),
            ipcMs: sumOf('ipcMs')
          },
          samples: recoverySamples
        },
        bundleFiles: bundleEntries.map((e) => e.name),
        performanceBudgets: budgetReport,
        resetClean
      }

      const json = JSON.stringify(summary, null, 2)
      if (process.env.NOCTUA_PERF_SMOKE_OUT) {
        writeFileSync(process.env.NOCTUA_PERF_SMOKE_OUT, json, { mode: 0o600 })
      }
      console.log(`[perf-smoke] RESULT ${json}`)
      if (!resetClean) throw new Error('Reset verification failed')
      app.exit(0)
    } catch (error) {
      console.error('[perf-smoke] FAILED:', error)
      app.exit(1)
    }
  })()
}
