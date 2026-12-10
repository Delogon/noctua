import type { PushChannel, PushPayload } from '@shared/ipc-contract'
import { syncEngine } from '../sync/engine'
import { aiQueue } from '../ai/queue'
import { followupRadar } from '../ai/followups'
import { embeddingIndexer } from '../ai/embeddings'
import { startCalendarBackground } from '../calendar'
import { startUpdateChecks } from '../updates'
import type { BackgroundStage, StartupBackgroundScheduler } from './background-start'

type PushFn = <C extends PushChannel>(channel: C, payload: PushPayload<C>) => void

export interface StartupStageContext {
  /** Dev demo seed profile: no IMAP/CalDAV/AI providers behind the demo accounts. */
  demo: boolean
  isDev: boolean
  perfSmoke: boolean
  push: PushFn
}

/**
 * The autonomous background starts of the main process, in the order they are
 * staged after the inbox becomes usable (or after the bounded fallback).
 *
 * Initialization (`*.init()`, org config, session security, IPC registration,
 * DB/migrations, notifications, outbox recovery) deliberately stays in the
 * pre-window path — see src/main/index.ts.
 */
export function createStartupStages(ctx: StartupStageContext): BackgroundStage[] {
  const stages: BackgroundStage[] = []

  // Dev-only synthetic stand-in for engine start cost (perf smoke measurement).
  if (__NOCTUA_DEV_HARNESS__ && ctx.isDev && ctx.perfSmoke) {
    stages.push({
      id: 'synthetic-workload',
      start: () => {
        void import('../dev/startup-workload').then(({ runSyntheticStartupWorkload }) =>
          runSyntheticStartupWorkload()
        )
      }
    })
  }

  // IMAP accounts: credential decrypt, connects, folder list + first fetch.
  stages.push({
    id: 'network',
    start: () => {
      if (!ctx.demo) syncEngine.startAll()
    }
  })

  // Local AI: crash recovery, discovery scans, triage drain, embedding timers,
  // follow-up radar interval.
  stages.push({
    id: 'ai',
    start: () => {
      if (!ctx.demo) aiQueue.start()
      followupRadar.start()
      if (!ctx.demo) embeddingIndexer.start()
    }
  })

  // Calendar: CalDAV/CardDAV loops and the first reminder tick.
  stages.push({ id: 'calendar', start: () => startCalendarBackground(!ctx.demo) })

  // Update checks (network).
  stages.push({
    id: 'updates',
    start: () => {
      if (!ctx.demo) startUpdateChecks(ctx.push)
    }
  })

  return stages
}

/**
 * Module-level handoff between the main bootstrap (owner of the scheduler) and
 * the IPC layer, mirroring `setHandlerPush`: the renderer reports "inbox
 * usable" once, and user-invoked handlers force a single stage when they need
 * it instead of waiting for the signal.
 */
let scheduler: StartupBackgroundScheduler | null = null

export function setStartupBackgroundScheduler(next: StartupBackgroundScheduler | null): void {
  scheduler = next
}

export function reportInboxUsable(): boolean {
  return scheduler?.markInboxUsable() ?? false
}

export function reportStartupWindowGone(): void {
  scheduler?.markWindowGone()
}

/** App quit: no background stage may start anymore. */
export function disposeStartupBackground(): void {
  scheduler?.dispose()
  scheduler = null
}

/** Starts one background stage immediately for a user-invoked action. */
export function ensureStartupStage(id: Parameters<StartupBackgroundScheduler['ensure']>[0]): void {
  try {
    scheduler?.ensure(id)
  } catch (error) {
    console.warn('[startup] ensure stage failed:', error)
  }
}
