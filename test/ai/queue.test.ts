import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import { createTestDb, closeTestDb, makeEnvelope, seedAccount, seedFolder } from '../helpers/db'
import { upsertEnvelope } from '@main/mail/ingest'
import { setSetting } from '@main/db'
import { getDailyBudgetUsd, getMonthlyBudgetUsd } from '@main/ai/budget'

const runTriage = vi.fn()
vi.mock('@main/ai/triage', () => ({
  PROMPT_VERSION: 7,
  runTriage: (...args: unknown[]) => runTriage(...args)
}))
vi.mock('@main/notifications', () => ({ maybeNotify: vi.fn(), updateBadge: vi.fn() }))

import { AiQueue, TRIAGE_DISCOVERY_SQL, TRIAGE_WINDOW_MS, classifyAiError } from '@main/ai/queue'
import { metrics } from '@main/diagnostics/metrics'

interface JobRow {
  status: string
  attempts: number
  next_attempt_at: number | null
  last_error: string | null
}

/** Reported breaker deadline (0 = queue not paused). */
const pausedGauge = (): number => metrics.snapshot().gauges['ai.queue.pausedUntilMs'] ?? 0

describe('AiQueue (REL-2)', () => {
  let db: Database.Database
  let queue: AiQueue
  let messageIds: number[]

  function addJob(index: number, status = 'pending', attempts = 0): number {
    const info = db
      .prepare(
        `INSERT INTO ai_jobs (message_id, kind, status, attempts) VALUES (?, 'triage', ?, ?)`
      )
      .run(messageIds[index], status, attempts)
    return Number(info.lastInsertRowid)
  }
  const job = (id: number): JobRow =>
    db
      .prepare('SELECT status, attempts, next_attempt_at, last_error FROM ai_jobs WHERE id = ?')
      .get(id) as JobRow

  beforeEach(() => {
    db = createTestDb()
    runTriage.mockReset()
    const account = seedAccount(db)
    const inbox = seedFolder(db, account, '\\Inbox', 'INBOX')
    messageIds = [1, 2, 3, 4, 5, 6].map(
      (uid) =>
        upsertEnvelope(db, account, inbox, makeEnvelope({ uid, messageId: `<q${uid}@t>` }))!
          .messageId
    )
    queue = new AiQueue()
    queue.init(db, vi.fn())
  })
  afterEach(() => {
    queue.stop()
    closeTestDb(db)
  })

  it('setzt beim Start hängende running-Jobs auf pending zurück', () => {
    const stuck = addJob(0, 'running')
    const done = addJob(1, 'done')
    expect(queue.recoverRunning()).toBe(1)
    expect(job(stuck).status).toBe('pending')
    expect(job(done).status).toBe('done')
  })

  it('transienter Fehler (429 + Retry-After) verbrennt keinen Versuch und plant neu', async () => {
    const id = addJob(0)
    runTriage.mockRejectedValue(
      Object.assign(new Error('rate limited'), { status: 429, headers: { 'retry-after': '120' } })
    )
    const before = Date.now()
    queue.kick()
    await vi.waitFor(() => expect(job(id).last_error).toBe('rate limited'))
    const row = job(id)
    expect(row.status).toBe('pending')
    expect(row.attempts).toBe(0)
    expect(row.next_attempt_at!).toBeGreaterThanOrEqual(before + 120_000)
  })

  it('schickt Ende-zu-Ende-verschlüsselte Mails nicht an eine externe KI', async () => {
    db.prepare(
      `INSERT INTO message_security (message_id, format, encrypted, decryption, signature, checked_at)
       VALUES (?, 'pgp-mime', 1, 'ok', 'none', 0)`
    ).run(messageIds[0])
    const id = addJob(0)
    runTriage.mockResolvedValue('done')
    queue.kick()
    await vi.waitFor(() => expect(job(id).status).toBe('done'))
    expect(job(id).last_error).toMatch(/pgp/)
    expect(runTriage).not.toHaveBeenCalled()
  })

  it('Netzwerkfehler gelten als transient, 400er und Parse-Fehler als permanent', () => {
    expect(classifyAiError(new Error('fetch failed')).transient).toBe(true)
    expect(classifyAiError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })).transient).toBe(
      true
    )
    expect(classifyAiError(Object.assign(new Error('x'), { status: 503 })).transient).toBe(true)
    expect(classifyAiError(Object.assign(new Error('x'), { status: 401 })).transient).toBe(false)
    expect(classifyAiError(new Error('Triage-Output ungültig')).transient).toBe(false)
  })

  it('permanenter Fehler zählt Versuche und endet nach MAX_ATTEMPTS als error', async () => {
    const retry = addJob(0, 'pending', 0)
    const last = addJob(1, 'pending', 4)
    runTriage.mockRejectedValue(new Error('Triage-Output ungültig'))
    queue.kick()
    await vi.waitFor(() => expect(job(last).status).toBe('error'))
    await vi.waitFor(() => expect(job(retry).attempts).toBe(1))
    expect(job(retry).status).toBe('pending')
    expect(job(last).attempts).toBe(5)
  })

  it('Circuit Breaker pausiert die Queue nach Serie transienter Fehler', async () => {
    const ids = [0, 1, 2, 3, 4, 5].map((i) => addJob(i))
    runTriage.mockRejectedValue(new Error('fetch failed'))
    queue.kick()
    await vi.waitFor(() => expect(runTriage.mock.calls.length).toBeGreaterThanOrEqual(5))
    // Wait until the jobs in flight have finished (not for a fixed time)
    await vi.waitFor(() => expect(queue.isBusy()).toBe(false))
    // Concurrency 2: an already started job can overshoot the threshold
    const calls = runTriage.mock.calls.length
    expect(calls).toBeLessThanOrEqual(6)
    // no job was consumed as error
    for (const id of ids) expect(job(id).status).not.toBe('error')
    // further kick() during the pause starts nothing: drain() decides
    // synchronously, so a started job would already count as running here
    const blocked = metrics.snapshot().counters['ai.queue.blocked.breaker'] ?? 0
    queue.kick()
    expect(metrics.snapshot().counters['ai.queue.blocked.breaker']).toBe(blocked + 1)
    expect(queue.isBusy()).toBe(false)
    expect(runTriage.mock.calls.length).toBe(calls)
  })

  // The gauge must describe the breaker state that drain() actually applies.
  // CONCURRENCY is 2, so a job that just tripped the breaker and a job that
  // finishes successfully can overlap; the success must not report "active".
  it('meldet die Breaker-Pause auch dann, wenn parallel ein Job erfolgreich endet', async () => {
    metrics.reset()
    const ids = [0, 1, 2, 3, 4, 5].map((i) => addJob(i))
    let calls = 0
    let releaseHeldJob: (() => void) | null = null
    runTriage.mockImplementation(async () => {
      calls += 1
      if (calls <= 5) throw new Error('fetch failed')
      // 6. Job hängt, bis der Breaker ausgelöst hat, und endet dann erfolgreich
      await new Promise<void>((resolve) => {
        releaseHeldJob = resolve
      })
      return 'done'
    })

    queue.kick()
    await vi.waitFor(() => expect(calls).toBe(6))
    await vi.waitFor(() => expect(metrics.snapshot().counters['ai.queue.breakerTripped']).toBe(1))
    const pausedUntil = pausedGauge()
    expect(pausedUntil).toBeGreaterThan(Date.now())
    expect(releaseHeldJob).not.toBeNull()

    // Der parallel laufende Job endet erfolgreich, während die Pause gilt
    releaseHeldJob!()
    await vi.waitFor(() => expect(job(ids[5]).status).toBe('done'))
    expect(metrics.snapshot().counters['ai.job.triage.completed']).toBe(1)
    // ... und die Queue gilt weiterhin als pausiert (kein Reset auf 0)
    expect(pausedGauge()).toBe(pausedUntil)

    // drain() blockiert weiterhin wirklich: kein neuer Job startet
    const callsAfterSuccess = calls
    await vi.waitFor(() => expect(queue.isBusy()).toBe(false))
    const blocked = metrics.snapshot().counters['ai.queue.blocked.breaker'] ?? 0
    queue.kick()
    expect(metrics.snapshot().counters['ai.queue.blocked.breaker']).toBe(blocked + 1)
    expect(queue.isBusy()).toBe(false)
    expect(calls).toBe(callsAfterSuccess)
  })

  it('gibt die Breaker-Pause nach Ablauf wieder frei und meldet die Queue als aktiv', async () => {
    metrics.reset()
    const ids = [0, 1, 2, 3, 4].map((i) => addJob(i))
    runTriage.mockRejectedValue(new Error('fetch failed'))
    queue.kick()
    await vi.waitFor(() => expect(pausedGauge()).toBeGreaterThan(0))
    const pausedUntil = pausedGauge()
    expect(pausedUntil).toBeGreaterThan(Date.now())
    expect(metrics.snapshot().counters['ai.queue.breakerTripped']).toBe(1)
    for (const id of ids) expect(job(id).status).toBe('pending')

    // Während der Pause startet auch ein kick() nichts
    await vi.waitFor(() => expect(queue.isBusy()).toBe(false))
    const callsWhilePaused = runTriage.mock.calls.length
    const blocked = metrics.snapshot().counters['ai.queue.blocked.breaker'] ?? 0
    queue.kick()
    expect(metrics.snapshot().counters['ai.queue.blocked.breaker']).toBe(blocked + 1)
    expect(queue.isBusy()).toBe(false)
    expect(runTriage.mock.calls.length).toBe(callsWhilePaused)

    // Zeit über das Pausenende schieben: die Pause ist abgelaufen
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(pausedUntil + 1)
      runTriage.mockResolvedValue('done')
      db.prepare(`UPDATE ai_jobs SET next_attempt_at = NULL WHERE status = 'pending'`).run()
      queue.kick()
      // vi.waitFor polls on real timers here: only Date is faked
      await vi.waitFor(() => expect(job(ids[0]).status).toBe('done'))
      expect(pausedGauge()).toBe(0)
      expect(metrics.snapshot().counters['ai.queue.breakerExpired']).toBe(1)
      expect(runTriage.mock.calls.length).toBeGreaterThan(callsWhilePaused)
    } finally {
      vi.useRealTimers()
    }
  })

  it('requeueFailed holt error-Jobs zurück; PROMPT_VERSION-Wechsel tut es beim Start', () => {
    const failed = addJob(0, 'error', 5)
    setSetting('ai.queuePromptVersion', '6')
    runTriage.mockResolvedValue('skipped-no-client')
    queue.start()
    queue.stop()
    expect(job(failed).status).not.toBe('error')
    expect(job(failed).attempts).toBe(0)

    db.prepare(`UPDATE ai_jobs SET status = 'error', attempts = 5`).run()
    expect(queue.requeueFailed()).toBe(1)
    expect(job(failed).status).toBe('pending')
  })
})

describe('Budget-Settings (REL-2)', () => {
  let db: Database.Database
  beforeEach(() => {
    db = createTestDb()
  })
  afterEach(() => closeTestDb(db))

  it('fällt bei NaN/negativ/leer/Infinity auf die Defaults zurück', () => {
    for (const bad of ['abc', 'NaN', '-1', '', '  ', 'Infinity']) {
      setSetting('ai.dailyBudgetUsd', bad)
      setSetting('ai.monthlyBudgetUsd', bad)
      expect(getDailyBudgetUsd()).toBe(0.5)
      expect(getMonthlyBudgetUsd()).toBe(10)
    }
  })

  it('akzeptiert gültige Werte inkl. 0', () => {
    setSetting('ai.dailyBudgetUsd', '1.25')
    setSetting('ai.monthlyBudgetUsd', '0')
    expect(getDailyBudgetUsd()).toBe(1.25)
    expect(getMonthlyBudgetUsd()).toBe(0)
  })
})

describe('triage discovery', () => {
  let db: Database.Database
  afterEach(() => closeTestDb(db))

  it('enqueues recent Inbox mails with a body from AI-enabled accounts only', () => {
    db = createTestDb()
    const account = seedAccount(db, { email: 'tim@test.de' })
    const inbox = seedFolder(db, account, '\\Inbox', 'INBOX')
    const archive = seedFolder(db, account, '\\Archive', 'Archive')
    const off = seedAccount(db, { email: 'off@test.de' })
    db.prepare('UPDATE accounts SET ai_enabled = 0 WHERE id = ?').run(off)
    const offInbox = seedFolder(db, off, '\\Inbox', 'INBOX')
    const now = Date.now()
    const day = 24 * 3600_000
    let uid = 0
    const add = (
      folder: number,
      accountId: number,
      over: { date?: number | null; internalDate?: number; body?: 'full' | 'none' }
    ): number => {
      uid += 1
      const id = upsertEnvelope(
        db,
        accountId,
        folder,
        makeEnvelope({
          uid,
          messageId: `<d${uid}@test>`,
          date: over.date === undefined ? now - day : over.date,
          internalDate: over.internalDate ?? now - day
        })
      )!.messageId
      db.prepare('UPDATE messages SET body_state = ? WHERE id = ?').run(over.body ?? 'full', id)
      return id
    }
    const recent = add(inbox, account, {})
    const internalOnly = add(inbox, account, { date: null, internalDate: now - 2 * day })
    add(inbox, account, { date: now - 40 * day, internalDate: now - 40 * day })
    add(inbox, account, { body: 'none' })
    add(archive, account, {})
    add(offInbox, off, {})

    db.prepare(TRIAGE_DISCOVERY_SQL).run(now - TRIAGE_WINDOW_MS, 1)
    const jobs = db
      .prepare(`SELECT message_id FROM ai_jobs WHERE kind = 'triage' ORDER BY message_id`)
      .pluck()
      .all()
    expect(jobs).toEqual([recent, internalOnly])
  })

  it('seeks the date window per Inbox instead of scanning all messages', () => {
    db = createTestDb()
    const plan = (
      db.prepare(`EXPLAIN QUERY PLAN ${TRIAGE_DISCOVERY_SQL}`).all(0, 1) as Array<{
        detail: string
      }>
    )
      .map((row) => row.detail)
      .join('\n')
    expect(plan).toMatch(/SEARCH m USING INDEX idx_msg_folder_date \(folder_id=\? AND <expr>>\?\)/)
    expect(plan).not.toMatch(/SCAN m\b/)
  })
})
