import { performance } from 'node:perf_hooks'
import type Database from 'better-sqlite3-multiple-ciphers'
import { getThreadMessages, listFolders, listThreads, mboxCounts } from '@main/db/repos/threads'
import { searchSemantic } from '@main/search'
import { embedQuery as productionEmbedQuery } from '@main/ai/embeddings'
import { getClient, getProfile } from '@main/ai/providers/registry'
import { FOREGROUND_PROBE_MODEL_PREFIX, round2 } from '@main/dev/contention-stubs'
import type { ForegroundObserver, ForegroundProbeSample } from './types'

/**
 * Default main-process SQLite foreground probe observer.
 * Explicitly labeled 'synthetic_main_sqlite_probes' — measures SQLite/main-thread
 * query latency under contention, NOT Chromium renderer responsiveness.
 */
export function createMainSqliteProbeObserver(
  db: Database.Database,
  options: { searchLimit?: number } = {}
): ForegroundObserver {
  const searchLimit = options.searchLimit ?? 8
  const newestThread = (
    db
      .prepare(
        `SELECT m.thread_key FROM messages m JOIN folders f ON f.id = m.folder_id
         WHERE f.special_use = '\\Inbox' ORDER BY m.date DESC LIMIT 1`
      )
      .get() as { thread_key: string } | undefined
  )?.thread_key

  const ops: Array<{ op: string; run: () => unknown | Promise<unknown> }> = [
    { op: 'threads.list.inbox(300)', run: () => listThreads(db, 300, undefined, 'inbox') },
    { op: 'threads.mboxCounts', run: () => mboxCounts(db) },
    { op: 'folders.list', run: () => listFolders(db) },
    {
      op: 'search.lexical("rechnung meeting")',
      run: () =>
        searchSemantic(
          db,
          { q: 'rechnung meeting', limit: searchLimit },
          { embedQuery: async () => [] }
        )
    }
  ]
  if (newestThread) {
    ops.push({ op: 'thread.open(newest)', run: () => getThreadMessages(db, newestThread) })
  }

  return {
    kind: 'synthetic_main_sqlite_probes',
    name: 'main-sqlite-read-probes',
    async probe(_ctx, tickIndex): Promise<ForegroundProbeSample[]> {
      const target = ops[tickIndex % ops.length]
      const startedAt = Date.now()
      const t0 = performance.now()
      let error: string | null = null
      try {
        await target.run()
      } catch (err) {
        error = err instanceof Error ? err.message.slice(0, 160) : String(err)
      }
      const latencyMs = round2(performance.now() - t0)
      return [
        {
          op: target.op,
          startedAt,
          finishedAt: Date.now(),
          latencyMs,
          error
        }
      ]
    }
  }
}

/**
 * Foreground AI probes on the SAME local resource the background jobs use,
 * both through the production call paths.
 */
export function createForegroundAiProbeObserver(deps: {
  profileId: () => string | null
  embedQuery?: (text: string) => Promise<Float32Array[]>
  embed?: boolean
}): ForegroundObserver {
  const embedQuery = deps.embedQuery ?? productionEmbedQuery
  const message = (error: unknown): string =>
    error instanceof Error ? error.message.slice(0, 160) : String(error)
  return {
    kind: 'synthetic_main_ai_probes',
    name: 'foreground-ai-probes',
    async probe(): Promise<ForegroundProbeSample[]> {
      const samples: ForegroundProbeSample[] = []
      const profile = getProfile(deps.profileId() ?? '')
      if (profile) {
        const startedAt = Date.now()
        const t0 = performance.now()
        let error: string | null = null
        try {
          await getClient(profile).complete({
            model: `${FOREGROUND_PROBE_MODEL_PREFIX}-chat`,
            messages: [{ role: 'user', content: 'synthetic foreground probe' }],
            maxTokens: 16
          })
        } catch (err) {
          error = message(err)
        }
        samples.push({
          op: 'ai.foreground.chatComplete',
          startedAt,
          finishedAt: Date.now(),
          latencyMs: round2(performance.now() - t0),
          error
        })
      }
      if (deps.embed !== false) {
        const startedAt = Date.now()
        const t0 = performance.now()
        let error: string | null = null
        try {
          await embedQuery('synthetic foreground query rechnung meeting')
        } catch (err) {
          error = message(err)
        }
        samples.push({
          op: 'ai.foreground.embedQuery',
          startedAt,
          finishedAt: Date.now(),
          latencyMs: round2(performance.now() - t0),
          error
        })
      }
      return samples
    }
  }
}

/**
 * Alternates the probes of two observers tick by tick (first on even ticks).
 */
export function interleaveObservers(
  first: ForegroundObserver,
  second: ForegroundObserver,
  options: { secondIntervalMs?: number; secondEveryTick?: boolean } = {}
): ForegroundObserver {
  const secondIntervalMs = Math.max(0, options.secondIntervalMs ?? 0)
  let lastSecondAt = -Infinity
  return {
    kind: second.kind,
    name: `${first.name}+${second.name}`,
    async onPhaseStart(ctx): Promise<void> {
      await first.onPhaseStart?.(ctx)
      await second.onPhaseStart?.(ctx)
    },
    async probe(ctx, tickIndex): Promise<ForegroundProbeSample[]> {
      const useSecond = options.secondEveryTick || tickIndex % 2 === 1 || !first.probe
      if (useSecond && second.probe) {
        const now = performance.now()
        if (now - lastSecondAt < secondIntervalMs) return []
        lastSecondAt = now
        return second.probe(ctx, tickIndex)
      }
      return (first.probe ?? second.probe)?.(ctx, tickIndex) ?? []
    },
    async onPhaseEnd(ctx): Promise<void | Record<string, number | boolean | null>> {
      const firstSummary = await first.onPhaseEnd?.(ctx)
      const secondSummary = await second.onPhaseEnd?.(ctx)
      return { ...(firstSummary ?? {}), ...(secondSummary ?? {}) }
    }
  }
}
