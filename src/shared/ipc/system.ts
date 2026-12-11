import { z } from 'zod'
import { networkConnectionsSchema } from '../types'
import {
  BUDGET_IDS,
  BUDGET_LAUNCH_CLASSES,
  BUDGET_LAUNCH_REASONS,
  BUDGET_POOLS,
  MAX_BUDGET_LAUNCH_HISTORY,
  MAX_RENDERER_SAMPLES,
  PERFORMANCE_BUDGETS,
  RENDERER_BUDGET_METRIC_NAMES,
  RENDERER_CLOCK_SCOPE,
  RENDERER_COUNTER_NAMES,
  RENDERER_TIMING_NAMES
} from '../diagnostics-metrics'
import {
  isRendererSecretKey,
  isRendererSettingReadable,
  isRendererSettingWritable
} from '../settings-keys'

// Key allowlists (settings-keys.ts) already apply in the schema; the handlers
// additionally check themselves (defense in depth).
const readableSettingKey = z
  .string()
  .max(200)
  .refine(isRendererSettingReadable, 'Schlüssel nicht erlaubt')
const writableSettingKey = z
  .string()
  .max(200)
  .refine(isRendererSettingWritable, 'Schlüssel nicht erlaubt')
const secretKey = z.string().max(200).refine(isRendererSecretKey, 'Schlüssel nicht erlaubt')

const timingSummarySchema = z.object({
  name: z.string().max(600),
  count: z.number(),
  totalMs: z.number(),
  meanMs: z.number(),
  maxMs: z.number(),
  p50Ms: z.number(),
  p95Ms: z.number(),
  p99Ms: z.number()
})
const benchmarkResultSchema = z.object({
  startedAt: z.number(),
  durationMs: z.number(),
  cases: z
    .array(
      z.object({
        name: z.string().max(120),
        runs: z.number(),
        minMs: z.number(),
        medianMs: z.number(),
        maxMs: z.number(),
        statements: z.number(),
        error: z.string().max(300).nullable()
      })
    )
    .max(40),
  plans: z
    .array(
      z.object({
        sql: z.string().max(600),
        usedBy: z.array(z.string().max(120)).max(40),
        plan: z.array(z.string().max(400)).max(100),
        fullScans: z.array(z.string().max(120)).max(40),
        indexScans: z.array(z.string().max(120)).max(40),
        tempBtrees: z.number()
      })
    )
    .max(100)
})
/** Values measured by the renderer for the export (fixed allowlisted names and numbers only). */
const rendererTimingNameSchema = z.enum(RENDERER_TIMING_NAMES)
const rendererCounterNameSchema = z.enum(RENDERER_COUNTER_NAMES)
const rendererDiagnosticsSchema = z.object({
  clockScope: z.literal(RENDERER_CLOCK_SCOPE).default(RENDERER_CLOCK_SCOPE),
  ipc: z.array(timingSummarySchema.extend({ name: z.string().regex(/^[\w.:-]{1,80}$/) })).max(300),
  timings: z
    .array(timingSummarySchema.extend({ name: rendererTimingNameSchema }))
    .max(RENDERER_TIMING_NAMES.length)
    .default([]),
  counters: z.partialRecord(rendererCounterNameSchema, z.number().int().nonnegative()).default({}),
  samples: z
    .array(
      z.object({
        name: rendererTimingNameSchema,
        ms: z.number().finite().nonnegative(),
        at: z.number().finite().nonnegative()
      })
    )
    .max(MAX_RENDERER_SAMPLES)
    .default([]),
  longTasks: z.object({
    count: z.number(),
    totalMs: z.number(),
    maxMs: z.number(),
    recent: z.array(z.object({ at: z.number(), ms: z.number() })).max(100)
  }),
  heapUsedMb: z.number().nullable()
})
/** Always-on performance budgets: fixed ids, percentiles, thresholds and counts. */
const budgetLaunchInfoSchema = z.object({
  id: z.number().int().nonnegative(),
  startedAt: z.number().finite().nonnegative(),
  classification: z.enum(BUDGET_LAUNCH_CLASSES),
  reason: z.enum(BUDGET_LAUNCH_REASONS),
  firstProfileLaunch: z.boolean(),
  inboxReadyMs: z.number().finite().nonnegative().nullable()
})
const budgetReportSchema = z.object({
  launch: z
    .object({
      id: z.number().int().nonnegative(),
      startedAt: z.number().finite().nonnegative(),
      classification: z.enum(BUDGET_LAUNCH_CLASSES),
      reason: z.enum(BUDGET_LAUNCH_REASONS),
      firstProfileLaunch: z.boolean()
    })
    .nullable(),
  results: z
    .array(
      z.object({
        id: z.enum(BUDGET_IDS),
        kind: z.enum(['absolute', 'delta']),
        metric: z.enum(['p95', 'p99']),
        thresholdMs: z.number().finite().nonnegative(),
        // A delta may be negative (interactions faster than the idle baseline).
        measuredMs: z.number().finite().nullable(),
        baselineMs: z.number().finite().nullable(),
        samples: z.number().int().nonnegative(),
        baselineSamples: z.number().int().nonnegative(),
        status: z.enum(['pass', 'fail', 'insufficient'])
      })
    )
    .max(PERFORMANCE_BUDGETS.length),
  breakdown: z
    .array(
      z.object({
        pool: z.enum(BUDGET_POOLS),
        count: z.number().int().nonnegative(),
        p50Ms: z.number().finite().nonnegative(),
        p95Ms: z.number().finite().nonnegative(),
        maxMs: z.number().finite().nonnegative()
      })
    )
    .max(BUDGET_POOLS.length),
  launches: z.array(budgetLaunchInfoSchema).max(MAX_BUDGET_LAUNCH_HISTORY),
  detailLaunches: z.number().int().nonnegative(),
  activity: z.object({
    idleSamples: z.number().int().nonnegative(),
    activeSamples: z.number().int().nonnegative(),
    unknownSamples: z.number().int().nonnegative(),
    loopWindows: z.number().int().nonnegative()
  })
})

const diagnosticsStatusSchema = z.object({
  enabled: z.boolean(),
  startedAt: z.number(),
  sampleCount: z.number(),
  storedSessions: z.number(),
  latest: z
    .object({
      t: z.number(),
      mainCpuPct: z.number(),
      rssMb: z.number(),
      heapUsedMb: z.number(),
      loopP99Ms: z.number(),
      loopMaxMs: z.number(),
      appCpuPct: z.number().nullable(),
      appMemMb: z.number().nullable(),
      sqlCalls: z.number(),
      sqlMs: z.number()
    })
    .nullable(),
  topOperations: z.array(timingSummarySchema).max(20),
  topQueries: z.array(timingSummarySchema).max(20),
  slow: z.array(z.object({ name: z.string().max(200), ms: z.number(), at: z.number() })).max(20),
  benchmark: benchmarkResultSchema.nullable(),
  // Always-on performance budgets. Fixed identifiers and numbers only; the
  // bounded launch history travels with the status so the view needs one call.
  budgets: budgetReportSchema
})

export const systemInvokeContract = {
  'app:version': {
    input: z.void(),
    output: z.object({ app: z.string(), electron: z.string(), node: z.string() })
  },
  'settings:get': {
    input: z.object({ key: readableSettingKey }),
    output: z.object({ value: z.string().nullable() })
  },
  // Startup batch read: the same allowlist applies per key, the handler checks
  // every key again (defense in depth). One IPC + one atomic store update
  // instead of one round trip per preference.
  'settings:getMany': {
    input: z.object({ keys: z.array(readableSettingKey).min(1).max(24) }),
    output: z.object({ values: z.record(z.string().max(200), z.string().max(100_000).nullable()) })
  },
  'settings:set': {
    input: z.object({ key: writableSettingKey, value: z.string().max(100_000) }),
    output: z.object({ ok: z.literal(true) })
  },
  // Secrets are write-only for the renderer: set and check — never read.
  // Decrypted values stay strictly in the main process.
  'secrets:set': {
    input: z.object({ key: secretKey, value: z.string().max(100_000) }),
    output: z.object({ ok: z.literal(true) })
  },
  'secrets:exists': {
    input: z.object({ key: secretKey }),
    output: z.object({ exists: z.boolean() })
  },
  'app:openExternal': {
    input: z.object({ url: z.string().max(4000) }),
    output: z.object({ ok: z.boolean() })
  },
  // Adapt the macOS traffic lights to the header of the chosen layout (classic is lower)
  'app:setWindowChrome': {
    input: z.object({ layout: z.enum(['letterpress', 'classic']) }),
    output: z.object({ ok: z.literal(true) })
  },
  // One-shot startup signal: the renderer's first actionable inbox (rows or
  // empty state painted, or onboarding on screen) is usable. The main process
  // then releases the staged autonomous background starts; repeats are ignored
  // in main. This is functional, not telemetry — it is reported independently
  // of the diagnostics setting.
  'startup:inboxUsable': {
    input: z.object({ reason: z.enum(['rows', 'empty', 'error', 'onboarding']) }),
    output: z.object({ accepted: z.boolean() })
  },
  // Performance diagnostics (local): status, on/off, benchmark, ZIP export, delete
  'diagnostics:status': {
    input: z.void(),
    output: diagnosticsStatusSchema
  },
  'diagnostics:setEnabled': {
    input: z.object({ enabled: z.boolean() }),
    output: z.object({ ok: z.literal(true) })
  },
  'diagnostics:benchmark': {
    input: z.void(),
    output: benchmarkResultSchema
  },
  // Main shows the save dialog; only the file name comes back
  'diagnostics:export': {
    input: z.object({
      renderer: rendererDiagnosticsSchema.nullable(),
      withBenchmark: z.boolean()
    }),
    output: z.object({
      saved: z.boolean(),
      fileName: z.string().max(255).nullable(),
      bytes: z.number()
    })
  },
  'diagnostics:clear': {
    input: z.void(),
    output: z.object({ ok: z.literal(true) })
  },
  'diagnostics:reportRenderer': {
    input: rendererDiagnosticsSchema,
    output: z.object({ ok: z.literal(true) })
  },
  // One always-on budget sample (fixed metric name + duration). Small, validated,
  // and independent of the diagnostics switch: it feeds the bounded budget store.
  // Only the renderer names are accepted here; main-process phases are recorded
  // in-process and never travel over IPC.
  'diagnostics:budgetSample': {
    input: z.object({
      name: z.enum(RENDERER_BUDGET_METRIC_NAMES),
      ms: z.number().finite().nonnegative().max(600_000),
      at: z.number().finite().nonnegative()
    }),
    output: z.object({ ok: z.literal(true) })
  },
  // Local only (privacy.localOnly): soft switch, see src/main/privacy.ts
  'privacy:getLocalOnly': {
    input: z.void(),
    output: z.object({ localOnly: z.boolean() })
  },
  'privacy:setLocalOnly': {
    input: z.object({ localOnly: z.boolean() }),
    output: z.object({ localOnly: z.boolean() })
  },
  // All network connections of the app (technical page), live from accounts/profiles/config
  'privacy:networkConnections': {
    input: z.void(),
    output: networkConnectionsSchema
  },
  // Branding/onboarding hints from the org config (upstream: defaults)
  'org:info': {
    input: z.void(),
    output: z.object({
      productName: z.string().max(60),
      /** true: onboarding offers the organization's profiles instead of OpenRouter */
      hideOpenRouterOnboarding: z.boolean(),
      /** Settings fixed by the organization (shown, not changeable) */
      managedSettings: z.array(z.string().max(100)).max(50),
      /** Mail that cannot be encrypted is not sent */
      requireEncryption: z.boolean(),
      edition: z.enum(['upstream', 'organisation'])
    })
  },
  // Update check on demand (the only way under Local only)
  'updates:checkNow': {
    input: z.void(),
    output: z.object({
      updateAvailable: z.boolean(),
      latest: z.string().nullable(),
      url: z.string(),
      note: z.string().nullable(),
      /**
       * In-place install (packaged macOS build): 'downloading' ends in
       * updates:ready, 'ready' = downloaded, waiting for a restart; 'none' =
       * up to date or notice + link only.
       */
      install: z.enum(['none', 'downloading', 'ready'])
    })
  },
  // Quit, install the downloaded update and relaunch; false = nothing downloaded yet
  'updates:install': {
    input: z.void(),
    output: z.object({ ok: z.boolean() })
  }
} as const
