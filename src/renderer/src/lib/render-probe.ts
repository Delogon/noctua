import { defaultAfterNextPaint } from './foreground-perf'

// React commit & interaction probe for the isolated synthetic foreground harness
// (scripts/perf-smoke.mjs / src/main/dev/perf-smoke.ts).
//
// Inert until the harness enables it from the main process via
// `document.dispatchEvent(new CustomEvent('noctua:probe-enable'))`, which means:
// - production users pay one property read per counted render and nothing else,
// - no debug global exists before a measurement run asks for it.
//
// What it measures (all process-local, monotonic performance.now() ms):
// - `renders`: how often the mail list, its rows and the open sheet actually
//   re-rendered (React render phase). This is the only way to see *wasted*
//   re-renders: React skips identical DOM writes, so the DOM shows nothing.
// - `interactions`: trigger (keydown/pointerdown/wheel) -> committed paint,
//   together with the render counts that interaction caused.
// - `frames`: rAF-to-rAF deltas while the harness has a frame window open,
//   which is what dropped frames look like from inside the renderer.
//
// Privacy: fixed names and numbers only. No thread keys, subjects, addresses,
// folder names or any other identifier ever enters this module.
//
// The state lives on `window` on purpose: the harness reads it from another
// world/entry, so a single shared object keeps "enabled" and "counted" one
// source of truth instead of per-bundle module state.

export type ProbeRenderName = 'list' | 'row' | 'sheet' | 'rail'
export type ProbeInteractionName = 'key' | 'pointer' | 'wheel' | 'compose'

export interface ProbeInteractionSample {
  name: ProbeInteractionName
  /** Trigger -> committed paint, renderer monotonic ms. */
  ms: number
  /** Renders of each counted subtree caused by this interaction. */
  renders: Partial<Record<ProbeRenderName, number>>
  at: number
}

export interface ProbeFrameSample {
  /** rAF-to-rAF delta in ms (≈ frame budget used by the renderer). */
  ms: number
  at: number
}

export interface ProbeLongTasks {
  count: number
  totalMs: number
  maxMs: number
}

export interface ProbeSnapshot {
  renders: Partial<Record<ProbeRenderName, number>>
  interactions: ProbeInteractionSample[]
  frames: ProbeFrameSample[]
  longTasks: ProbeLongTasks
}

interface ProbeState extends ProbeSnapshot {
  active: boolean
  installed: boolean
  frameLoop: number | null
  frameLast: number
}

const STATE_KEY = '__noctuaProbeState'
const GLOBAL_KEY = '__noctuaProbe'
const MAX_SAMPLES = 2000

const round = (value: number): number => Math.round(value * 100) / 100

function state(): ProbeState | null {
  if (typeof window === 'undefined') return null
  const holder = window as unknown as Record<string, ProbeState | undefined>
  let current = holder[STATE_KEY]
  if (!current) {
    current = {
      active: false,
      installed: false,
      frameLoop: null,
      frameLast: 0,
      renders: {},
      interactions: [],
      frames: [],
      longTasks: { count: 0, totalMs: 0, maxMs: 0 }
    }
    holder[STATE_KEY] = current
  }
  return current
}

function pushBounded<T>(list: T[], item: T): void {
  list.push(item)
  if (list.length > MAX_SAMPLES) list.splice(0, list.length - MAX_SAMPLES)
}

/**
 * Counts one render of a measured subtree. Cheap and inert when the probe is off
 * (a property read), so it can stay in the rendered tree.
 */
export function probeRender(name: ProbeRenderName): void {
  const current = state()
  if (!current || !current.active) return
  current.renders[name] = (current.renders[name] ?? 0) + 1
}

export function isRenderProbeActive(): boolean {
  return state()?.active === true
}

export function probeSnapshot(): ProbeSnapshot {
  const current = state()
  if (!current) return { renders: {}, interactions: [], frames: [], longTasks: { count: 0, totalMs: 0, maxMs: 0 } }
  return {
    renders: { ...current.renders },
    interactions: [...current.interactions],
    frames: [...current.frames],
    longTasks: { ...current.longTasks }
  }
}

export function probeReset(): void {
  const current = state()
  if (!current) return
  current.renders = {}
  current.interactions = []
  current.frames = []
  current.longTasks = { count: 0, totalMs: 0, maxMs: 0 }
}

function renderDelta(since: Partial<Record<ProbeRenderName, number>>): Partial<
  Record<ProbeRenderName, number>
> {
  const current = state()
  if (!current) return {}
  const out: Partial<Record<ProbeRenderName, number>> = {}
  for (const key of Object.keys(current.renders) as ProbeRenderName[]) {
    const delta = (current.renders[key] ?? 0) - (since[key] ?? 0)
    if (delta > 0) out[key] = delta
  }
  return out
}

/** Interaction latency: trigger -> committed paint (rAF + post-frame macrotask). */
function timeInteraction(name: ProbeInteractionName): void {
  const current = state()
  if (!current || !current.active) return
  const startedAt = performance.now()
  const since = { ...current.renders }
  defaultAfterNextPaint(() => {
    pushBounded(current.interactions, {
      name,
      ms: round(Math.max(0, performance.now() - startedAt)),
      renders: renderDelta(since),
      at: Date.now()
    })
  })
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.repeat) return
  const target = event.target as HTMLElement | null
  const inComposer = !!target?.closest('.mail-composer') || !!target?.isContentEditable
  timeInteraction(inComposer ? 'compose' : 'key')
}

function onPointerDown(): void {
  timeInteraction('pointer')
}

function onWheel(): void {
  const current = state()
  if (!current || !current.active) return
  // Scroll work is asynchronous: measure the frame the wheel was consumed in.
  const startedAt = performance.now()
  requestAnimationFrame(() => {
    pushBounded(current.frames, { ms: round(performance.now() - startedAt), at: Date.now() })
  })
}

function frameTick(now: number): void {
  const current = state()
  if (!current || !current.active || current.frameLoop === null) return
  if (current.frameLast > 0) {
    pushBounded(current.frames, { ms: round(now - current.frameLast), at: Date.now() })
  }
  current.frameLast = now
  current.frameLoop = requestAnimationFrame(frameTick)
}

function startFrameSampling(): void {
  const current = state()
  if (!current || current.frameLoop !== null) return
  current.frameLast = 0
  current.frameLoop = requestAnimationFrame(frameTick)
}

function stopFrameSampling(): void {
  const current = state()
  if (!current || current.frameLoop === null) return
  cancelAnimationFrame(current.frameLoop)
  current.frameLoop = null
  current.frameLast = 0
}

function install(): void {
  const current = state()
  if (!current || current.installed) return
  current.installed = true
  // Capture phase: the probe must start its clock before the app's own handlers.
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('wheel', onWheel, { capture: true, passive: true })
  if (typeof PerformanceObserver === 'function') {
    try {
      const observer = new PerformanceObserver((list) => {
        const target = state()
        if (!target) return
        for (const entry of list.getEntries()) {
          if (entry.duration < 50) continue
          target.longTasks.count += 1
          target.longTasks.totalMs += entry.duration
          if (entry.duration > target.longTasks.maxMs) {
            target.longTasks.maxMs = round(entry.duration)
          }
        }
      })
      observer.observe({ entryTypes: ['longtask'] })
    } catch {
      // Long tasks are a nice-to-have; the rest of the probe still works.
    }
  }
  const api = {
    snapshot: probeSnapshot,
    reset: probeReset,
    enable: enableRenderProbe,
    disable: disableRenderProbe,
    isActive: isRenderProbeActive,
    /** Frame sampling is a window: the harness opens it around scroll/typing. */
    startFrames: startFrameSampling,
    stopFrames: stopFrameSampling
  }
  ;(window as unknown as Record<string, unknown>)[GLOBAL_KEY] = api
}

export function enableRenderProbe(): void {
  const current = state()
  if (!current || current.active) return
  current.active = true
  install()
}

export function disableRenderProbe(): void {
  const current = state()
  if (!current) return
  current.active = false
  stopFrameSampling()
}

if (typeof window !== 'undefined') {
  // Harness-only switch: one listener in the bundle, no global and no work
  // unless a measurement run explicitly turns the probe on.
  document.addEventListener('noctua:probe-enable', () => enableRenderProbe(), { once: true })
}
