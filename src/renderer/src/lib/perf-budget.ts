import { setBudgetSampleTransport } from './diagnostics'
import { invoke } from './ipc'

/**
 * Wires the always-on performance budget samples to the main process.
 *
 * One small, validated, allowlisted IPC message per measured interaction (the
 * fixed budget metric names only) — no batching needed for click-driven
 * latencies, and no network: main keeps the numbers in a bounded, on-device
 * store that only the Leistungsdiagnose reads.
 */
export function configureBudgetReporting(): void {
  setBudgetSampleTransport((sample) => {
    void invoke('diagnostics:budgetSample', sample).catch(() => {
      // Main not reachable (shutdown): the sample is simply dropped.
    })
  })
}
