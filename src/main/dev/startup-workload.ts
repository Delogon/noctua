import { performance } from 'node:perf_hooks'

/**
 * Dev-only synthetic startup workload (perf smoke only).
 *
 * Motivation: the startup slice moves autonomous background engine starts from
 * "before the window exists" to "after the inbox is usable". On a synthetic
 * demo profile the real engines (IMAP sync, AI queue, embedding indexer,
 * calendar/CalDAV sync, update checks) are intentionally disabled, so a
 * matched before/after run would only show timer-level differences. This
 * module injects a purely local, deterministic main-thread busy slice at the
 * position where those engines start today, so the deferral itself can be
 * measured end to end.
 *
 * Hard limits: no I/O, no SQL, no network, no provider calls, no mail access.
 * Only active with NOCTUA_PERF_SMOKE=1 (the isolated scratch-profile smoke).
 */
export function syntheticStartupWorkloadMs(): number {
  if (process.env.NOCTUA_PERF_SMOKE !== '1') return 0
  const raw = Number(process.env.NOCTUA_PERF_STARTUP_WORKLOAD_MS ?? 0)
  if (!Number.isFinite(raw) || raw <= 0) return 0
  return Math.min(5_000, Math.floor(raw))
}

/** Blocks the main thread for `ms` (clamped) with a pure CPU loop. */
export function runSyntheticStartupWorkload(ms = syntheticStartupWorkloadMs()): number {
  if (ms <= 0) return 0
  const startedAt = performance.now()
  const deadline = startedAt + ms
  let sink = 0
  while (performance.now() < deadline) {
    for (let i = 0; i < 10_000; i++) sink += Math.sqrt(i) % 3
  }
  // Keep the loop observable without leaking an unused variable.
  if (sink < 0) console.warn('[startup-workload] unreachable', sink)
  return Math.round((performance.now() - startedAt) * 100) / 100
}
