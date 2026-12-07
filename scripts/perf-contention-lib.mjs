// Pure aggregation for the integrated foreground/background contention run
// (scripts/perf-contention.mjs). No I/O: every function takes launch reports
// (noctua-foreground-contention/1) and returns plain data, so the percentiles,
// deltas and sample-size rules are unit-tested independently of Electron.

export const CONTENTION_SCENARIOS = ['idle', 'triage', 'embed', 'ai', 'sync_ai']

/** Fair-measurement protocol (docs/DIAGNOSTICS.md): >= 30 samples per scenario, >= 50 for p99. */
export const MIN_SAMPLES_P50_P95 = 30
export const MIN_SAMPLES_P99 = 50

const round2 = (v) => Math.round(v * 100) / 100

/** Exact nearest-rank percentile (same rule as the app's budgets); null when empty. */
export function percentile(values, q) {
  if (!values || values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.ceil(Math.min(1, Math.max(0, q)) * sorted.length)
  return round2(sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))])
}

export function dist(values) {
  if (!values || values.length === 0) {
    return { count: 0, meanMs: null, p50Ms: null, p95Ms: null, p99Ms: null, maxMs: null }
  }
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  return {
    count: values.length,
    meanMs: round2(mean),
    p50Ms: percentile(values, 0.5),
    p95Ms: percentile(values, 0.95),
    p99Ms: percentile(values, 0.99),
    maxMs: percentile(values, 1)
  }
}

export function sufficient(count) {
  return {
    p50: count >= MIN_SAMPLES_P50_P95,
    p95: count >= MIN_SAMPLES_P50_P95,
    p99: count >= MIN_SAMPLES_P99
  }
}

const mean = (values) => {
  const v = values.filter((x) => typeof x === 'number' && Number.isFinite(x))
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
}
const sum = (values) => values.reduce((a, b) => a + (b ?? 0), 0)
const max = (values) => {
  const v = values.filter((x) => typeof x === 'number' && Number.isFinite(x))
  return v.length ? Math.max(...v) : null
}

/** One launch report (completed or not) as the aggregator sees it. */
export function launchEntry(file, report, exitCode, scenario = null) {
  if (!report || report.format !== 'noctua-foreground-contention/1') {
    return { file, exitCode, status: 'missing', scenario, reason: 'no launch report written' }
  }
  return {
    file,
    exitCode,
    status: report.status,
    scenario: report.labels?.scenario ?? null,
    reason: report.unavailableReason ?? null,
    report
  }
}

/**
 * Pools the exact interaction samples of all completed launches per scenario
 * and summarises the other per-launch figures (never mixing mock and real
 * launches into one pool: they are keyed by their model label).
 */
export function poolScenario(launches) {
  const completed = launches.filter((l) => l.status === 'completed')
  if (completed.length === 0) return null
  const modelLabels = [...new Set(completed.map((l) => l.report.labels.model))]
  const samples = {}
  const renders = {}
  for (const launch of completed) {
    for (const [name, values] of Object.entries(launch.report.interactionSamples ?? {})) {
      const list = (samples[name] ??= [])
      list.push(...values)
    }
    for (const [name, count] of Object.entries(launch.report.renders ?? {})) {
      renders[name] = (renders[name] ?? 0) + count
    }
  }
  const interactions = {}
  for (const [name, values] of Object.entries(samples)) interactions[name] = dist(values)

  const perLaunch = completed.map((l) => l.report)
  const loopP99 = perLaunch.map((r) => r.mainLoop?.p99MaxMs).filter((v) => v !== null && v !== undefined)
  const loopMax = perLaunch.map((r) => r.mainLoop?.maxMs).filter((v) => v !== null && v !== undefined)
  const summaryOf = (key) => mean(perLaunch.map((r) => r.appResources?.summary?.[key]))
  const progress = (sub, key) => sum(perLaunch.map((r) => r.jobProgress?.[sub]?.[key] ?? 0))
  // Raw frame deltas stay in the launch reports; the pool keeps count and the
  // worst per-launch p95/max (a conservative bound, labelled as such).
  const frames = {
    count: sum(perLaunch.map((r) => r.frames?.count ?? 0)),
    p95MaxOfLaunchesMs: max(perLaunch.map((r) => r.frames?.p95Ms)),
    p99MaxOfLaunchesMs: max(perLaunch.map((r) => r.frames?.p99Ms)),
    maxMs: max(perLaunch.map((r) => r.frames?.maxMs))
  }

  return {
    launches: completed.length,
    modelLabels,
    wallMsTotal: sum(perLaunch.map((r) => r.window?.wallMs ?? 0)),
    interactions,
    interactionSamples: samples,
    frames,
    longTasks: {
      count: sum(perLaunch.map((r) => r.longTasks?.count ?? 0)),
      totalMs: round2(sum(perLaunch.map((r) => r.longTasks?.totalMs ?? 0))),
      maxMs: max(perLaunch.map((r) => r.longTasks?.maxMs ?? 0))
    },
    renders,
    mainLoop: {
      windowMs: perLaunch[0].mainLoop?.windowMs ?? null,
      p99MaxMs: max(loopP99),
      p99MedianOfLaunchMaxMs: dist(loopP99).p50Ms,
      maxMs: max(loopMax)
    },
    appResources: {
      mainCpuMeanPct: round2(summaryOf('mainCpuMeanPct') ?? 0),
      mainCpuMaxPct: round2(max(perLaunch.map((r) => r.appResources?.summary?.mainCpuMaxPct)) ?? 0),
      mainThreadCpuMeanPct: summaryOf('mainThreadCpuMeanPct'),
      otherThreadsCpuMeanPct: summaryOf('otherThreadsCpuMeanPct'),
      otherThreadsCpuMaxPct: max(perLaunch.map((r) => r.appResources?.summary?.otherThreadsCpuMaxPct)),
      appCpuMeanPct: summaryOf('appCpuMeanPct'),
      rendererCpuMeanPct: summaryOf('rendererCpuMeanPct'),
      gpuCpuMeanPct: summaryOf('gpuCpuMeanPct'),
      rssMaxMb: max(perLaunch.map((r) => r.appResources?.summary?.rssMaxMb)),
      appMemMaxMb: max(perLaunch.map((r) => r.appResources?.summary?.appMemMaxMb)),
      sqlCalls: sum(perLaunch.map((r) => r.appResources?.summary?.sqlCalls ?? 0)),
      sqlMs: sum(perLaunch.map((r) => r.appResources?.summary?.sqlMs ?? 0)),
      ipcCalls: sum(perLaunch.map((r) => r.appResources?.summary?.ipcCalls ?? 0)),
      ipcMs: sum(perLaunch.map((r) => r.appResources?.summary?.ipcMs ?? 0))
    },
    modelResource: {
      kind: perLaunch[0].modelResource?.kind ?? 'none',
      cpuSeparable: perLaunch[0].modelResource?.cpuSeparable ?? false,
      backendUsed: [...new Set(perLaunch.map((r) => r.modelResource?.backendUsed))],
      loopbackRequests: sum(perLaunch.map((r) => r.modelResource?.loopback?.requestsReceived ?? 0)),
      loopbackServerMs: round2(sum(perLaunch.map((r) => r.modelResource?.loopback?.totalServerMs ?? 0))),
      stubBatches: sum(perLaunch.map((r) => r.modelResource?.stubEmbed?.batches ?? 0)),
      embedBatch: perLaunch.map((r) => r.modelResource?.embedBatch).filter(Boolean)
    },
    jobProgress: {
      triage: {
        started: progress('triage', 'started'),
        completed: progress('triage', 'completed'),
        pendingAtEnd: progress('triage', 'pendingAtEnd'),
        starvation: [...new Set(perLaunch.map((r) => r.jobProgress?.triage?.starvation ?? 'n/a'))]
      },
      embeddings: {
        indexed: progress('embeddings', 'indexed'),
        pendingAtEnd: progress('embeddings', 'pendingAtEnd'),
        starvation: [...new Set(perLaunch.map((r) => r.jobProgress?.embeddings?.starvation ?? 'n/a'))]
      },
      ingest: {
        replayedMessages: sum(perLaunch.map((r) => r.jobProgress?.ingest?.replayedMessages ?? 0)),
        batches: sum(perLaunch.map((r) => r.jobProgress?.ingest?.batches ?? 0))
      },
      aiAnnotatedPushes: sum(perLaunch.map((r) => r.jobProgress?.aiAnnotatedPushes ?? 0)),
      messagesChangedPushes: sum(perLaunch.map((r) => r.jobProgress?.messagesChangedPushes ?? 0))
    },
    wheelFallback: perLaunch.some((r) => r.window?.wheelFallback)
  }
}

/**
 * Idle-vs-active deltas per interaction metric: exact p50/p95/p99 of the pooled
 * samples, the delta, and whether the sample counts are sufficient for each
 * percentile. Launches whose model label differs from the baseline's are
 * compared against a baseline of the same label only.
 */
export function compareScenarios(pools) {
  // The baseline pool may be keyed "idle" or carry a label suffix such as
  // "idle|none", so match on the scenario name rather than the exact key.
  const baselineKey = Object.keys(pools).find((key) => key === 'idle' || key.startsWith('idle|'))
  const baseline = baselineKey ? pools[baselineKey] : undefined
  if (!baseline) return []
  const out = []
  for (const [scenario, pool] of Object.entries(pools)) {
    if (scenario === baselineKey) continue
    const deltas = []
    for (const [name, active] of Object.entries(pool.interactions)) {
      const idle = baseline.interactions[name]
      if (!idle) continue
      const delta = (key) =>
        active[key] === null || idle[key] === null ? null : round2(active[key] - idle[key])
      deltas.push({
        metric: name,
        idle,
        active,
        deltaP50Ms: delta('p50Ms'),
        deltaP95Ms: delta('p95Ms'),
        deltaP99Ms: delta('p99Ms'),
        sufficient: {
          idle: sufficient(idle.count),
          active: sufficient(active.count)
        }
      })
    }
    const sub = (key) => {
      const a = pool.appResources[key]
      const b = baseline.appResources[key]
      return a === null || a === undefined || b === null || b === undefined ? null : round2(a - b)
    }
    out.push({
      // Pooled keys keep their label suffix ("triage|mock"); the comparison
      // reports the bare scenario name, with the model labels carried below.
      scenario: scenario.split('|')[0],
      scenarioKey: scenario,
      labels: {
        baseline: { background: 'idle', model: baseline.modelLabels.join('+') },
        active: { background: 'load', model: pool.modelLabels.join('+') }
      },
      launches: { idle: baseline.launches, active: pool.launches },
      interactionDeltas: deltas,
      mainLoop: {
        idleP99MaxMs: baseline.mainLoop.p99MaxMs,
        activeP99MaxMs: pool.mainLoop.p99MaxMs,
        deltaP99MaxMs:
          baseline.mainLoop.p99MaxMs !== null && pool.mainLoop.p99MaxMs !== null
            ? round2(pool.mainLoop.p99MaxMs - baseline.mainLoop.p99MaxMs)
            : null
      },
      appResourcesDelta: {
        mainCpuMeanPct: sub('mainCpuMeanPct'),
        appCpuMeanPct: sub('appCpuMeanPct'),
        rendererCpuPct: sub('rendererCpuMeanPct'),
        otherThreadsCpuMeanPct: sub('otherThreadsCpuMeanPct'),
        sqlMs: sub('sqlMs'),
        ipcMs: sub('ipcMs')
      },
      longTasks: { idle: baseline.longTasks, active: pool.longTasks },
      frames: { idle: baseline.frames, active: pool.frames },
      jobProgress: pool.jobProgress,
      modelResource: pool.modelResource
    })
  }
  return out
}

/** Complete aggregation over every launch entry of one run. */
export function aggregateLaunches(entries) {
  const completed = entries.filter((e) => e.status === 'completed')
  const byScenario = {}
  for (const e of completed) {
    const key = e.scenario
    if (!key) continue
    // mock and real launches of one scenario never share a pool
    const poolKey = `${key}|${e.report.labels.model}`
    ;(byScenario[poolKey] ??= []).push(e)
  }
  const pools = {}
  for (const [poolKey, list] of Object.entries(byScenario)) {
    pools[poolKey] = poolScenario(list)
  }
  const comparisons = compareScenarios(pools)
  return {
    format: 'noctua-foreground-contention-aggregate/1',
    createdAt: new Date().toISOString(),
    launchCount: entries.length,
    completedLaunches: completed.length,
    // not completed, not a measurement: reported, never aggregated
    failedLaunches: entries
      .filter((e) => e.status !== 'completed')
      .map((e) => ({ file: e.file, scenario: e.scenario, status: e.status, exitCode: e.exitCode, reason: e.reason })),
    scenarios: Object.fromEntries(
      Object.entries(pools).map(([key, pool]) => [
        key,
        {
          launches: pool.launches,
          modelLabels: pool.modelLabels,
          wallMsTotal: pool.wallMsTotal,
          interactions: pool.interactions,
          frames: pool.frames,
          longTasks: pool.longTasks,
          renders: pool.renders,
          mainLoop: pool.mainLoop,
          appResources: pool.appResources,
          modelResource: pool.modelResource,
          jobProgress: pool.jobProgress,
          wheelFallback: pool.wheelFallback
        }
      ])
    ),
    comparisons
  }
}

const fmt = (v) => (v === null || v === undefined ? '–' : String(v))

function cell(d) {
  if (!d || d.count === 0) return '–'
  const enough = sufficient(d.count)
  return `${fmt(enough.p50 ? d.p50Ms : null)} / ${fmt(enough.p95 ? d.p95Ms : null)} / ${fmt(enough.p99 ? d.p99Ms : null)} (n=${d.count})`
}

/** Human-readable report (Markdown) of one aggregation. */
export function renderMarkdown(agg, meta = {}) {
  const lines = []
  const pools = agg.scenarios
  const keys = Object.keys(pools)
  const idleKey = keys.find((k) => k.startsWith('idle|'))
  const idle = idleKey ? pools[idleKey] : null
  const metricNames = [...new Set(keys.flatMap((k) => Object.keys(pools[k].interactions)))].sort()
  const labelOf = (key) => {
    const [scenario, model] = key.split('|')
    return model === 'mock' || model === 'real' ? `${scenario} (${model})` : scenario
  }
  lines.push('# Foreground contention run — integrated Electron measurement', '')
  if (meta.generatedAt) lines.push(`Generated: ${meta.generatedAt}`, '')
  lines.push(
    `Launches: ${agg.launchCount} total, ${agg.completedLaunches} completed, ${agg.failedLaunches.length} not completed.`
  )
  lines.push('')
  lines.push(
    'Each cell shows p50 / p95 / p99 in ms over the pooled renderer-clock samples. A dash indicates missing or insufficient samples (30 for p50/p95, 50 for p99).'
  )
  lines.push('')
  lines.push('| Interaction | ' + keys.map(labelOf).join(' | ') + ' |')
  lines.push('| --- | ' + keys.map(() => '---:').join(' | ') + ' |')
  for (const name of metricNames) {
    lines.push(`| ${name} | ${keys.map((k) => cell(pools[k].interactions[name])).join(' | ')} |`)
  }
  lines.push('')
  lines.push('## Deltas vs idle (active − idle)', '')
  for (const cmp of agg.comparisons) {
    lines.push(`### ${labelOf(`${cmp.scenario}|${cmp.labels.active.model}`)} vs idle (${cmp.labels.baseline.model})`, '')
    lines.push('| Interaction | Δp50 | Δp95 | Δp99 | sufficient (idle / active) |')
    lines.push('| --- | ---: | ---: | ---: | --- |')
    for (const d of cmp.interactionDeltas) {
      const s = (x) => `p50 ${x.p50 ? '✓' : '✗'} · p95 ${x.p95 ? '✓' : '✗'} · p99 ${x.p99 ? '✓' : '✗'}`
      lines.push(
        `| ${d.metric} | ${fmt(d.sufficient.idle.p50 && d.sufficient.active.p50 ? d.deltaP50Ms : null)} | ${fmt(d.sufficient.idle.p95 && d.sufficient.active.p95 ? d.deltaP95Ms : null)} | ${fmt(d.sufficient.idle.p99 && d.sufficient.active.p99 ? d.deltaP99Ms : null)} | ${s(d.sufficient.idle)} / ${s(d.sufficient.active)} |`
      )
    }
    lines.push('')
    const r = cmp.appResourcesDelta
    lines.push(
      `- Main-loop p99 (max of 2 s windows): idle ${fmt(cmp.mainLoop.idleP99MaxMs)} ms → active ${fmt(cmp.mainLoop.activeP99MaxMs)} ms (Δ ${fmt(cmp.mainLoop.deltaP99MaxMs)} ms).`
    )
    lines.push(
      `- App CPU mean: main ${fmt(pools[`${cmp.scenario}|${cmp.labels.active.model}`]?.appResources.mainCpuMeanPct)} %, all processes ${fmt(pools[`${cmp.scenario}|${cmp.labels.active.model}`]?.appResources.appCpuMeanPct)} % (Δ main ${fmt(r.mainCpuMeanPct)} pp, Δ app ${fmt(r.appCpuMeanPct)} pp).`
    )
    const mr = cmp.modelResource
    lines.push(
      `- Model resource (${mr.kind}, CPU separable: ${mr.cpuSeparable}): loopback requests ${mr.loopbackRequests}, mock busy ${mr.loopbackServerMs} ms, stub batches ${mr.stubBatches}, backend ${mr.backendUsed.join('+')}.`
    )
    const jp = cmp.jobProgress
    const triage = jp.triage
    const emb = jp.embeddings
    lines.push(
      `- Job progress: triage started ${triage.started}, completed ${triage.completed}, pending at end ${triage.pendingAtEnd} (starvation: ${triage.starvation.join('+') || 'n/a'}); embeddings indexed ${emb.indexed}, pending at end ${emb.pendingAtEnd} (starvation: ${emb.starvation.join('+') || 'n/a'}); ingest replayed ${jp.ingest.replayedMessages} messages in ${jp.ingest.batches} bursts; ai:annotated pushes ${jp.aiAnnotatedPushes}, messages:changed pushes ${jp.messagesChangedPushes}.`
    )
    lines.push(
      `- Renderer long tasks (> 50 ms): idle ${cmp.longTasks.idle.count} (max ${fmt(cmp.longTasks.idle.maxMs)} ms) → active ${cmp.longTasks.active.count} (max ${fmt(cmp.longTasks.active.maxMs)} ms).`
    )
    lines.push('')
  }
  if (idle) {
    lines.push('## Idle baseline', '')
    lines.push(
      `- Main-loop p99 (max of 2 s windows): ${fmt(idle.mainLoop.p99MaxMs)} ms; max ${fmt(idle.mainLoop.maxMs)} ms. App CPU mean: main ${fmt(idle.appResources.mainCpuMeanPct)} %, all processes ${fmt(idle.appResources.appCpuMeanPct)} %; RSS max ${fmt(idle.appResources.rssMaxMb)} MB. Long tasks: ${idle.longTasks.count}.`
    )
    lines.push('')
  }
  if (agg.failedLaunches.length > 0) {
    lines.push('## Launches that did not complete (not measurements)', '')
    for (const f of agg.failedLaunches) {
      lines.push(`- ${f.file}: ${f.status}${f.scenario ? ` (${f.scenario})` : ''}, exit ${f.exitCode}${f.reason ? ` — ${f.reason}` : ''}`)
    }
    lines.push('')
  }
  lines.push('## Labels', '')
  lines.push(
    '- background: idle = no background replay during the window; load = background replay active.',
    '- model: mock = deterministic loopback/stub backends; measures the app-side path only (scheduling, SQLCipher/WAL writes, IPC, renderer invalidation), not inference. real = production embedding worker on a verified offline cache.',
    '- triage: none | loopback_chat_mock. embedding: none | in_process_stub | production_onnx_worker. sync: none | ingest_replay (production ingest + push path, no IMAP).'
  )
  lines.push('')
  return lines.join('\n')
}
