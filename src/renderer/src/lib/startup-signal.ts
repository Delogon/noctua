import { invoke } from './ipc'

/**
 * One-shot startup signal: the first actionable inbox is usable.
 *
 * This is functional, not telemetry — it is reported regardless of the
 * diagnostics setting, because the main process releases the staged background
 * engines on it (or on its own bounded fallback when this never arrives, e.g.
 * onboarding or a windowless start). The main process ignores repeats.
 */
export type StartupUsableReason = 'rows' | 'empty' | 'error' | 'onboarding'

let reported = false

export function reportStartupInboxUsable(reason: StartupUsableReason): void {
  if (reported) return
  reported = true
  void invoke('startup:inboxUsable', { reason }).catch(() => {
    // Main not reachable / already gone: the bounded fallback covers it.
  })
}

/** Test helper only — the renderer process never resets this in production. */
export function resetStartupInboxUsableForTests(): void {
  reported = false
}
