import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { app, type BrowserWindow } from 'electron'
import type { PushFn } from '@shared/ipc-contract'
import { getDb } from '../db'
import { metrics } from '../diagnostics/metrics'
import { ProcessSampler } from '../diagnostics/sampler'
import { percentileOf } from '../diagnostics/budgets'
import { diagnostics, type RendererDiagnostics } from '../diagnostics/service'
import { storeBody, upsertEnvelope, type EnvelopeData } from '../mail/ingest'
import { updateBadge } from '../notifications'
import { isLocalOnly } from '../privacy'
import { aiQueue, TRIAGE_DISCOVERY_SQL, TRIAGE_WINDOW_MS } from '../ai/queue'
import { PROMPT_VERSION } from '../ai/triage'
import { embeddingIndexer, setEmbedBackend } from '../ai/embeddings'
import { createProfile, setTaskAssignment } from '../ai/providers/registry'
import { EMBEDDING_MODEL } from '../ai/embed-model'
import { followupRadar } from '../ai/followups'
import {
  classifySubsystemProgress,
  createLoopbackTriageServer,
  createStubEmbedBackend,
  round1,
  round2,
  validateSafeLocalModelCacheDir,
  type SubsystemProgressSummary
} from './contention-stubs'
import {
  buildEmptyContentionReport,
  configBlock,
  contentionConfigFromEnv,
  dist,
  labelsFor,
  LOOP_WINDOW_MS,
  loopbackDelta,
  RAMP_MS,
  RESOURCE_SAMPLE_MS,
  scenarioSpec,
  summarizeResources,
  type ContentionConfig,
  type ContentionLaunchReport,
  type EmbeddingRoute,
  type LoopWindow,
  type ModelResourceKind,
  type ProgressPoint,
  type ResourceSample,
  type ScenarioSpec
} from './foreground-contention-types'
import { createUiDriver } from './ui-drive'
import { DEMO_EMAIL } from './demo-seed'

export * from './foreground-contention-types'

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
}

const MAX_RAW_SAMPLES = 200
const WORDS =
  'rechnung angebot termin projekt meeting bericht update frage antwort danke bitte woche montag freitag kunde team release budget planung vertrag lieferung'.split(
    ' '
  )
const SENDERS = [
  ['Weekly Dispatch', 'news@perf-synthetic.example'],
  ['Marta Lindqvist', 'marta@perf-synthetic.example'],
  ['CodeForge', 'notifications@perf-synthetic.example'],
  ['ParcelHub', 'orders@perf-synthetic.example'],
  ['Jonas Weber', 'jonas@perf-synthetic.example'],
  ['Acme Billing', 'billing@perf-synthetic.example']
] as const

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function syntheticSentence(seed: number, n: number): string {
  let s = seed >>> 0
  const next = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
  return Array.from({ length: n }, () => WORDS[Math.floor(next() * WORDS.length)]).join(' ')
}

let nextSyntheticUid = 5000
let nextSyntheticSeq = 0

function ingestSyntheticMessage(
  accountId: number,
  inboxFolderId: number,
  now: number
): { threadKey: string } | null {
  const db = getDb()
  const i = nextSyntheticSeq++
  const [fromName, fromAddr] = SENDERS[i % SENDERS.length]
  const date = now - i * 90_000
  const subject = syntheticSentence(i + 1, 4)
  const text = Array.from({ length: 6 }, (_, k) => syntheticSentence(i * 7 + k, 14)).join('. ')
  const env: EnvelopeData = {
    uid: nextSyntheticUid++,
    gmMsgid: null,
    gmThrid: null,
    messageId: `<contention-${i}@perf-synthetic.example>`,
    inReplyTo: null,
    references: [],
    subject,
    fromAddr,
    fromName,
    to: [{ name: 'Nora Brandt', address: DEMO_EMAIL }],
    cc: [],
    replyTo: [],
    date,
    internalDate: date,
    size: 4096,
    flags: new Set(i % 4 === 0 ? [] : ['\\Seen']),
    hasAttachments: i % 7 === 0,
    listUnsubscribe: false,
    listUnsubscribeUrl: null,
    listUnsubscribePost: false
  }
  const res = upsertEnvelope(db, accountId, inboxFolderId, env)
  if (!res) return null
  storeBody(db, res.messageId, {
    messageId: env.messageId,
    inReplyTo: null,
    references: [],
    subject,
    from: null,
    to: [],
    cc: [],
    replyTo: [],
    date,
    text,
    html: `<html><body><p>${text}</p><p>${text}</p><a href="https://x.example/a">Link</a></body></html>`,
    snippet: text.slice(0, 120),
    attachments: []
  })
  return { threadKey: res.threadKey }
}

function demoInbox(
  db: ReturnType<typeof getDb>
): { accountId: number; inboxFolderId: number } | null {
  const row = db
    .prepare(
      `SELECT a.id AS account_id, f.id AS folder_id
       FROM accounts a JOIN folders f ON f.account_id = a.id
       WHERE a.email = ? AND f.special_use = '\\Inbox'`
    )
    .get(DEMO_EMAIL) as { account_id: number; folder_id: number } | undefined
  return row ? { accountId: row.account_id, inboxFolderId: row.folder_id } : null
}

function countTriagePending(db: ReturnType<typeof getDb>): number {
  const row = db
    .prepare(
      `SELECT count(*) AS n FROM ai_jobs WHERE kind IN ('triage', 'events') AND status = 'pending'`
    )
    .get() as { n: number }
  return row.n
}

function isolationBlock(): ContentionLaunchReport['isolation'] {
  let dbPath = 'unavailable'
  try {
    dbPath = getDb().name
  } catch {
    // DB not opened (failure before openDb) — the path is then simply unknown
  }
  return {
    userDataDir: app.getPath('userData'),
    dbPath,
    localOnly: isLocalOnly(),
    mockKeychain: app.commandLine.hasSwitch('use-mock-keychain'),
    noctuaEnvKeys: Object.keys(process.env)
      .filter((k) => k.startsWith('NOCTUA_'))
      .sort()
  }
}

function writeReport(report: ContentionLaunchReport, outPath: string | null): void {
  if (outPath) {
    mkdirSync(join(outPath, '..'), { recursive: true })
    writeFileSync(outPath, JSON.stringify(report, null, 2), { mode: 0o600 })
  }
  console.log(
    `[contention] RESULT ${JSON.stringify({
      status: report.status,
      scenario: report.labels.scenario,
      reason: report.unavailableReason
    })}`
  )
}

async function collectRenderer(push: PushFn): Promise<RendererDiagnostics> {
  diagnostics.setRendererSnapshot(null)
  push('diagnostics:request', { action: 'collect' })
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    if (diagnostics.getRendererSnapshot() !== null) return diagnostics.getRendererSnapshot()!
    await wait(50)
  }
  throw new Error('Timed out waiting for the renderer diagnostics snapshot')
}

async function followupRadarScan(): Promise<void> {
  let timer: NodeJS.Timeout | null = null
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => resolve(), 30_000)
    timer.unref?.()
  })
  await Promise.race([followupRadar.scan(), timeout])
  if (timer) clearTimeout(timer)
}

/**
 * Dev-only entry (NOCTUA_DEV=1 NOCTUA_DEMO_SEED=1 NOCTUA_PERF_SMOKE=1
 * NOCTUA_PERF_SMOKE_CONTENTION=1).
 */
export function runForegroundContention(getWin: () => BrowserWindow | null, push: PushFn): void {
  void (async () => {
    const outPath = process.env.NOCTUA_PERF_SMOKE_OUT || null
    let config: ContentionConfig
    let spec: ScenarioSpec
    try {
      config = contentionConfigFromEnv(process.env)
      spec = scenarioSpec(config.scenario)
    } catch (error) {
      console.error('[contention] FAILED:', error)
      app.exit(2)
      return
    }
    const activeSpec = spec
    const ui = createUiDriver(getWin)
    const isolation = isolationBlock()
    const exitWith = (code: number): void => {
      aiQueue.stop()
      embeddingIndexer.stop()
      app.exit(code)
    }

    try {
      if (!isLocalOnly()) {
        throw new Error(
          'contention run requires Local only (launch via scripts/perf-smoke.mjs --scenario)'
        )
      }
      if (process.platform === 'darwin' && !app.commandLine.hasSwitch('use-mock-keychain')) {
        throw new Error('contention run on macOS requires --use-mock-keychain')
      }

      let embeddingRoute: EmbeddingRoute | null = spec.embed ? 'in_process_stub' : null
      let realCacheDir: string | null = null
      if (config.realModel === 'production_onnx') {
        if (!spec.embed || spec.triage || spec.ingest) {
          throw new Error('contention real-model route requires the embedding-only scenario')
        }
        embeddingRoute = 'production_onnx_worker'
        const check = validateSafeLocalModelCacheDir(config.modelCacheDir ?? undefined)
        if (!check.ok) {
          writeReport(
            buildEmptyContentionReport(
              'unavailable',
              `embedding:${check.reason}`,
              config,
              spec,
              embeddingRoute,
              isolation
            ),
            outPath
          )
          exitWith(3)
          return
        }
        realCacheDir = check.cacheDir
      }

      const db = getDb()
      const target = demoInbox(db)
      if (!target) throw new Error('demo inbox account not found in the scratch profile')

      db.prepare(
        `INSERT INTO settings (key, value) VALUES ('notifications.enabled', '0')
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      ).run()

      await ui.waitFor('initial inbox rows', async () => {
        const win = getWin()
        if (!win || win.isDestroyed() || win.webContents.isLoadingMainFrame()) return false
        const rows = await ui.js<number>('document.querySelectorAll(".list-row").length')
        return (rows ?? 0) > 0
      })
      const now = Date.now()
      const seedStart = performance.now()
      db.transaction((count: number) => {
        for (let i = 0; i < count; i++) {
          if (!ingestSyntheticMessage(target.accountId, target.inboxFolderId, now)) {
            throw new Error(`Failed to ingest synthetic inbox message ${i + 1}`)
          }
        }
      })(config.messages)
      const seededMs = Math.round(performance.now() - seedStart)

      const firstSyntheticId = (
        db
          .prepare(`SELECT min(id) AS id FROM messages WHERE message_id LIKE '<contention-%'`)
          .get() as { id: number | null }
      ).id
      db.prepare(TRIAGE_DISCOVERY_SQL).run(Date.now() - TRIAGE_WINDOW_MS, PROMPT_VERSION)
      if (firstSyntheticId !== null) {
        db.prepare(
          `UPDATE ai_jobs SET status = 'done' WHERE status = 'pending' AND message_id < ?`
        ).run(firstSyntheticId)
      }
      if (!spec.triage) {
        db.prepare(
          `UPDATE ai_jobs SET status = 'done' WHERE status = 'pending' AND kind IN ('triage', 'events')`
        ).run()
      }

      const loopback = await createLoopbackTriageServer({ latencyMs: config.triageMs, seed: 7 })
      const stubProfile = createProfile(
        {
          name: 'Synthetic Loopback Triage',
          baseUrl: loopback.baseUrl,
          apiStyle: 'chat',
          isLocal: true
        },
        db
      )
      setTaskAssignment('triage', stubProfile.id, 'synthetic-triage-v1')

      const stubModelsDir = join(app.getPath('userData'), 'contention-stub-models')
      let stubEmbed: ReturnType<typeof createStubEmbedBackend> | null = null
      if (embeddingRoute === 'in_process_stub') {
        mkdirSync(join(stubModelsDir, EMBEDDING_MODEL, 'onnx'), { recursive: true })
        writeFileSync(join(stubModelsDir, EMBEDDING_MODEL, 'onnx', 'model_quantized.onnx'), '')
        process.env.NOCTUA_MODEL_CACHE_DIR = stubModelsDir
        stubEmbed = createStubEmbedBackend({ batchLatencyMs: config.embedMs })
        setEmbedBackend(stubEmbed)
      } else if (embeddingRoute === 'production_onnx_worker' && realCacheDir) {
        process.env.NOCTUA_MODEL_CACHE_DIR = realCacheDir
        setEmbedBackend(null)
      }

      let workerFallback = false
      const originalWarn = console.warn
      console.warn = (...args: unknown[]): void => {
        if (
          typeof args[0] === 'string' &&
          /^\[embeddings\] worker (failed|unavailable)/.test(args[0])
        ) {
          workerFallback = true
        }
        originalWarn(...args)
      }

      await followupRadarScan()

      const win = getWin()
      if (!win || win.isDestroyed()) throw new Error('main window gone before the measurement')
      win.webContents.setBackgroundThrottling(false)
      win.webContents.reload()
      await ui.waitFor('seeded inbox rows', async () => {
        if (win.isDestroyed() || win.webContents.isLoadingMainFrame()) return false
        const rows = await ui.js<number>(
          'Number(document.querySelector("[data-mail-list-scroll] [aria-setsize]")?.getAttribute("aria-setsize"))'
        )
        return (rows ?? 0) >= Math.min(config.messages, 300)
      })
      win.show()
      win.focus()
      win.moveTop()
      app.focus({ steal: true })
      await wait(config.settleMs)

      await ui.js('document.dispatchEvent(new CustomEvent("noctua:probe-enable")); true')
      const probeActive = await ui.js<boolean>(
        'Boolean(window.__noctuaProbe && window.__noctuaProbe.isActive())'
      )
      if (!probeActive) throw new Error('renderer render probe did not activate')
      console.log(`[contention] Measuring ${config.scenario} over ${config.rounds} action rounds`)
      push('diagnostics:request', { action: 'reset' })

      const initialTriagePending = countTriagePending(db)
      const initialEmbedPending = embeddingIndexer.getStatus().pending

      metrics.reset()
      const loopbackBefore = loopback.stats()
      const sampler = new ProcessSampler(() => app.getAppMetrics())
      const loop = monitorEventLoopDelay({ resolution: 1 })
      loop.enable()
      const loopWindows: LoopWindow[] = []
      const timeline: ProgressPoint[] = []
      const resourceSamples: ResourceSample[] = []
      const hasThreadCpu = typeof process.threadCpuUsage === 'function'
      let lastThreadCpu = hasThreadCpu ? process.threadCpuUsage!() : null
      let lastThreadAt = Date.now()
      let ingestReplayed = 0
      let ingestBatches = 0

      const windowStartPerf = performance.now()
      let loopWindowStart = windowStartPerf
      const recordProgress = (): void => {
        const c = metrics.snapshot().counters
        timeline.push({
          elapsedMs: Math.round(performance.now() - windowStartPerf),
          triageStarted: c['ai.job.started'] ?? 0,
          triageCompleted: c['ai.job.triage.completed'] ?? 0,
          triageRetries: (c['ai.job.retryTransient'] ?? 0) + (c['ai.job.retryPermanent'] ?? 0),
          triageFailedPermanently: c['ai.job.failedPermanently'] ?? 0,
          triagePending: countTriagePending(db),
          embedIndexed: c['ai.embed.indexed'] ?? 0,
          embedPending: embeddingIndexer.getStatus().pending,
          ingestReplayed,
          loopbackRequests: loopback.stats().requestsReceived - loopbackBefore.requestsReceived,
          stubBatches: stubEmbed?.stats().batches ?? 0
        })
      }
      const resourceTimer = setInterval(() => {
        const s = sampler.sample()
        let mainThreadCpuPct: number | null = null
        let otherThreadsCpuPct: number | null = null
        if (lastThreadCpu && hasThreadCpu) {
          const current = process.threadCpuUsage!()
          const elapsedMs = Math.max(1, Date.now() - lastThreadAt)
          const threadMs =
            (current.user - lastThreadCpu.user + (current.system - lastThreadCpu.system)) / 1000
          mainThreadCpuPct = round1((Math.max(0, threadMs) / elapsedMs) * 100)
          otherThreadsCpuPct = round1(Math.max(0, s.mainCpuPct - mainThreadCpuPct))
          lastThreadCpu = current
          lastThreadAt = Date.now()
        }
        resourceSamples.push({
          elapsedMs: Math.round(performance.now() - windowStartPerf),
          mainCpuPct: s.mainCpuPct,
          mainThreadCpuPct,
          otherThreadsCpuPct,
          appCpuPct: s.appCpuPct,
          rendererCpuPct: s.rendererCpuPct,
          gpuCpuPct: s.gpuCpuPct,
          rssMb: s.rssMb,
          appMemMb: s.appMemMb,
          sqlCalls: s.sqlCalls,
          sqlMs: s.sqlMs,
          ipcCalls: s.ipcCalls,
          ipcMs: s.ipcMs
        })
        recordProgress()
        if (performance.now() - loopWindowStart >= LOOP_WINDOW_MS) {
          loopWindows.push({
            elapsedMs: Math.round(performance.now() - windowStartPerf),
            p99Ms: round2(loop.percentile(99) / 1e6),
            maxMs: round2(loop.max / 1e6)
          })
          loop.reset()
          loopWindowStart = performance.now()
        }
      }, RESOURCE_SAMPLE_MS)

      if (spec.triage) aiQueue.start()
      if (spec.embed) embeddingIndexer.kick()
      const ingestTimer = spec.ingest
        ? setInterval(() => {
            const keys: string[] = []
            push('sync:state', { accountId: target.accountId, state: 'syncing', detail: null })
            db.transaction(() => {
              for (let i = 0; i < config.ingestBatch; i++) {
                const res = ingestSyntheticMessage(
                  target.accountId,
                  target.inboxFolderId,
                  Date.now()
                )
                if (res) keys.push(res.threadKey)
              }
            })()
            ingestReplayed += keys.length
            ingestBatches += 1
            push('messages:changed', {
              accountId: target.accountId,
              folderId: target.inboxFolderId,
              threadKeys: keys
            })
            push('sync:state', { accountId: target.accountId, state: 'idle', detail: null })
            aiQueue.kick()
            embeddingIndexer.kick()
            updateBadge()
          }, config.ingestMs)
        : null

      await wait(RAMP_MS)

      const interactionSamples: Record<string, number[]> = {}
      const renders: Record<string, number> = {}
      const frames: number[] = []
      let wheelFallback = false
      const actionOrder: string[] = []
      const groups = Math.min(config.rounds, Math.floor((config.messages - 1) / 4))
      const probeSnapshot = async (): Promise<ProbeSnapshot | null> =>
        ui.js<ProbeSnapshot | null>('window.__noctuaProbe ? window.__noctuaProbe.snapshot() : null')
      const probeReset = async (): Promise<void> => {
        await ui.js('window.__noctuaProbe && window.__noctuaProbe.reset(); true')
      }
      const frameWindow = async (open: boolean): Promise<void> => {
        await ui.js(
          `window.__noctuaProbe && window.__noctuaProbe.${open ? 'startFrames' : 'stopFrames'}(); true`
        )
      }
      const collect = (phase: string, snapshot: ProbeSnapshot | null): void => {
        for (const sample of snapshot?.interactions ?? []) {
          const key = `probe.${phase}.${sample.name}`
          const list = (interactionSamples[key] ??= [])
          if (list.length < MAX_RAW_SAMPLES) list.push(sample.ms)
          for (const [name, count] of Object.entries(sample.renders ?? {})) {
            renders[name] = (renders[name] ?? 0) + count
          }
        }
      }
      const runPhase = async (phase: string, fn: () => Promise<void>): Promise<void> => {
        await probeReset()
        await fn()
        collect(phase, await probeSnapshot())
      }

      for (let round = 0; round < config.rounds; round++) {
        await runPhase('folderSwitch', async () => {
          for (const tabIndex of [1, 0, 1, 2, 0]) {
            if (!(await ui.clickSelector('.mailbox-tab', tabIndex))) {
              throw new Error(`Failed to click .mailbox-tab[${tabIndex}]`)
            }
            await ui.waitFor(
              `mailbox tab ${tabIndex} to be selected by the click`,
              async () =>
                (await ui.js<boolean>(
                  `document.querySelectorAll('.mailbox-tab')[${tabIndex}]?.getAttribute('aria-pressed') === 'true'`
                )) === true
            )
            await wait(250)
          }
        })
        const firstRow = 1 + (groups - 1 - (round % groups)) * 4
        const rows = [firstRow, firstRow + 1, firstRow + 2, firstRow + 3]
        await runPhase('threadOpen', async () => {
          for (const rowIndex of [...rows, ...rows]) {
            await ui.clickThreadRow(rowIndex)
            await wait(250)
          }
        })
        await runPhase('keyboard', async () => {
          for (let i = 0; i < 30; i++) await ui.sendKey('j', 45)
          for (let i = 0; i < 10; i++) await ui.sendKey('k', 45)
          await wait(150)
        })
        await runPhase('scroll', async () => {
          await frameWindow(true)
          const before = await ui.listScrollTop()
          for (let i = 0; i < 14; i++) {
            if (!(await ui.wheelOverList(220))) throw new Error('Could not wheel over the list')
            await wait(30)
          }
          await wait(220)
          if ((await ui.listScrollTop()) <= before) {
            wheelFallback = true
            for (let i = 0; i < 14; i++) {
              await ui.js(
                '(() => { const el = document.querySelector("[data-mail-list-scroll]"); if (el) el.scrollTop += 220; return true })()'
              )
              await wait(30)
            }
            await wait(220)
          }
          if ((await ui.listScrollTop()) <= before) throw new Error('List did not scroll')
          await frameWindow(false)
          for (const f of (await probeSnapshot())?.frames ?? []) frames.push(f.ms)
        })
        actionOrder.push('folderSwitch', 'threadOpen', 'keyboard', 'scroll')
        await wait(300)
      }

      clearInterval(resourceTimer)
      if (ingestTimer) clearInterval(ingestTimer)
      recordProgress()
      if (performance.now() - loopWindowStart >= 500) {
        loopWindows.push({
          elapsedMs: Math.round(performance.now() - windowStartPerf),
          p99Ms: round2(loop.percentile(99) / 1e6),
          maxMs: round2(loop.max / 1e6)
        })
      }
      loop.disable()
      const wallMs = Math.round(performance.now() - windowStartPerf)
      const finalSnap = metrics.snapshot()
      const loopbackAfter = loopback.stats()
      const stubStats = stubEmbed?.stats() ?? null
      const embedStatus = embeddingIndexer.getStatus()
      const pendingAtEnd = countTriagePending(db)
      console.warn = originalWarn

      const renderer = await collectRenderer(push)
      const c = finalSnap.counters
      const classify = (
        enabled: boolean,
        initialEligible: number,
        completed: number,
        pick: (p: ProgressPoint) => { completed: number; remaining: number }
      ): SubsystemProgressSummary =>
        classifySubsystemProgress({
          enabled,
          initialEligible,
          finalVerifiedCompleted: completed,
          durationMs: wallMs,
          starvationThresholdMs: 1_500,
          timeline: timeline.map((p) => ({
            elapsedMs: p.elapsedMs,
            completed: pick(p).completed,
            remaining: pick(p).remaining,
            retries: 0,
            skippedUnavailable: 0,
            blockedBreaker: 0,
            blockedBudget: 0,
            failedPermanently: 0,
            errors: 0
          }))
        })

      const triageCompleted = c['ai.job.triage.completed'] ?? 0
      const embedIndexed = c['ai.embed.indexed'] ?? 0
      let backendUsed: ContentionLaunchReport['modelResource']['backendUsed'] = 'not_used'
      if (workerFallback) backendUsed = 'in_process_fallback'
      else if (embedIndexed > 0) {
        backendUsed =
          embeddingRoute === 'production_onnx_worker' ? 'worker_thread' : 'in_process_stub'
      }
      const embedBatch = finalSnap.timings.find((t) => t.name === 'ai.embed.batch') ?? null
      const kind: ModelResourceKind =
        embeddingRoute === 'production_onnx_worker'
          ? 'production_onnx_worker_thread'
          : spec.triage && embeddingRoute
            ? 'mixed_mock'
            : spec.triage
              ? 'loopback_chat_mock'
              : embeddingRoute
                ? 'stub_embedding'
                : 'none'

      const report: ContentionLaunchReport = {
        format: 'noctua-foreground-contention/1',
        status: 'completed',
        unavailableReason: null,
        createdAt: new Date().toISOString(),
        labels: labelsFor(spec, embeddingRoute),
        config: configBlock(config),
        isolation,
        dataset: {
          syntheticMessages: config.messages,
          seededMs,
          initialTriagePending,
          initialEmbedPending
        },
        window: { wallMs, rounds: config.rounds, actionOrder, wheelFallback },
        interactions: {},
        interactionSamples,
        renders,
        frames: dist(frames),
        longTasks: renderer.longTasks ?? { count: 0, totalMs: 0, maxMs: 0, recent: [] },
        mainLoop: {
          resolutionMs: 1,
          windowMs: LOOP_WINDOW_MS,
          windows: loopWindows,
          p99MaxMs: loopWindows.length
            ? round2(Math.max(...loopWindows.map((w) => w.p99Ms)))
            : null,
          p99MedianMs: loopWindows.length
            ? percentileOf(
                loopWindows.map((w) => w.p99Ms),
                0.5
              )
            : null,
          maxMs: loopWindows.length ? round2(Math.max(...loopWindows.map((w) => w.maxMs))) : null
        },
        appResources: {
          sampleIntervalMs: RESOURCE_SAMPLE_MS,
          samples: resourceSamples,
          summary: summarizeResources(resourceSamples)
        },
        modelResource: {
          kind,
          cpuSeparable: false,
          loopback: loopbackDelta(loopbackAfter, loopbackBefore),
          stubEmbed: stubStats
            ? {
                batches: stubStats.batches,
                texts: stubStats.texts,
                totalMs: stubStats.totalMs,
                meanBatchMs: stubStats.meanBatchMs
              }
            : null,
          embedBatch,
          backendUsed,
          note:
            embeddingRoute === 'in_process_stub'
              ? 'Stub embedding batches and the loopback chat mock run on the main process event loop: their CPU is part of mainCpuPct and cannot be separated. Their service times are configured constants, not model latency.'
              : embeddingRoute === 'production_onnx_worker'
                ? `Production embedding backend: ${backendUsed}. Batch time includes scheduling and any cold model load. App CPU and RSS include the worker and native ONNX threads. Other-thread CPU also includes unrelated Electron threads.`
                : spec.triage
                  ? 'The loopback chat mock runs on the main process event loop: its CPU is part of mainCpuPct and cannot be separated. Its service time is a configured constant, not model latency.'
                  : 'No model resource was used in this launch.'
        },
        jobProgress: {
          triage: spec.triage
            ? {
                ...classify(true, initialTriagePending, triageCompleted, (p) => ({
                  completed: p.triageCompleted,
                  remaining: p.triagePending
                })),
                started: c['ai.job.started'] ?? 0,
                pendingAtEnd
              }
            : null,
          embeddings:
            spec.embed && embeddingRoute
              ? {
                  ...classify(true, initialEmbedPending, embedIndexed, (p) => ({
                    completed: p.embedIndexed,
                    remaining: p.embedPending
                  })),
                  indexed: embedIndexed,
                  messages: c['ai.embed.messages'] ?? 0,
                  pendingAtEnd: embedStatus.pending
                }
              : null,
          ingest: spec.ingest ? { replayedMessages: ingestReplayed, batches: ingestBatches } : null,
          aiAnnotatedPushes: c['push.ai:annotated'] ?? 0,
          messagesChangedPushes: c['push.messages:changed'] ?? 0,
          timeline
        },
        mainMetrics: {
          counters: c,
          gauges: finalSnap.gauges,
          ipcTimings: finalSnap.timings.filter((t) => t.name.startsWith('ipc.')),
          aiTimings: finalSnap.timings.filter((t) => t.name.startsWith('ai.'))
        },
        rendererIpc: renderer.ipc ?? [],
        rendererCounters: { ...(renderer.counters ?? {}) },
        performanceBudgets: diagnostics.status().budgets,
        caveats: [
          'Mock scenarios (labels.model = mock) measure the app-side path only: scheduling, SQLCipher/WAL writes, IPC pushes and renderer invalidation. They are not inference evidence and contain no model CPU/GPU cost.',
          'Interaction percentiles are exact nearest-rank values over the kept samples of this launch; across launches use the aggregated report (scripts/perf-contention.mjs).',
          `Main-loop p99/max come from a 1 ms event-loop histogram read every ${LOOP_WINDOW_MS} ms during the window.`,
          "The sync part of sync_ai is an ingest replay (production ingest + production push path with the engine callback's coalesced kicks); no IMAP connection or network sync is exercised.",
          'The follow-up radar scan and the setup phase run before the window; counters, loopback and stub stats start at the window start.',
          'Idle and embed-only launches use the identical inbox with no pending triage work (the discovery of the setup phase is pre-completed), so the production queue kick that follows a read-marking click has nothing to do; triage launches leave the synthetic backlog pending.'
        ]
      }
      for (const sample of renderer.samples ?? []) {
        if (!sample.name.startsWith('ui.')) continue
        const list = (interactionSamples[sample.name] ??= [])
        if (list.length < MAX_RAW_SAMPLES) list.push(sample.ms)
      }
      for (const [key, values] of Object.entries(interactionSamples)) {
        report.interactions[key] = dist(values)
      }
      const textRequests =
        (c['ai.provider.request.chat.background'] ?? 0) +
        (c['ai.provider.request.chat.foreground'] ?? 0)
      const loopbackSeen = report.modelResource.loopback?.requestsReceived ?? 0
      const missing = [
        (interactionSamples['probe.folderSwitch.pointer']?.length ?? 0) !== config.rounds * 5
          ? 'missing observed mailbox tab input'
          : null,
        (interactionSamples['probe.threadOpen.pointer']?.length ?? 0) !== config.rounds * 8
          ? 'missing observed thread row input'
          : null,
        (interactionSamples['probe.keyboard.key']?.length ?? 0) !==
        Math.min(config.rounds * 40, MAX_RAW_SAMPLES)
          ? 'missing observed keyboard input'
          : null,
        ['ipc.threads:list', 'ipc.threads:get'].some(
          (name) => !finalSnap.timings.some((t) => t.name === name && t.count > 0)
        )
          ? 'missing expected mail IPC timings'
          : null,
        report.appResources.summary.sqlCalls === 0 ? 'missing native SQL samples' : null,
        spec.triage && (!triageCompleted || !loopbackSeen)
          ? 'triage made no progress through loopback'
          : null,
        spec.embed && !embedIndexed ? 'embedding indexer made no progress' : null,
        spec.ingest && !ingestReplayed ? 'sync replay ingested no messages' : null,
        !spec.triage && triageCompleted ? 'unexpected triage replay' : null,
        !spec.embed && embedIndexed ? 'unexpected embedding replay' : null,
        embeddingRoute === 'production_onnx_worker' && backendUsed !== 'worker_thread'
          ? 'production embedding worker did not complete the run'
          : null
      ].filter(Boolean)
      if (textRequests > loopbackSeen) {
        report.caveats.push(
          `At capture the app had admitted ${textRequests} chat requests and the mock had received ${loopbackSeen}.`
        )
      }
      if (missing.length > 0) {
        report.status = 'failed'
        report.unavailableReason = missing.join(', ')
      }
      writeReport(report, outPath)
      exitWith(report.status === 'completed' ? 0 : 1)
    } catch (error) {
      console.error('[contention] FAILED:', error)
      try {
        writeReport(
          buildEmptyContentionReport(
            'failed',
            error instanceof Error ? error.message : String(error),
            config,
            activeSpec,
            null,
            isolation
          ),
          outPath
        )
      } catch {
        // the report is best effort; the exit code carries the failure
      }
      exitWith(1)
    }
  })()
}
