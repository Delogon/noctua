# Performance diagnostics

Noctua can measure where time and CPU go, so that "it gets slow with a big mailbox" turns into
numbers. Everything is measured and stored **on the device**. Nothing is uploaded. The user exports
a ZIP on request and decides whether to share it.

Settings → Tech → **12 · Performance diagnostics**.

## Three kinds of numbers

The measurements answer different questions, run on different clocks and must not be mixed. Every
number in this document says which kind it is.

| Kind                         | Question                                                                                  | Source                                                                                                                                                      | What it is not                                                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Database-side microbenchmark | What does an operation cost on the main thread, and how does it grow with the mailbox?    | "Run benchmark"; `pnpm test:perf`, profiles below (synthetic mailbox)                                                                                       | Main-process SQL and JS only; no IPC, React, paint or Electron. A query time is not a UI latency.                    |
| Interaction paint timing     | How long from a click or a key to the painted result?                                     | Foreground instrumentation (`startup.renderer.*`, `ui.*`); `scripts/perf-smoke.mjs`                                                                         | Renderer clock; includes IPC, SQL, React commit and paint. Ends at the committed frame, not at the pixels on screen. |
| Whole-machine AI load        | What do background triage and embedding do to a foreground request, the CPU and progress? | AI contention replay (`test/local/ai-contention.local.test.ts`, `scripts/perf-contention.mjs`); `ai.provider.*`, `ai.job.*`, `ai.embed.*` in `metrics.json` | The loopback mock shows app scheduling, never the speed of a model. Real models need an offline model cache.         |

The time series (`samples.json`) and the performance budgets sit across all three: they say how
loaded the processes were while the numbers above were taken.

## Six questions, six sets of numbers

A slow app can be slow for six different reasons. Each has its own metrics, and none stands in for
another.

- **Startup: when is the inbox usable?** `startup.main.*` carries the process up to the window;
  `startup.main.inboxUsable` and `startup.renderer.firstInboxPaint` mark the moment the inbox is
  usable, each on its own clock. A shown window is not an inbox, and the renderer time alone is not
  the launch time.
- **Foreground responsiveness: click to painted result.** `ui.folderNav.paint*`,
  `ui.threadOpen.paint*`, `ipc.*` in `metrics.json`, IPC round trips in `renderer.json`. A paint
  includes IPC, React and paint; SQL time alone says nothing about it.
- **Main-process jank: how long is the main loop blocked?** Event-loop delay in `samples.json`
  (5 s windows), the slow log from 100 ms, the budget "main loop delay", outliers in `ipc.*`.
  `mail.parse` is wall time; blocked rendering is the next item.
- **Renderer jank: how long is the UI thread blocked?** Long tasks over 50 ms in `renderer.json`;
  frame deltas of the smoke (`phases`).
- **Resource use: CPU and memory over time.** `samples.json`: main CPU, RSS, heap, CPU and memory
  of all Electron processes, SQL and IPC per interval; sizes in `dataset.json`. Low CPU with no
  progress belongs to the next question.
- **Background progress: do sync, triage and indexing advance?** Counters `ai.job.*`,
  `ai.embed.indexed`, `ai.embed.messages`, `sync.bodies.bytes`; gauges `ai.queue.running`,
  `ai.queue.pausedUntilMs`, `ai.embed.running`; `sync.folder` and `sync.bodies.pass`;
  `ai.provider.queued.*`; throughput and starvation class of the replay. A quiet queue is not a
  finished one: `ai.queue.pausedUntilMs` (circuit breaker), `ai.queue.blocked.budget` and
  `ai.embed.skippedUnavailable` say why nothing runs.

## What is measured

| Layer               | What                                                                                                                                                                                                                                                                                | Where                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| SQL                 | every statement on the main connection: compile time, run time, rows, count, keyed by **normalized SQL** (literals → `?`, lists → `?…`; parameter values are never kept). `iterate()` is not timed; the benchmark uses it only for the query plan.                                  | `src/main/diagnostics/db-profiler.ts`                                  |
| IPC                 | handler time per channel (`ipc.<channel>`, without input/output validation), errors per channel (`ipc.errors.<channel>`); renderer round trip per channel, including serialization (`renderer.json` → `ipc`)                                                                        | `src/main/ipc/register.ts`, `src/renderer/src/lib/ipc.ts`              |
| Push                | count per push channel (`push.<channel>`); `events.messagesChanged` and the thread keys it carried (`events.messagesChanged.threadKeys`)                                                                                                                                            | `src/main/index.ts`, `register.ts`                                     |
| Sync                | `sync.folder`, `sync.incremental.newMessages`, `sync.incremental.flags` (meta `uids`, `changedThreads`, `vanished`), `sync.ingestBatch`, `sync.backfill.envelopeChunk`, `sync.bodies.pass/fetchChunk/fetchOne/store`, `mail.parse`                                                  | `src/main/sync/account-syncer.ts`                                      |
| Contacts            | `db.contacts.ensureSynced`, `db.contacts.reconcileDelta`: an incremental reconciliation of the contact statistics; a full rebuild is sliced and yields between slices                                                                                                               | `src/main/db/repos/contacts.ts`, `account-syncer.ts`                   |
| AI                  | `ai.queue.discover`, `ai.job.triage`, `ai.job.events`, `ai.embed.pendingQuery/batch/writeTx/ensureStates/cleanupOrphans` (`batch` is the round trip to the worker thread); per request to a local model `ai.provider.request/wait/service.<kind>.<lane>` and in-flight/queue gauges | `src/main/ai/queue.ts`, `embeddings.ts`, `local-resource-gate.ts`      |
| Thread list         | `db.threads.topKeys` (meta `folders`, `scanned`, `picked`), `db.threads.buildItems`                                                                                                                                                                                                 | `src/main/db/repos/threads.ts`                                         |
| Database            | `db.optimize` (planner statistics: a full check a minute after startup, then every 6 h and when the database closes)                                                                                                                                                                | `src/main/db/optimize.ts`                                              |
| Startup (main)      | `startup.main.*` milestones and phase durations (names below), `startup.cleanupForwardTasks`, `startup.reindexHtmlOnly`, staged background starts `startup.background.*`                                                                                                            | `src/main/index.ts`, `src/main/startup/background-start.ts`            |
| Startup (renderer)  | `startup.renderer.*` milestones (names below)                                                                                                                                                                                                                                       | `src/renderer/src/lib/foreground-perf.ts`                              |
| Foreground          | folder/mailbox switch and thread open from trigger to committed paint: `ui.folderNav.paint[.cached/.uncached/.empty]`, `ui.threadOpen.paint[…]`, `.error` variants; counters `started/completed/cacheHit/cacheMiss/empty/error/cancelled`                                           | same                                                                   |
| Process (every 5 s) | main CPU %, RSS/heap, **event-loop delay** p50/p99/max (a blocked main loop = a UI that waits), CPU and memory of all Electron processes (renderer, GPU), SQL/IPC load in the interval                                                                                              | `src/main/diagnostics/sampler.ts`                                      |
| Renderer            | IPC round trips, long tasks (> 50 ms on the UI thread = jank, last 100 kept), JS heap, up to 500 exact timing samples                                                                                                                                                               | `src/renderer/src/lib/diagnostics.ts`                                  |
| Performance budgets | always on, also with the diagnostics switched off: p95/p99 per budget over the last launches, idle vs AI/sync load, ranking of the slowest phases and operations                                                                                                                    | `src/main/diagnostics/budgets.ts`, `src/shared/diagnostics-metrics.ts` |

Startup names. In the main process, `startup.main.moduleLoaded`, `appReady`, `readyToShow`,
`windowShown`, `didFinishLoad` and `inboxUsable` are milliseconds since the main process started;
`dbOpen`, `dbMigrate`, `servicesInit`, `windowCreate` and `windowCreateToReadyToShow` are the
duration of that phase. In the renderer, `startup.renderer.boot`, `reactMounted`,
`firstInboxResolved`, `firstInboxPaint` and `firstThreadPaint` are milliseconds since the renderer
started.

Each timing keeps count, total, max and a fixed-bucket histogram (p50/p95/p99, see
[Percentiles](#percentiles-sample-sizes-and-comparability)). Events ≥ 100 ms go to a slow log (top
100). Extra data on events is numbers/booleans only (e.g. `{ messages: 200 }`), so no string from a
mail can end up in it. Foreground timings have fixed names: the folder and thread identifiers that
match a trigger to its paint stay in memory and are never recorded.

`mail.parse` is wall time, not blocking time: postal-mime parses cooperatively, so even a 10 MB
email (≈ 300 ms) caused no measurable event-loop delay in Electron 44. A worker pool for parsing was
tried and reverted: copying the sources to the workers blocked the main thread for 100–860 ms per
batch. Check the event-loop delay, not `mail.parse`, before moving parsing off the main thread.

Overhead: two `performance.now()` calls per SQL statement and a 5-second sampler. Diagnostics can be
switched off in the panel (`diagnostics.enabled`); then the wrappers fall through to the original
calls. Two things stay on because they are cheap and local: the performance budgets, and the one-time
"inbox usable" signal that releases the background engines after startup.

## Clock boundaries

- Main process and renderer measure on their own monotonic clocks (`performance.now()`); the export
  labels them `main-monotonic-ms` and `renderer-monotonic-ms`. Values of the two are never
  subtracted or compared. `startup.main.inboxUsable` (main clock) and
  `startup.renderer.firstInboxPaint` (renderer clock) describe the same moment: the first counts from
  the start of the main process, the second from the start of the renderer.
- `startup.main.readyToShow` and `startup.main.windowShown` are the first window frame, not the first
  actionable inbox.
- `startup.renderer.firstInboxPaint` is the first inbox view with rows or an empty state. A start
  into onboarding, or a first load that is replaced, is counted
  (`startup.renderer.firstInbox.onboarding`, `.cancelled`) and has no timing.
- A paint timing ends when the frame that commits the update has run its main-thread work
  (`requestAnimationFrame`, then a `MessageChannel` task). The compositor presenting that frame and
  the asynchronous layout of the sandboxed HTML iframe are not included. One or two refresh intervals
  (16.7 ms at 60 Hz) therefore mean "next frame", not work.
- A folder switch or thread open that is replaced before it paints is counted as `ui.*.cancelled`,
  not as a short sample.
- The launch budgets score `startup.renderer.firstInboxPaint`. The time before the renderer starts
  is visible only on the main clock (`startup.main.appReady`, `startup.main.readyToShow`,
  `startup.main.inboxUsable`).
- A blocked main process shows in the event-loop delay and in `ipc.*`. SQL times alone say nothing
  about the UI.

## Benchmark

"Run benchmark" times the operations that scale with mailbox size against the real local database,
three runs each: thread list (inbox/sent/spam, 300 rows), mailbox counts, folder list, opening the
newest thread, search index status, lexical search with a fixed term, AI triage discovery and the
contact-statistics rebuild. Writing operations run inside a `SAVEPOINT` and are rolled back. For every
statement that ran, it records `EXPLAIN QUERY PLAN` and flags tables read without an index
(`SCAN x`), full index walks (`SCAN x USING INDEX i`, still O(n)) and temporary B-trees. The
"statements" column shows N+1 patterns, for example a list that runs 2,500 queries for 300 rows.
Statements are attributed per case via an `AsyncLocalStorage` context, so SQL that sync or the AI
queue runs while an async case (the search) waits is not counted toward it.

Three runs give a median and a worst case, not a percentile. The first run of a case is cold (the
pages it reads are not cached yet), runs two and three are warm.

The benchmark blocks the main process while it runs, on purpose: those queries block it the same way
in daily use.

## Synthetic large mailbox (developers)

```bash
NOCTUA_PERF_BENCH=1 NOCTUA_PERF_MESSAGES=50000 \
  NOCTUA_PERF_OUT="$PWD/test/local/out/large-mailbox-50000.json" pnpm test:perf
```

`pnpm test:perf` runs `test/local/large-mailbox.bench.local.test.ts` (skipped without
`NOCTUA_PERF_BENCH=1`). It seeds an encrypted, WAL-mode database on disk (as in the app) and runs
the benchmark cases, plus a 500-UID flag pass like `incrementalSync` and the refresh fan-out of one
`messages:changed` (list + counts + folders, main-process SQL only). The JSON result goes to
`NOCTUA_PERF_OUT` or `test/local/out/large-mailbox-<n>.json` (git-ignored).

Fixture (`test/local/large-mailbox-fixture.ts`): one IMAP account with INBOX, Sent, Archive and Junk
(70/15/13/2 % of the messages), 2,000 senders at 300 domains, about 2.6 messages per thread, an HTML
and a plain-text body of 6 × 14 words drawn from 20 words, snippets, 60 % of the inbox annotated,
random seed 42, planner statistics in place. No embeddings, contacts, attachments or calendar.
Seeding takes 2 s for 5,000 messages, 9 s for 20,000, 26 s for 50,000 and 63 s for 100,000 on the
reference machine below (a whole run 3 s, 11 s, 33 s and 89 s); the seed itself is not timed.

What the fixture does not show:

- The fixed query `"rechnung meeting"` matches 99.98 % of the messages (49,996 of 50,000). It is a
  worst case for ranking, not a typical search.
- Bodies are small and there are no attachments. One account and four folders mean the 100k run has
  one inbox of 70,055 messages and tiny other folders.
- The flag pass writes on its first run and is a no-op on runs two and three, so its median is a
  no-op.
- No warm-up is discarded.
- It runs under plain Node, not Electron: no IPC, renderer, GPU or event-loop sampling.
- `refreshFanout` is SQL only. The renderer work behind a `messages:changed` is not part of it.

### Targeted profiles on the same fixture

All three write a JSON file (`NOCTUA_PERF_OUT`). Run them on an otherwise idle machine: the
thread-list profile records the load average and marks the run `exploratoryLoadContaminated` when
the 1-minute load is 1.5 or higher.

Thread list, old and new query side by side:

```bash
NOCTUA_THREAD_LIST_BENCH=1 NOCTUA_PERF_MESSAGES=100000 NOCTUA_PERF_OUT=<file> \
  ./node_modules/.bin/vitest run test/local/thread-list.bench.local.test.ts --reporter=verbose
```

Three warm-ups that are discarded, 15 timed warm runs (`NOCTUA_PERF_WARMUP`, `NOCTUA_PERF_RUNS`) and
3 cold runs on a fresh connection (`NOCTUA_PERF_COLD_RUNS`), before and after `ANALYZE`, with an
exact parity check between the two queries, `dbstat` sizes and query plans.
`NOCTUA_PERF_MEASURE_V41_SEED=1` also measures the ingest cost of migration 041.

Search, the `search:semantic` path with isolated sub-phases:

```bash
NOCTUA_PERF_SEARCH=1 NOCTUA_PERF_MESSAGES=50000 NOCTUA_PERF_LABEL=<label> NOCTUA_PERF_OUT=<file> \
  ./node_modules/.bin/vitest run test/local/search-stall.profile.local.test.ts --reporter=verbose
```

Runs per case as given by `NOCTUA_PERF_RUNS` (default 7), cold and warm. The UI path (limit 8) and
the benchmark limit 30; common, medium, rare, address and typo-sender queries. Wall time, longest
synchronous main-thread slice (heartbeat), slices ≥ 50 ms, wait of a queued mailbox query, isolated
sub-phase timings and query plans.

Contact statistics under sync scenarios:

```bash
NOCTUA_PERF_CONTACTS=1 NOCTUA_PERF_MESSAGES=50000 NOCTUA_PERF_OUT=<file> \
  ./node_modules/.bin/vitest run test/local/contact-stats-stall.profile.local.test.ts --reporter=verbose
```

Reconnect, Sent resync, flag and move scenarios with the same heartbeat, and the legacy
four-statement rebuild next to the current code.

## Foreground smoke (developers)

```bash
./node_modules/.bin/electron-vite build
NOCTUA_PERF_SMOKE_TIMEOUT_MS=150000 node scripts/perf-smoke.mjs --out out/perf-smoke.json
```

Launches the built app with a throwaway `--user-data-dir` in the temp directory, `--use-mock-keychain`
on macOS and demo data (`NOCTUA_DEMO_SEED=1`). All inherited `NOCTUA_*` variables are removed, and
the app verifies the scratch profile before it opens the database or the Keychain. No real mail,
account, profile or provider is touched.

Fixed phase order, so that two builds can be compared run by run:

1. Wait for the first painted inbox.
2. Idle recovery window (`--recovery-ms`, default 90 s), sampled once per second: event-loop delay,
   CPU, memory, SQL/IPC load.
3. Real input events through Chromium: folder tabs, thread rows (cached, uncached, rapid clicks),
   `j`/`k`, list scroll, an invalidation burst (60 `messages:changed` + 20 `ai:annotated` while `j`
   is pressed), typing in the composer.
4. Privacy check of the export bundle and a reset check.

| Option              | Effect                                                                                                                                                                                                                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--recovery-ms N`   | Length of the idle window (default 90000, at most 180000). The launcher's own timeout is 45 s by default; raise it with `NOCTUA_PERF_SMOKE_TIMEOUT_MS` for the full window.                                                                                                                         |
| `--workload-ms N`   | Dev-only main-thread busy slice in place of the background engine starts, to show the staging of those starts.                                                                                                                                                                                      |
| `--threads N`       | Up to 2,000 synthetic single-message inbox rows in addition to the demo mailbox.                                                                                                                                                                                                                    |
| `--user-data-dir D` | Reuse a scratch profile inside the temp directory. The second launch then runs against an existing, already migrated database.                                                                                                                                                                      |
| `--local-only`      | Start with "Local only" on.                                                                                                                                                                                                                                                                         |
| `--scenario <name>` | One scenario of the [matrix below](#foreground-under-load-the-contention-matrix) instead of the plain smoke: always Local only and without the idle window. Its knobs are `--rounds`, `--messages`, `--triage-ms`, `--embed-ms`, `--ingest-ms`, `--ingest-batch`, `--settle-ms` and `--real-model`. |

The JSON (`--out`) contains `mainStartupTimings`, `mainBackgroundTimings`, `mainIpcTimings`,
`rendererTimings`, `rendererSamples` (exact values), `rendererLongTasks`, `recovery` (the per-second
samples), `burstInvalidation` (list refetches caused by the burst), `performanceBudgets`, and `phases`
with, per phase, the trigger-to-paint p50/p95 of keys, clicks, wheel and typing, React render counts
of list, rows, sheet and rail, frame deltas and long tasks.

Limits of a smoke run:

- One launch is one sample per startup phase.
- The demo mailbox has a few threads. Its accounts have no servers, so IMAP and CalDAV sync are
  skipped; the AI queue and the embedding indexer still react to the demo's `messages:changed`
  events but have no provider and no model, so their jobs end at once. The numbers are a floor for
  renderer and main-process startup, not for a large mailbox.
- The database is created in the temp directory on the first launch, and the operating system's
  cache is warm. A cold start after a reboot is not measured.
- It needs a desktop session. In a sandboxed terminal Chromium's GPU process fails and the run exits
  before the first paint.
- The render probe is inert until the harness enables it; production users pay one boolean read per
  counted render.

### Foreground under load: the contention matrix

```bash
./node_modules/.bin/electron-vite build
node scripts/perf-contention.mjs --scenarios idle,triage,embed,ai,sync_ai --repeats 3 --out test/local/out/contention
```

Each scenario gets a fresh Electron profile with Local only enabled. The app verifies the actual
temporary profile path before opening the database and uses the mock Keychain on macOS. The same
input script uses mailbox tabs, logical row positions in the virtualized list, `j`/`k`, and wheel
events. Each completed launch checks the input counts and records the `threads:list` and
`threads:get` IPC timings from the real app. The replay uses the production SQLCipher database and
seeded inbox (`--messages`, default 1,500).

| Scenario | Background replay |
| --- | --- |
| `idle` | No replay |
| `triage` | `AiQueue` and a deterministic loopback chat stub (`--triage-ms`, default 300 ms) |
| `embed` | `EmbeddingIndexer` and a deterministic embedding stub (`--embed-ms`, default 500 ms) |
| `ai` | Triage and embeddings |
| `sync_ai` | Triage, embeddings, and production ingest with renderer pushes (`--ingest-ms`, default 2,000 ms, `--ingest-batch`, default 3 messages) |

The ingest replay starts after the network fetch would finish. Each launch runs `--rounds` action
rounds (default 6), and the matrix rotates the scenario order on each repeat. Run it in a desktop
session with Electron window access so Chromium can deliver input and paint.

`report.json` and `REPORT.md` in `--out` aggregate the launches: p50/p95/p99 per scenario and the
delta against `idle` for the trigger-to-paint timings, long tasks, frames, render counts, main-loop
p99, app and model resources, job progress and starvation class, each with a mock/real/idle/load
label. The raw launch JSON files and logs stay under `launches/`. Markdown displays a percentile or
delta when each contributing scenario has at least 30 samples for p50 and p95, or 50 for p99. The
stub timings show the app-side scheduling, network transport and native database work. They carry
no inference measurements. When wheel events fail to move the viewport, the harness flags the DOM
scroll fallback in the launch report.

`--real-model <offline cache>` adds a separate embedding-only Electron launch per repeat, after
the mock matrix. Supply an independent cache containing `Xenova/multilingual-e5-base`, its
`config.json`, `tokenizer.json`, `tokenizer_config.json`, and `onnx/model_quantized.onnx`. The
production worker uses offline loading. An incomplete cache produces an `unavailable` launch
(exit 3) and the mock matrix results are still written. Worker fallback or zero indexed messages
marks the real launch as failed. Batch timings include scheduling and model load, and app CPU and
memory include the ONNX worker and its native threads.

## AI contention replay (developers)

```bash
env -u NOCTUA_MODEL_CACHE_DIR -u NOCTUA_EMBED_IN_PROCESS -u NOCTUA_LOCAL_AI_SCHEDULING \
  NOCTUA_AI_CONTENTION=1 NOCTUA_AI_CONTENTION_MESSAGES=1000 NOCTUA_AI_CONTENTION_DURATION_MS=3000 \
  NOCTUA_AI_CONTENTION_PROBE_MS=40 NOCTUA_AI_CONTENTION_TRANSPORT=loopback \
  NOCTUA_AI_CONTENTION_EMBED_MODE=in_process_stub NOCTUA_AI_CONTENTION_TRIAGE=systemone \
  NOCTUA_AI_CONTENTION_SERVER_CONCURRENCY=1 NOCTUA_AI_CONTENTION_FG_AI=1 \
  NOCTUA_AI_CONTENTION_OUT="$PWD/test/local/out/ai-contention.json" \
  pnpm exec vitest run --maxWorkers=1 test/local/ai-contention.local.test.ts
```

The real `AiQueue`, `EmbeddingIndexer` and provider client run on byte-identical copies of a
synthetic SQLCipher + WAL + sqlite-vec mailbox in a temp directory, against a loopback HTTP mock for
the text model and a sleep-based stub for embeddings. Nothing is downloaded, no profile is read.
Each run starts with an idle phase and then runs the active phases, with the same foreground probes
in all of them: mailbox list and lexical search on the main thread, a chat completion and a query
embedding through the production paths. The report gives p50/p95/p99 deltas, the queue wait at the
mock, the number of nested requests, in-flight peaks, triage and embedding throughput, a starvation
class, app-process CPU and the event-loop p99.

| Variable                                                  | Default                                 | Meaning                                                                                  |
| --------------------------------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------- |
| `NOCTUA_AI_CONTENTION`                                    | off                                     | `1` enables the run.                                                                     |
| `NOCTUA_AI_CONTENTION_MESSAGES`                           | 2000                                    | Size of the synthetic mailbox.                                                           |
| `NOCTUA_AI_CONTENTION_DURATION_MS`                        | 2500                                    | Length of each active phase.                                                             |
| `NOCTUA_AI_CONTENTION_PROBE_MS`                           | 120                                     | Interval between foreground probes.                                                      |
| `NOCTUA_AI_CONTENTION_TRANSPORT`                          | `loopback`                              | `loopback` (HTTP mock) or `injected` (client stub).                                      |
| `NOCTUA_AI_CONTENTION_TRIAGE`                             | classic                                 | `systemone`: the mock also answers the per-question decision calls (the nested fan-out). |
| `NOCTUA_AI_CONTENTION_EMBED_MODE`                         | `in_process_stub`                       | `none`, `in_process_stub` or `production_onnx`.                                          |
| `NOCTUA_AI_CONTENTION_SERVER_CONCURRENCY`                 | 0 (unlimited)                           | `1` emulates a serial local model runner.                                                |
| `NOCTUA_AI_CONTENTION_LOOPBACK_MS`                        | 20                                      | Mock service time per request.                                                           |
| `NOCTUA_AI_CONTENTION_FG_AI`                              | 0                                       | `1` sends the foreground chat and query-embedding probes.                                |
| `NOCTUA_AI_CONTENTION_FG_LATENCY_MS`                      | loopback time                           | Service time of the foreground request; 6000 stands for one long generation.             |
| `NOCTUA_AI_CONTENTION_HEAVY_FG`                           | 0                                       | `1` adds a phase with continuous foreground input.                                       |
| `NOCTUA_AI_CONTENTION_SPLIT`                              | 0                                       | `1` adds triage-only and embedding-only phases.                                          |
| `NOCTUA_AI_CONTENTION_OUT`                                | `test/local/out/ai-contention-<n>.json` | Report file.                                                                             |
| `NOCTUA_AI_CONTENTION_MODEL_CACHE_DIR`                    | –                                       | Offline model cache for `production_onnx`; an installed Noctua profile is refused.       |
| `NOCTUA_AI_CONTENTION_LOCAL_LLM_URL`, `…_LOCAL_LLM_MODEL` | –                                       | Loopback URL and model of a real local text model.                                       |

Every phase carries a scope label. `idle_baseline` and `app_scheduling_and_db_only` come from mocks
and stubs. `real_local_embedding_production_backend` and `real_local_text_and_embedding` need an
offline model cache or a local server; without one the phase is reported as `unavailable`, never as a
measurement. Mock provider and stub embedding CPU is app-side evidence, not inference evidence.

`NOCTUA_LOCAL_AI_SCHEDULING=off` runs the same build without the local-resource scheduler, for a
same-build A/B; `NOCTUA_LOCAL_AI_MAX_BACKGROUND` sets how many background requests a local text
model may serve at once (default 2; 1 always leaves a slot free). `NOCTUA_EMBED_ONNX_THREADS`,
`NOCTUA_EMBED_AC_PAUSE_MS` and `NOCTUA_EMBED_IDLE_UNLOAD_MS` are the knobs a run on the real
embedding model should compare.

## Local model check (developers)

```bash
NOCTUA_LOCAL_LLM_EVAL=1 NOCTUA_OLLAMA_URL=http://127.0.0.1:11434 \
  NOCTUA_LOCAL_MODELS=bonsai-2:9b npm run test:local-llm
```

Runs the real model test (Settings → AI → „TESTEN", i.e. `runModelTest`) against a local Ollama
server and writes `test/local/out/local-model-test-<timestamp>.json` with the verdict per model:
`reason`, the verbatim answer excerpt, `finishReason`, the number of reasoning characters and the
attempts. It answers one question: does the model deliver usable JSON under the same request shape
as the scanner (`json: true`, `temperature 0.1`, `max_tokens 1200`)?

The second case is a counter-example: a profile that is *not* marked local gets no
`reasoning_effort`, so a thinking model spends its budget on reasoning. That is what made
`bonsai-2:9b` look broken — measured here with thinking on: 10–16 s and thousands of reasoning
characters, sometimes an empty answer; with thinking off: 221 ms and correct JSON. The check passes
when the failure is at least diagnosed as `thinking-only` rather than "no JSON".

### Token budgets and thinking (measured 2026-12-07, `bonsai-2:9b`)

Same machine and model, two request shapes:

| request | output tokens | time | answer |
|---|---|---|---|
| triage JSON, thinking off, budget 1200 — short mail | 105 | 1.6 s | valid JSON |
| triage JSON, thinking off — newsletter | 76 | 1.2 s | valid JSON |
| triage JSON, thinking off — long invoice mail | 156 | 2.3 s | valid JSON |
| triage JSON, thinking **on**, budget 1200 | 1,200 (cut off) | 16 s | none |
| draft, thinking off, budget 1500 | 14 | 0.3 s | vague, partly invented |
| draft, thinking on, budget 4000 | 4,000 (cut off) | 53 s | none |
| draft, thinking on, budget 8000 | 6,493 | 90 s | correct, 36 characters |

Three consequences, which the code follows:

1. **1200 tokens is not the bottleneck for triage** — the answers use 76–156. Raising the budget does
   not rescue a thinking model either; it needs 2,500–6,500 tokens for the same answer.
2. **`reasoning_effort: low/medium/high` is not a dial on this model.** All three levels behave like
   "on": 10,000 characters of reasoning and no answer within 2,500 tokens. Only `none` takes effect.
3. **Thinking helps writing, but is too expensive to default to**: 50–90 s per draft instead of 0.3 s.
   The adapter therefore keeps it off for local providers, and a reply that comes back empty after
   thinking is retried once with reasoning off — so an answer always arrives.

Settings → AI → „Thinking models“ (`ai.localThinking = writing`) allows thinking for **reply drafts
only** on local providers, and raises their budget to 8,000 tokens so the answer still fits after the
reasoning. The composer then shows „Die Eule denkt nach" while the model works (throttled
`ai:draftChunk` pings with `thinking: true`). The same request path, measured end to end through
`runModelTest`/the adapter: thinking on → 11,506 reasoning characters, 40.9 s, one draft; thinking
off → 0.3 s. `npm run test:local-llm` covers both.

## Export

"Export diagnostics (.zip)" asks where to save, optionally runs the benchmark first, and writes:

| File             | Content                                                                                                                                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `README.txt`     | what is and is not inside, and the clock boundaries                                                                                                                                                            |
| `manifest.json`  | app/Electron/Chrome/Node/SQLite versions, OS release, CPU model and count, RAM                                                                                                                                 |
| `metrics.json`   | timings, SQL statistics, counters, gauges, slow log of this session; main startup phases (`main-monotonic-ms`)                                                                                                 |
| `samples.json`   | process time series (up to 1 h)                                                                                                                                                                                |
| `budgets.json`   | performance budgets: last launches (cold/warm), p95/p99 per budget, ranking of the slowest phases and operations, idle vs AI/sync load                                                                         |
| `dataset.json`   | mailbox shape, counts only: messages, threads, bodies (+ total characters), folders per role, AI jobs, index state, DB size, indexes, six performance-relevant settings; accounts as "1, 2, …" + provider type |
| `benchmark.json` | benchmark cases and query plans (only if the benchmark ran)                                                                                                                                                    |
| `renderer.json`  | renderer IPC round-trips, startup phases and folder/thread paint timings (`renderer-monotonic-ms`), counters, up to 500 exact samples, long tasks                                                              |
| `sessions/`      | the same main-process measurements from up to 5 earlier app sessions (saved every 5 min and on quit to `userData/diagnostics/`, mode 0600)                                                                     |

Renderer timings and long tasks are only in the ZIP of the current session; the session files hold
main-process metrics and samples. The budgets are also kept in `userData/diagnostics/budgets.json`
(mode 0600).

**Never included:** subjects, senders, recipients, addresses, message text, attachments, search terms,
account names, file paths, host names, keys, passwords. A test (`test/diagnostics/profiler-benchmark.test.ts`)
seeds mails with marker strings and asserts that none of them appear anywhere in the export.

"Delete measurements" resets the in-memory data, the budgets and the renderer timings, and removes
`userData/diagnostics/`.

## Percentiles, sample sizes and comparability

**Where a percentile comes from.**

- The app's p50/p95/p99 are read from fixed buckets (1, 2, 5, 10, 25, 50, 100, 250, 500, 1,000, 2,500,
  5,000, 10,000, 30,000 ms): the upper bound of the bucket that holds the percentile, capped at the
  maximum. That is good for an order of magnitude and blind below 25 ms, where every operation
  between 10 and 25 ms reads p50 = 25.
- Exact values are in `renderer.json` → `samples` (up to 500 per session) and in the `samples` arrays
  of the smoke and the profiles. The budget view and all harnesses use the nearest rank: sort
  ascending, take the value at position ⌈q · n⌉.
- Event-loop delay of the main process is sampled every 5 s with 20 ms resolution in `samples.json`:
  the maximum is exact, p50 and p99 are multiples of 20 ms. The budget view reads the p99 of 2 s
  windows with 1 ms resolution, but only while AI or sync work is in flight.
- The renderer reports long tasks of 50 ms and more. Frame deltas and the trigger-to-paint time of
  keys, wheel and typing exist only in the smoke (`phases`).

**How many samples a statement needs.**

| Samples        | What may be reported                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1–3            | Every value, or the median with min and max. No percentile. (In-app benchmark, `pnpm test:perf`.)                                                       |
| 7 and 11       | Cold and warm startup: median and maximum. (Recommended minimum: 7 cold runs, 11 warm runs after one discarded.)                                        |
| 15             | The median. A "p95" is the worst of 15, so call it that. No p99. (Thread-list profile; the recommended minimum for database profiles after 3 warm-ups.) |
| 30             | p50 and p95. The contention matrix counts them as sufficient from here; p99 is still missing.                                                           |
| 50–99          | The matrix shows a p99 from 50; below 100 it is the worst sample, so say so.                                                                            |
| 100 and more   | p99 is defined by a single sample at 100; a stable p99 needs several hundred.                                                                           |
| One per launch | Startup phases. Twenty launches give a first p95, a hundred a first p99.                                                                                |

The budget view states pass or fail from 1 sample for launches, 5 for interactions and the delta
(plus 5 idle samples), and 3 loop windows; below that it shows `insufficient`. At exactly the minimum
a p95 is still the worst sample, so a pass at the minimum is weak evidence.

**What makes two numbers comparable.**

- One machine, one build, one fixture and seed. Note the commit, whether the working tree had
  changes, and the Node or Electron version.
- Compare growth (5k → 20k → 50k → 100k) rather than absolute milliseconds across machines. The
  historical inbox list took 389 ms at 5k in a Linux container before its fix and 7.6 ms on the
  reference machine after it; the statement count (≈ 2,350 → 8) shows that the fix made the
  difference, not the machine.
- One process per sample when a percentile is wanted. Three runs inside one process share the page
  cache, and the first is cold.
- Record the load average, the power source (AC or battery), whether the operating system's cache
  was cold, and whether diagnostics or the harness were the only load.
- Keep the three kinds apart: mock-provider CPU is not inference evidence, SQL time is not paint
  time, and main and renderer clocks are never subtracted.

## Reference hardware, workloads and thresholds

**Reference machine of every number below.** Apple M5 Pro, 18 cores (6 performance, 12 efficiency),
64 GiB RAM, macOS 27.2.1, on AC. Baseline and replay under Node 26.8.1 with vitest 4.1.9; the
thread-list and search profiles under Node 25.8.2; smoke runs under Electron 44.5.1;
better-sqlite3-multiple-ciphers 13.0.3 (SQLite 3.53.4, SQLCipher), sqlite-vec 0.1.9. The host was
shared with other work during most runs (1-minute load average 2–5 on 18 cores), so the values are
upper estimates for this machine.

**Provisional device tiers** (from the architecture assessment; nothing has been measured on D1 or
D3, and the reference machine is faster than D2):

| Tier | Hardware                                                         | Power and models                                                                   |
| ---- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| D1   | Apple M1/M2 with 8 GB, or a 4-core x64 laptop                    | Battery is the gate. Local only with cached embeddings, or Apple on-device models. |
| D2   | Apple M2/M3/M4 with 16 GB, or an 8-core x64 (baseline reference) | AC. Local only, a cloud API (mocked 300 ms round trip), or a local Ollama model.   |
| D3   | Apple M3/M4 Pro/Max with 32 GB and more                          | AC. Local decision and generative model plus embeddings at the same time.          |

**Provisional workloads.** W1: 5,000 messages, one account, four folders. W2: 20,000 messages, two
accounts, 15 folders, 5 % large newsletters, 60 % triaged, 20,000 vectors, 300 calendar events.
W3: 50,000 messages, three accounts, 40 folders, 1,000 bodies and 5,000 embeddings pending, 45,000
vectors. W4: 100,000 messages for the scaling curve. The synthetic fixture matches W1–W4 in message
count only: one account, four folders, small bodies, no vectors, no calendar.

**Working rule for database-side work:** no synchronous main-thread slice above 50 ms at 50,000
messages under a matched workload, and growth from 50k to 100k close to the doubling of the data for
bounded reads.

**Budgets the app evaluates** (`src/shared/diagnostics-metrics.ts`; product targets, not
measurements). A launch is `cold` for the first window of a new process and `warm` for a further
window in a running process, decided by structure and never by a duration. History: 50 launches, the
per-operation pools of the last 10, 100 samples per pool.

| Budget             | Metric                                | Threshold  | Minimum samples     |
| ------------------ | ------------------------------------- | ---------- | ------------------- |
| Cold launch        | p95                                   | ≤ 1,500 ms | 1 launch            |
| Warm launch        | p95                                   | ≤ 750 ms   | 1 launch            |
| Cached interaction | p95 of folder switch and thread open  | ≤ 150 ms   | 5                   |
| Contention delta   | p95 with AI/sync active − p95 idle    | ≤ 50 ms    | 5 active and 5 idle |
| Main loop delay    | p99 of 2 s windows under AI/sync load | ≤ 25 ms    | 3 windows           |

`NOCTUA_PERF_BUDGET_LOCAL=1 ./node_modules/.bin/vitest run test/local/perf-budget.loop.local.test.ts --reporter=verbose`
is a local self-check of the loop monitor: it runs the production monitor against cooperative
slices and against blocking ones and prints both budget results. It is evidence, not an assertion
of speed.

**Provisional thresholds for the reference tiers** (architecture assessment; p50 / p95 / p99 in ms,
none validated on D2 yet):

| Category                                                          | W2 on D2                                            | W3 on D2                         |
| ----------------------------------------------------------------- | --------------------------------------------------- | -------------------------------- |
| Cold start to the first actionable inbox                          | 1,200 / 1,800 / 2,400                               | 1,600 / 2,500 / 3,200            |
| Warm start to the first actionable inbox                          | 600 / 900 / 1,200                                   | 800 / 1,200 / 1,600              |
| Folder or mailbox switch (list painted)                           | 40 / 80 / 120                                       | 80 / 150 / 220                   |
| Thread open, cached body, 1–5 messages                            | 35 / 70 / 110                                       | 45 / 90 / 140                    |
| Thread open, uncached body (mock IMAP, 50 ms)                     | 150 / 300 / 500                                     | 200 / 400 / 700                  |
| Key, filter and typing response                                   | 16 / 32 / 50                                        | 16 / 35 / 55                     |
| Interactive search, cached model                                  | 80 / 160 / 250                                      | 150 / 300 / 450                  |
| Foreground latency delta with AI and sync active                  | +15 / +40 / +80                                     | +25 / +75 / +150                 |
| Main event-loop delay (p50 / p99, maximum)                        | 2 / 25, max 80                                      | 5 / 45, max 120                  |
| Renderer long tasks per 100 actions (count, maximum)              | ≤ 1, max 80                                         | ≤ 2, max 120                     |
| Idle after 10 min (CPU, wake-ups; memory without/with embeddings) | ≤ 1.5 %, ≤ 10 per minute; 450/750 MB                | ≤ 2.0 %; 650/950 MB, WAL ≤ 32 MB |
| Sustained background load (app CPU; on D1 battery)                | ≤ 150 %; ≤ 60 %                                     | ≤ 200 %; ≤ 75 %                  |
| Background progress (unobstructed; share under continuous input)  | backfill ≥ 15 msgs/s, embeddings ≥ 4 msgs/s; ≥ 25 % | ≥ 25 %                           |

"Cold start" in this table counts from the launch of the process; the app's launch budget counts from
the start of the renderer (see [Clock boundaries](#clock-boundaries)). The two are not interchangeable.

## Results

Raw JSON and logs are kept outside the repository (git-ignored `test/local/out/` and the folder of
performance run `a4cfc422b4d3`); the tables below are the durable summary.

### History: measurements before the fixes (2026-10-12)

Measured on 2026-10-12 in a Linux container whose hardware was not recorded (documented in
`adbba49`), on the tree **before** the fixes in the next section. Median of three runs. Kept as the
"before"; it does not describe the current state.

| Operation                                            | 5,000    | 20,000        | SQL statements |
| ---------------------------------------------------- | -------- | ------------- | -------------- |
| `contacts.rebuildStats` (main thread, sync)          | 2,199 ms | **33,539 ms** | 4              |
| ingest per message (seeding, incl. threading)        | ~3 ms    | **~66 ms**    | –              |
| `threads.list.inbox(300)`                            | 389 ms   | 332 ms        | **~2,350**     |
| `threads.list.spam(300)` (tiny folder)               | 72 ms    | 185 ms        | ~2,300         |
| lexical search                                       | 112 ms   | 331 ms        | 4              |
| `threads.mboxCounts` / `folders.list`                | 8 / 7 ms | 67 / 49 ms    | 3 / 1          |
| one `messages:changed` refresh (list+counts+folders) | 231 ms   | 283 ms        | –              |

### History: the first findings and what became of them

The first findings were code-review hypotheses tied to the table above. The fixes landed on
2026-10-12, between PR #7 and PR #25.

| Finding as written then                                                                 | Status                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Flag resync marks ~500 threads as changed on every pass; writes not in a transaction | **Fixed** (`b5de32f`): one transaction; unchanged rows are neither written nor reported, so `messages:changed` carries only real changes. Still true: every IDLE event, 5-minute watchdog and 10-minute poll fetches the newest 500 UIDs with their flags and checks them with 500 point queries. |
| 2. `messages:changed` fan-out is not coalesced                                          | **Fixed** (`a8fe060`): the main process folds the side effects of a burst (500 ms, at most 2 s); the renderer folds list, count and folder invalidations into one refetch per burst.                                                                                                              |
| 3. Thread list scans every message and runs ~8 queries per row (~2,350 statements)      | **Set-based** (`0b8a81b`, `f3e59a3`): 8 statements per list, counts from a covering index. The remaining whole-folder `GROUP BY` caused the 100k cliff below; the working tree replaces it with a bounded read of the newest 300 threads.                                                         |
| 4. Contact statistics rebuild is contacts × messages                                    | **Fixed** (`fef6cf2`): `+contact_stats.addr` lets the correlated update seek `idx_msg_from_addr_lower`. The working tree replaces the full rebuild after every Sent sync with an incremental reconciliation.                                                                                      |
| (not listed) ingest looks up the thread key without an index                            | **Fixed** (`a2451aa`, migration 036): about 0.4 ms per message instead of ~66 ms at 20k.                                                                                                                                                                                                          |
| 5. Body backfill: one IMAP round trip per message                                       | **Fixed** (`08d3f1c`): 10 messages per `FETCH`, 50 per pass. A worker pool for parsing (`955c5ed`) was reverted in `4d9b2c8` after measurement. Still open: the backfill shares the per-account queue with interactive body fetches.                                                              |
| 6. AI discovery and embedding scans; inference in the main process, no throttle         | **Partly fixed**: the triage discovery seeks its 30-day window (`c5203f3`), inference runs in a worker thread (`cfdbb39`), the orphan cleanup is deferred (`f67fbee`). The working tree adds a foreground/background gate for local models, a thread cap and a 30 s startup grace.                |
| 7. No `ANALYZE` / `PRAGMA optimize` is ever run                                         | **Fixed** (`c5203f3`): `db.optimize` runs a full check a minute after startup, then every 6 h and when the database closes.                                                                                                                                                                       |

### Baseline on `main` at `932fa13` (2026-12-07)

Database-side microbenchmark, reference machine, fixture as above. Medians in ms. 5k and 20k: two
processes each (both shown). 50k and 100k: one process each. Every process takes three runs per case;
`error` was `null` for every case.

| Operation                                     | 5k            | 20k           | 50k        | 100k         | SQL/run   |
| --------------------------------------------- | ------------- | ------------- | ---------- | ------------ | --------- |
| `threads.list.inbox(300)`                     | 7.62 / 7.46   | 13.41 / 12.53 | 30.98      | **423.38**   | 8         |
| `threads.list.sent(300)`                      | 4.21 / 4.48   | 7.76 / 6.48   | 11.90      | **126.96**   | 8         |
| `threads.list.spam(300)`                      | 1.46 / 1.63   | 5.40 / 5.34   | 5.06       | 8.92         | 8         |
| `threads.mboxCounts`                          | 0.26 / 0.41   | 1.02 / 1.03   | 3.31       | 5.07         | 3         |
| `folders.list`                                | 0.67 / 0.70   | 2.45 / 2.34   | 6.23       | 12.05        | 1         |
| `thread.open(newest inbox)`                   | 0.17 / 0.14   | 0.07 / 0.07   | 1.69       | 0.14         | 14, 8, 20 |
| `search.index.status`                         | 2.89 / 3.23   | 17.29 / 12.22 | 41.09      | **848.56**   | 3         |
| `search.lexical("rechnung meeting")`          | 11.74 / 13.21 | 36.18 / 33.00 | **170.70** | **459.12**   | 4         |
| `ai.queue.discoverTriage`                     | 0.25 / 0.25   | 0.98 / 0.90   | 2.55       | 7.92         | 1         |
| `contacts.rebuildStats(account 1)`            | 5.84 / 6.36   | 31.59 / 26.28 | **80.64**  | **1,449.95** | 4         |
| `sync.flagPass(500 uids)`                     | 0.40 / 0.50   | 0.50 / 0.50   | 0.60       | 0.60         | –         |
| `renderer.refreshFanout(list+counts+folders)` | 6.30 / 6.90   | 15.20 / 14.80 | 39.50      | **469.50**   | –         |

- Seed 1.9 s (5k), 8.9 s (20k), 26.1 s (50k) and 62.8 s (100k), which is 0.39 / 0.44 / 0.52 / 0.63 ms
  per message: linear. Peak memory of the process 5.6 GB (50k) and 10.7 GB (100k), which limits how
  often the 100k size can be repeated.
- Statement counts do not grow with the mailbox (8 per thread list, 4 per contacts rebuild), so the
  growth is in the work per statement. From 5k to 20k (4× the data) the inbox list grows 1.8× and
  ingest stays linear, while contacts (5.4×) and index status (6.0×) grow superlinearly. Worst single
  samples of the lexical search: 24.98 (5k), 96.33 (20k) and 256.87 ms (50k).
- From 50k to 100k, five cases jump 10× to 21× (inbox list 13.7×, Sent list 10.7×, refresh fan-out
  11.9×, index status 20.7×, contacts 18.0×) while the bounded ones grow 1.5× to 3.1×; the lexical
  search grows 2.7× but was above the rule already at 50k. The spread inside each case was ± 1–5 %,
  so this is a regime change and not sampling noise; but it is one process on a shared host and
  therefore exploratory. The cause is unconfirmed. Leading candidate: the `messages` table (19.5 MiB
  at 50k, 39.0 MiB at 100k) outgrows the 32 MiB page cache of the encrypted file while these cases
  read columns that no index covers. An access-plan change, the 99.98 % term frequency and host load
  are not excluded. The thread-list profile below reproduced the old inbox aggregate at 401 ms on the
  same 100k database and its bounded replacement at 5.2 ms, so for the thread list the cliff is gone
  whatever the cause.
- Over the 50 ms rule: at 50k the lexical search and contacts; at 100k those two, the index status,
  the refresh fan-out and both thread lists. Single samples above 50 ms: `threads.list.spam` 60.21 ms,
  `ai.queue.discoverTriage` 70.53 ms, lexical search 1,991.97 ms (all 100k, first run).

### Working-tree follow-ups measured on 2026-12-07

These changes were uncommitted when this was written. Their numbers are reproducible with the
commands above and provisional until the changes are committed.

**Thread list** (migration 041, a covering index on folder, effective date and thread key, and a
bounded read of the newest 300 threads). 15 warm runs after 3 warm-ups, given as median / worst of
15; 3 cold runs on a fresh connection. Load average 3.6–4.4 during the runs: exploratory. The old and
the new query returned identical rows for inbox, Sent and Spam at both sizes, before and after
`ANALYZE`.

| Case, after `ANALYZE`                               | 50k warm      | 50k cold | 100k warm       | 100k cold | Proposed gate, met?                                 |
| --------------------------------------------------- | ------------- | -------- | --------------- | --------- | --------------------------------------------------- |
| `threads.list.inbox(300)`, old query, same database | 22.26 / 26.12 | 112.31   | 400.97 / 429.37 | 472.89    | –                                                   |
| `threads.list.inbox(300)`, bounded                  | 4.93 / 5.42   | 29.65    | 5.19 / 5.65     | 38.69     | ≤ 12 / 18 at 50k, ≤ 18 / 30 at 100k, cold ≤ 50: yes |
| `threads.list.sent(300)`, bounded                   | 4.64 / 4.84   | 30.32    | 4.83 / 5.06     | 37.84     | ≤ 10 / 15 and ≤ 15 / 25: yes                        |
| `threads.list.spam(300)`, bounded                   | 4.54 / 7.61   | 31.94    | 5.56 / 8.76     | 39.72     | ≤ 8 / 12 and ≤ 10 / 20: yes                         |
| `renderer.refreshFanout`                            | 13.53 / 13.98 | 48.92    | 26.34 / 30.83   | 74.09     | ≤ 25 / 35 and ≤ 40 / 50: yes, warm only             |
| `threads.mboxCounts`, `folders.list`                | 2.49, 6.08    | –        | 5.01, 12.57     | –         | no regression                                       |
| `sync.flagPass(500 uids)`                           | 0.39 / 0.49   | –        | 0.41 / 0.45     | –         | no regression                                       |

- The index walk that picks the threads visited 302 index rows for the inbox at both sizes (of
  35,045 and 70,055 messages). The index is 2.1 MiB (50k) and 4.2 MiB (100k). A thread with a
  thousand messages at the top of a folder is walked in full: the bound is the number of messages of
  the newest 300 threads, not 300.
- Cold values of 30–40 ms are the first decryption of the pages of those 300 threads on a fresh
  connection. A cold refresh fan-out at 100k (74.09 ms) is above the 50 ms rule.
- Ingest into a fresh database costs 4.66 % (50k) and 8.61 % (100k) more with the index, against a
  proposed limit of 8 %: met at 50k, missed at 100k under load. Building the index itself took 29 ms
  and 271 ms; the one-time migration from schema 40 took 4.1 s and 8.6 s, almost all of it the
  encrypted backup.
- Before `ANALYZE` the warm medians were 8.36 ms (inbox, 50k) and 5.79 ms (100k), with one to two
  outliers in the Spam list (53.06 and 63.40 ms).

**Contact statistics** (incremental reconciliation of the rows a sync changed, and a sliced full
rebuild). Longest synchronous main-thread slice in ms. "Before" is the legacy four statements run
inside the same profile.

| Scenario                                  | Before, 50k                  | After, 50k       | Before, 100k                 | After, 100k       |
| ----------------------------------------- | ---------------------------- | ---------------- | ---------------------------- | ----------------- |
| First rebuild of an empty table           | 227.6                        | 27.1             | 1,140.6                      | 45.1              |
| Full rebuild of a populated table, 3 runs | 142.5–145.5                  | –                | 1,146.1–1,231.1              | –                 |
| Reconnect without a change                | full rebuild                 | 8.7 (no rebuild) | full rebuild                 | 23.0 (no rebuild) |
| 20 new inbox messages and 500 flags       | full rebuild                 | 23.7             | full rebuild                 | 88.4              |
| Sent resync with nothing new              | full rebuild                 | 1.1              | full rebuild                 | 1.4               |
| One new Sent message                      | full rebuild                 | 7.9              | full rebuild                 | 149.6             |
| Archive five messages                     | stale until the next rebuild | 10.1             | stale until the next rebuild | 25.1              |
| Delete one Sent message                   | stale until the next rebuild | 6.9              | stale until the next rebuild | 126.4             |

After the change no slice reached 50 ms at 50k. At 100k three scenarios have one slice above it:
the 20 ingests with 500 flags (88.4 ms) and the first scan of the Sent folder on a cold cache
(149.6 and 126.4 ms; 36.5 ms once warm).

**Search** (50k, five runs, medians; load average 3.2–3.9). Provisional: the slice has no final
report yet, and the source was last edited two minutes after the logged `after` run.

| Case                                     | Wall time before → after  | Longest main-thread slice before → after | Slices ≥ 50 ms, before → after |
| ---------------------------------------- | ------------------------- | ---------------------------------------- | ------------------------------ |
| Common terms, UI (limit 8), warm         | 171.18 → 75.65            | 171.18 → 41.66                           | 5 → 0                          |
| Common terms, benchmark (limit 30), warm | 175.43 → 78.04            | 175.43 → 41.75                           | 5 → 0                          |
| Common terms, benchmark, cold            | 342.50 → 260.55           | 342.50 → 41.95                           | 5 → 1                          |
| Medium and rare terms, UI, warm          | 4.19 / 6.60 → 3.89 / 5.57 | same                                     | 0 → 0                          |
| Address, UI, warm                        | 44.22 → 31.59             | 44.22 → 24.41                            | 0 → 0                          |

The work is split into smaller slices (3 → 11 statements per warm UI search), so the wall time of the
cold common case stays at 260 ms while no single slice exceeds 42 ms in the median. The ranking step
over the 49,996 matches itself did not change (61.23 → 61.32 ms isolated); the index-status count
(45.76 → 12.06 ms) and the cold sender index (66.65 → 22.16 ms) did. The cold common case sits at the
edge of the rule: one of five runs had a slice of 50.62 ms.

**Startup** (staged background starts after the inbox is usable, one batched settings read;
`scripts/perf-smoke.mjs`, demo profile, three launches per cell, ranges in ms).

| Metric (clock)                                | Before       | After                          |
| --------------------------------------------- | ------------ | ------------------------------ |
| `startup.main.servicesInit` (main)            | 199–209      | 197–206                        |
| `startup.main.readyToShow` (main)             | 526–637      | 544–567                        |
| `startup.main.inboxUsable` (main)             | not measured | 578–623                        |
| `startup.renderer.firstInboxPaint` (renderer) | 139–173      | 139–153                        |
| `ipc.settings:get` calls                      | 17           | 8, plus one `settings:getMany` |

The same pair with a 400 ms synthetic main-thread workload in place of the engine starts:

| Metric (clock)                                | Before  | After   |
| --------------------------------------------- | ------- | ------- |
| `startup.main.servicesInit` (main)            | 603–609 | 194–200 |
| `startup.main.readyToShow` (main)             | 972–994 | 546–550 |
| `startup.renderer.firstInboxPaint` (renderer) | 141–150 | 130–148 |

On the demo profile the real engines are off, so the first table moves within run-to-run noise. The
second shows the mechanism: work that used to run before the window exists now runs after the inbox
is usable, and the renderer time does not change. The cost of real IMAP, CalDAV and provider starts
was not measured. A second launch on the same profile opened the database in 3.8 ms with no migration
and showed the window at 317 ms; the 200 ms of the first launch are mostly the demo data it creates.

**Local AI scheduling** (foreground/background lanes for local models, bounded nested requests,
anti-starvation after 5 s, one embedding batch at a time with a guaranteed start within 2 s, ONNX
thread cap). Whole-machine load, mock replay: real app code, 1,000 messages, loopback mock with
20 ms per request emulating a serial runner, sleep-based embedding stub, foreground chat probe every
80 ms. Three processes for "before" and "on", two for "off". Medians; brackets give the range over
the processes. The replay was taken on the build of that run; the gate and provider files were
edited afterwards for the contention matrix, so repeat it before relying on exact values.

| Foreground chat request                               | Before, no scheduler  | Same build, scheduler off | Same build, scheduler on |
| ----------------------------------------------------- | --------------------- | ------------------------- | ------------------------ |
| p50, idle → active                                    | 25.1 → 355.8          | 24.0 → 348.4              | 24.2 → 54.0              |
| Δp50 (active − idle)                                  | +330.7 [324.9..330.8] | +324.4 [324.1..324.6]     | **+29.9 [28.6..32.0]**   |
| Δp95                                                  | +348.9                | +348.5                    | **+40.0 [39.3..40.3]**   |
| Queue wait at the mock for the request, p50 / p95     | 329.5 / 353.1         | 324.8 / 350.3             | 18.6 / 20.0              |
| Requests in flight at the model, peak (parallel mock) | 16                    | 16                        | 2                        |
| Triage jobs in 3 s, no foreground traffic             | 14                    | 14                        | 14 (4.66 per second)     |
| Triage jobs in 3 s, with foreground probes            | 14                    | 14                        | 10 [10..11]              |
| Triage jobs in 3 s, continuous foreground input       | 12                    | 12                        | 8 [8..10]                |
| Foreground probes completed                           | 21                    | 22 [21..22]               | 71 [70..72]              |
| Embeddings indexed in 3 s (stub)                      | 985                   | 985                       | 985                      |
| Starvation class, triage and embeddings               | none                  | none                      | none                     |

- Without the scheduler two triage jobs put up to 16 decision requests on one local model, and a
  user request waits for all of them. The delay scales with the real per-request inference time
  (16 × 300 ms would be about 5 s).
- With the scheduler the request waits only for the requests already running (two at most). The
  split phases attribute the whole delay to triage (Δp50 +320.3 before, +28.6 after) and none to
  indexing (−0.3 and +0.2).
- The price is background throughput while the user is active (14 → 10 → 8 jobs) and against a
  server that serves everything at once (60 → 18 jobs in 3 s). Background work does not stop: one
  6-second foreground request was itself delayed by +21 ms instead of +261 ms, and six background
  requests that had waited 5 s were admitted (wait p50 6,275 ms).
- App-process CPU (HTTP, JSON, prompts, SQLite; not inference) was 9–13 % idle and 24–37 % active in
  every variant. The event-loop p99 maximum was about 34 ms idle and 57–60 ms active in all three
  columns: the active phase raises it, the scheduler does not change it.
- ONNX thread cap, measured on a synthetic matrix-multiplication graph with the installed
  onnxruntime-node 1.30.0, not on the embedding model: the default 9 threads used 902 % CPU with a
  loaded query at p50 90 ms; 4 threads used 405 % at the same p50 90 ms; 2 threads used 205 % at
  p50 117 ms. The cap is therefore 4 on this machine.

**Foreground interactions on the demo mailbox** (three launches, renderer clock, largest of the two
or three clicks per launch). Cached folder switch 14.6–15.8 ms, uncached 13.8–15.6 ms; cached thread
open 8.6–10.0 ms, uncached 17.1–22.7 ms. No renderer long task in 90 s; main-process event-loop delay
below 0.05 ms in every 1 s sample; 143 SQL calls in 90 s. These values are one or two refresh
intervals: on a mailbox of a few threads the switch waits for the next frame, not for work. That
harness version kept only the histogram and the maximum per launch, not each click.

### Pending measurements and tooling

- **Foreground under real sync and model load.** The Electron matrix measures folder, thread,
  keyboard and wheel actions under deterministic triage, embedding and ingest replay. It takes more
  launches to estimate tails for rare uncached folder loads and empty-folder paints. Real IMAP and
  model inference need separate measurements.
- **Real local models.** No e5 embedding weights, no Ollama model and no built Apple Foundation
  Models helper were available on the reference machine. Unmeasured: inference latency, memory of
  the loaded model, cold load after an idle unload, the effect of the thread cap on the real model,
  battery pauses. The `production_onnx` route is wired to the production backend and reports
  `unavailable` without a cache; `local_openai_server` needs the loopback URL of a real local server.
- **Startup on a large mailbox and from a cold system cache**, and the cost of real IMAP, CalDAV and
  provider starts. Startup p95/p99: three launches are not enough.
- **Composer and burst latency under load.** The contention matrix covers inbox navigation and
  scrolling. Its mock replay provides a baseline for further interaction scripts.
- **Cause of the 50k → 100k cliff** for index status and lexical search: a repeated 100k run on an
  idle host, with a page-cache size sweep and SQLCipher against plaintext.
- **Search**: a fixture with realistic term frequency, the vector path (the fixture has no
  embeddings), and the final report of the search slice.
- **Shapes not covered**: several accounts, 100 and more folders, attachments, large newsletters, a
  populated address book with CardDAV, calendar accounts.
- **Thread open and background hygiene**: the per-message fan-out on thread open, the body fetch
  waiting behind a backfill pass, the unindexed appointment discovery, the 1 s outbox poll and the
  30 s reminder tick are known from code review and not yet measured or changed.
- **Telemetry gaps**: `ipc.<channel>` excludes output validation; no spans inside a search; no wait
  time for an interactive body fetch behind backfill; no WAL size or checkpoint duration in the time
  series; renderer long tasks are not kept across sessions.
- **Device tiers D1 and D3**, battery, 8 GB machines, x64, Linux and Windows: no measurement.
