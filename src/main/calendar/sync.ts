import type Database from 'better-sqlite3-multiple-ciphers'
import {
  DavAuthError,
  DavClient,
  DavHttpError,
  DavTransportError,
  fetchEtag,
  listCalendars,
  multiget,
  queryEtags,
  syncCollection,
  SyncTokenInvalidError,
  type DavCalendarInfo,
  type EtagEntry,
  type FetchLike
} from '../dav'
import { getSecret } from '../auth/secrets'
import { flushItipQueue } from './organizer'
import { syncAccountContacts } from '../contacts/sync'
import {
  calSecretKey,
  deleteObject,
  ensureInstanceWindow,
  getCalAccount,
  getCalendar,
  getObject,
  listPendingOps,
  MAX_CAL_OP_ATTEMPTS,
  upsertObject,
  type CalAccountRow,
  type CalendarRow,
  type CalObjectRow,
  type PendingOpRow
} from './repo'

/**
 * Calendar sync engine (phase 2.1).
 *
 * Flow per account run: (1) upload local changes (cal_pending_ops),
 * (2) reconcile the calendar list, (3) per calendar check the ctag and then sync
 * incrementally via sync-collection (RFC 6578) or — without support or
 * with an invalid token — via ETag comparison (calendar-query + multiget).
 * See docs/CALDAV.md.
 */

export type CalSyncState = 'idle' | 'connecting' | 'syncing' | 'error' | 'needs-reauth' | 'off'

export interface ConflictInfo {
  accountId: number
  calendarId: number
  uid: string
  summary: string | null
  kind: 'create' | 'update' | 'delete'
  reason: 'conflict' | 'deleted-on-server' | 'forbidden' | 'attempts'
}

export interface SyncEvents {
  /** Empty calendarIds = the calendar list has changed */
  onChanged(accountId: number, calendarIds: number[]): void
  onConflict(info: ConflictInfo): void
  /** An account's CardDAV contacts have changed (phase 3.1) */
  onContactsChanged?(accountId: number): void
}

export interface SyncContext {
  db: Database.Database
  client: DavClient
  events: SyncEvents
}

const MAX_SYNC_PAGES = 50

// --- Calendar list -------------------------------------------------------------------------

/** Reconcile the server's calendar list. Returns the rows along with the server state. */
export async function refreshCalendarList(
  ctx: SyncContext,
  account: CalAccountRow
): Promise<{ rows: Array<{ row: CalendarRow; info: DavCalendarInfo }>; listChanged: boolean }> {
  const { db } = ctx
  const infos = await listCalendars(ctx.client, account.home_url)
  const existing = db
    .prepare('SELECT * FROM calendars WHERE account_id = ?')
    .all(account.id) as CalendarRow[]
  const byUrl = new Map(existing.map((c) => [c.url, c]))
  let listChanged = false

  const tx = db.transaction(() => {
    infos.forEach((info, index) => {
      const current = byUrl.get(info.url)
      const components = info.components.join(',')
      if (!current) {
        db.prepare(
          `INSERT INTO calendars (account_id, url, display_name, color, components, read_only,
             supports_sync, visible, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
        ).run(
          account.id,
          info.url,
          info.displayName ?? lastSegment(info.url),
          info.color,
          components,
          info.readOnly ? 1 : 0,
          info.supportsSyncCollection ? 1 : 0,
          info.order ?? index
        )
        listChanged = true
      } else {
        const name = info.displayName ?? lastSegment(info.url)
        const color = current.color_user_set ? current.color : info.color
        if (
          current.display_name !== name ||
          current.color !== color ||
          current.components !== components ||
          current.read_only !== (info.readOnly ? 1 : 0)
        ) {
          listChanged = true
        }
        db.prepare(
          `UPDATE calendars SET display_name = ?, color = ?, components = ?, read_only = ?,
             supports_sync = ?, sort_order = ? WHERE id = ?`
        ).run(
          name,
          color,
          components,
          info.readOnly ? 1 : 0,
          info.supportsSyncCollection ? 1 : 0,
          info.order ?? index,
          current.id
        )
      }
    })
    // Remove deleted calendars — but not on an empty response (server hiccup)
    if (infos.length > 0) {
      const present = new Set(infos.map((i) => i.url))
      for (const cal of existing) {
        if (!present.has(cal.url)) {
          db.prepare('DELETE FROM calendars WHERE id = ?').run(cal.id)
          listChanged = true
        }
      }
    }
  })
  tx()

  const rows = infos.map((info) => ({
    info,
    row: db
      .prepare('SELECT * FROM calendars WHERE account_id = ? AND url = ?')
      .get(account.id, info.url) as CalendarRow
  }))
  return { rows, listChanged }
}

function lastSegment(url: string): string {
  const parts = new URL(url).pathname.split('/').filter(Boolean)
  return decodeURIComponent(parts[parts.length - 1] ?? 'Kalender')
}

// --- Reconcile calendar ------------------------------------------------------------------------

interface Collected {
  mode: 'full' | 'delta'
  entries: Map<string, string | null>
  removed: Set<string>
  syncToken: string | null
}

async function collectChanges(
  ctx: SyncContext,
  cal: CalendarRow,
  info: DavCalendarInfo
): Promise<Collected> {
  const useSync = info.supportsSyncCollection || cal.supports_sync === 1
  if (useSync) {
    let token = cal.sync_token
    for (let attempt = 0; attempt < 2; attempt++) {
      const entries = new Map<string, string | null>()
      const removed = new Set<string>()
      const mode: 'full' | 'delta' = token ? 'delta' : 'full'
      try {
        for (let page = 0; page < MAX_SYNC_PAGES; page++) {
          const res = await syncCollection(ctx.client, cal.url, token)
          for (const e of res.changed) {
            entries.set(e.href, e.etag)
            removed.delete(e.href)
          }
          for (const href of res.removed) {
            removed.add(href)
            entries.delete(href)
          }
          if (res.syncToken) token = res.syncToken
          if (!res.truncated) return { mode, entries, removed, syncToken: token }
        }
        // too many pages: better reconcile cleanly via ETag
        break
      } catch (error) {
        if (error instanceof SyncTokenInvalidError && cal.sync_token && attempt === 0) {
          token = null // Token invalid → full resync
          continue
        }
        if (
          error instanceof DavHttpError &&
          [400, 403, 404, 405, 415, 501].includes(error.status)
        ) {
          // Server can't do sync-collection: switch to ETag reconciliation permanently
          ctx.db.prepare('UPDATE calendars SET supports_sync = 0 WHERE id = ?').run(cal.id)
          break
        }
        throw error
      }
    }
  }
  // Fallback: ctag + ETag comparison
  const list = await queryEtags(ctx.client, cal.url)
  const entries = new Map<string, string | null>(list.map((e: EtagEntry) => [e.href, e.etag]))
  return { mode: 'full', entries, removed: new Set(), syncToken: null }
}

/** Reconciles a calendar. Returns: true if local data changed. */
export async function syncCalendar(
  ctx: SyncContext,
  cal: CalendarRow,
  info: DavCalendarInfo,
  opts: { force?: boolean } = {}
): Promise<boolean> {
  const { db } = ctx
  const unchanged =
    (info.ctag !== null && info.ctag === cal.ctag) ||
    (info.ctag === null && info.syncToken !== null && info.syncToken === cal.sync_token)
  if (unchanged && !opts.force) return false

  const collected = await collectChanges(ctx, cal, info)

  const local = new Map(
    (
      db
        .prepare('SELECT id, href, etag, pending_op FROM cal_objects WHERE calendar_id = ?')
        .all(cal.id) as Array<Pick<CalObjectRow, 'id' | 'href' | 'etag' | 'pending_op'>>
    ).map((o) => [o.href, o])
  )

  // Local changes not yet uploaded take precedence (conflict on push via If-Match)
  const toFetchSet = new Set<string>()
  for (const [href, etag] of collected.entries) {
    const l = local.get(href)
    if (l?.pending_op) continue
    if (!l || etag === null || l.etag !== etag) toFetchSet.add(href)
  }
  // Reload rolled-back local changes (etag = NULL) from the server version
  for (const [href, l] of local) {
    if (l.etag === null && !l.pending_op) toFetchSet.add(href)
  }
  const toFetch = [...toFetchSet]
  const fetched = toFetch.length > 0 ? await multiget(ctx.client, cal.url, toFetch) : []

  let changed = false
  const apply = db.transaction(() => {
    for (const obj of fetched) {
      const listedEtag = collected.entries.get(obj.href) ?? null
      upsertObject(db, {
        calendarId: cal.id,
        href: obj.href,
        etag: obj.etag ?? listedEtag,
        ics: obj.ics
      })
      changed = true
    }
    const toRemove: number[] = []
    if (collected.mode === 'full') {
      for (const [href, l] of local) {
        if (!collected.entries.has(href) && !l.pending_op) toRemove.push(l.id)
      }
    } else {
      for (const href of collected.removed) {
        const l = local.get(href)
        if (l && !l.pending_op) toRemove.push(l.id)
      }
    }
    for (const id of toRemove) {
      deleteObject(db, id)
      changed = true
    }
    db.prepare('UPDATE calendars SET ctag = ?, sync_token = ? WHERE id = ?').run(
      info.ctag,
      collected.syncToken,
      cal.id
    )
  })
  apply()
  return changed
}

/** Complete run for an account. */
export async function syncAccount(
  ctx: SyncContext,
  account: CalAccountRow,
  opts: { force?: boolean } = {}
): Promise<void> {
  await pushPendingOps(ctx, account)
  const { rows, listChanged } = await refreshCalendarList(ctx, account)
  const changedIds: number[] = []
  let firstError: unknown = null
  for (const { row, info } of rows) {
    try {
      if (await syncCalendar(ctx, row, info, opts)) changedIds.push(row.id)
    } catch (error) {
      // Auth/network errors end the run; individual errors of one calendar don't
      if (error instanceof DavAuthError || error instanceof DavTransportError) throw error
      console.warn(
        `[calendar] Sync von „${row.display_name}“ fehlgeschlagen:`,
        error instanceof Error ? error.message : error
      )
      firstError ??= error
    }
  }
  if (listChanged || changedIds.length > 0) {
    ctx.events.onChanged(account.id, listChanged ? [] : changedIds)
    if (listChanged && changedIds.length > 0) ctx.events.onChanged(account.id, changedIds)
  }
  if (firstError) throw firstError
}

// --- Upload local changes --------------------------------------------------------------------------

function objectUrl(cal: CalendarRow, href: string): string {
  return new URL(href, cal.url).toString()
}

const ICS_TYPE = 'text/calendar; charset=utf-8'
const PERMANENT_STATUS = new Set([403, 405, 409, 415])

function markDead(
  db: Database.Database,
  op: PendingOpRow,
  reason: ConflictInfo['reason'],
  detail: string,
  ics: string | null
): void {
  db.prepare(
    `UPDATE cal_pending_ops SET status = 'dead', last_error = ?, ics = COALESCE(?, ics) WHERE id = ?`
  ).run(`${reason}: ${detail}`.slice(0, 500), ics, op.id)
}

/** Load the server version and apply it locally; null if the resource no longer exists there. */
async function adoptServerVersion(
  ctx: SyncContext,
  cal: CalendarRow,
  href: string
): Promise<boolean> {
  try {
    const got = await ctx.client.get(objectUrl(cal, href))
    upsertObject(ctx.db, { calendarId: cal.id, href, etag: got.etag, ics: got.text })
    return true
  } catch (error) {
    if (error instanceof DavHttpError && (error.status === 404 || error.status === 410))
      return false
    throw error
  }
}

async function pushOp(
  ctx: SyncContext,
  account: CalAccountRow,
  op: PendingOpRow,
  cal: CalendarRow
): Promise<void> {
  const { db, client } = ctx
  const obj = op.object_id ? getObject(db, op.object_id) : undefined
  const url = objectUrl(cal, op.href)
  const report = (reason: ConflictInfo['reason']): void =>
    ctx.events.onConflict({
      accountId: account.id,
      calendarId: cal.id,
      uid: op.uid,
      summary: op.summary,
      kind: op.kind,
      reason
    })

  if (op.kind === 'delete') {
    try {
      await client.delete(url, op.base_etag)
    } catch (error) {
      if (error instanceof DavHttpError && (error.status === 404 || error.status === 410)) {
        // already gone
      } else if (error instanceof DavHttpError && error.status === 412) {
        // Server state changed: discard the deletion, keep the server version
        const exists = await adoptServerVersion(ctx, cal, op.href)
        db.transaction(() => {
          markDead(
            db,
            op,
            exists ? 'conflict' : 'deleted-on-server',
            'Server-Version geändert',
            null
          )
          if (obj && !exists) deleteObject(db, obj.id)
        })()
        report(exists ? 'conflict' : 'deleted-on-server')
        return
      } else {
        throw error
      }
    }
    db.transaction(() => {
      if (obj) deleteObject(db, obj.id)
      db.prepare('DELETE FROM cal_pending_ops WHERE id = ?').run(op.id)
    })()
    return
  }

  if (!obj) {
    // Object was removed by the server in the meantime
    db.prepare('DELETE FROM cal_pending_ops WHERE id = ?').run(op.id)
    return
  }

  try {
    const res = await client.put(url, obj.ics, {
      contentType: ICS_TYPE,
      ifNoneMatch: op.kind === 'create',
      ifMatch: op.kind === 'update' ? op.base_etag : undefined
    })
    let etag = res.etag
    let ics = obj.ics
    if (!etag) {
      // No ETag in the response: the server may have rewritten the content → reload
      try {
        const got = await client.get(url)
        etag = got.etag
        ics = got.text
      } catch {
        etag = await fetchEtag(client, url).catch(() => null)
      }
    }
    db.transaction(() => {
      upsertObject(db, { calendarId: cal.id, href: op.href, etag, ics, pendingOp: null })
      db.prepare('DELETE FROM cal_pending_ops WHERE id = ?').run(op.id)
    })()
  } catch (error) {
    if (error instanceof DavHttpError && error.status === 412) {
      if (op.kind === 'create') {
        db.transaction(() => {
          markDead(db, op, 'conflict', 'Ressource existiert bereits', obj.ics)
          deleteObject(db, obj.id)
        })()
        report('conflict')
        return
      }
      // Conflict: the server version wins, the local one stays in the op for diagnosis
      const mine = obj.ics
      const exists = await adoptServerVersion(ctx, cal, op.href)
      db.transaction(() => {
        if (!exists) deleteObject(db, obj.id)
        markDead(db, op, exists ? 'conflict' : 'deleted-on-server', 'If-Match fehlgeschlagen', mine)
      })()
      report(exists ? 'conflict' : 'deleted-on-server')
      return
    }
    if (error instanceof DavHttpError && PERMANENT_STATUS.has(error.status)) {
      db.transaction(() => {
        markDead(db, op, 'forbidden', `HTTP ${error.status}`, obj.ics)
        if (op.kind === 'create') deleteObject(db, obj.id)
        else
          db.prepare('UPDATE cal_objects SET etag = NULL, pending_op = NULL WHERE id = ?').run(
            obj.id
          )
        // etag = NULL forces reloading the server version on the next sync
        db.prepare('UPDATE calendars SET ctag = NULL WHERE id = ?').run(cal.id)
      })()
      report('forbidden')
      return
    }
    throw error
  }
}

/** Uploads pending local changes. Network/auth errors abort without burning attempts. */
export async function pushPendingOps(ctx: SyncContext, account: CalAccountRow): Promise<number> {
  const ops = listPendingOps(ctx.db, account.id)
  let pushed = 0
  const touched = new Set<number>()
  for (const op of ops) {
    const cal = getCalendar(ctx.db, op.calendar_id)
    if (!cal) {
      ctx.db.prepare('DELETE FROM cal_pending_ops WHERE id = ?').run(op.id)
      continue
    }
    try {
      await pushOp(ctx, account, op, cal)
      touched.add(cal.id)
      pushed += 1
    } catch (error) {
      if (error instanceof DavAuthError || error instanceof DavTransportError) throw error
      const message = error instanceof Error ? error.message : String(error)
      const attempts = op.attempts + 1
      if (attempts >= MAX_CAL_OP_ATTEMPTS) {
        ctx.db.transaction(() => {
          markDead(ctx.db, op, 'attempts', message, null)
          const obj = op.object_id ? getObject(ctx.db, op.object_id) : undefined
          if (obj) {
            if (op.kind === 'create') deleteObject(ctx.db, obj.id)
            else
              ctx.db
                .prepare('UPDATE cal_objects SET etag = NULL, pending_op = NULL WHERE id = ?')
                .run(obj.id)
            ctx.db.prepare('UPDATE calendars SET ctag = NULL WHERE id = ?').run(cal.id)
          }
        })()
        ctx.events.onConflict({
          accountId: account.id,
          calendarId: cal.id,
          uid: op.uid,
          summary: op.summary,
          kind: op.kind,
          reason: 'attempts'
        })
        touched.add(cal.id)
      } else {
        ctx.db
          .prepare('UPDATE cal_pending_ops SET attempts = ?, last_error = ? WHERE id = ?')
          .run(attempts, message.slice(0, 500), op.id)
      }
    }
  }
  if (touched.size > 0) ctx.events.onChanged(account.id, [...touched])
  // Send invitations (iMIP) only after a successful upload
  try {
    flushItipQueue(ctx.db, account.id)
  } catch (error) {
    console.warn(
      `[calendar] iMIP-Warteschlange: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  return pushed
}

// --- Loop per account -----------------------------------------------------------------------------

export const POLL_INTERVAL_MS = 5 * 60_000
export const BACKOFF_BASE_MS = 15_000
export const BACKOFF_MAX_MS = 15 * 60_000

/** Backoff with jitter (±30 %), exponential up to the maximum. */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** attempt)
  return base * (0.7 + random() * 0.6)
}

export function pollDelay(random: () => number = Math.random): number {
  return POLL_INTERVAL_MS * (0.9 + random() * 0.2)
}

export type RunOutcome = 'ok' | 'needs-reauth' | 'error'

export interface LoopDeps {
  db: Database.Database
  events: SyncEvents
  onState: (accountId: number, state: CalSyncState, detail: string | null) => void
  /** Test hook: custom fetch implementation */
  fetch?: FetchLike
  getPassword?: (accountId: number) => string | null
}

/** One account: poll loop with backoff, needs-reauth on 401. */
export class AccountLoop {
  private stopped = false
  private attempt = 0
  private needsReauth = false
  private wake: (() => void) | null = null
  private forceNext = false
  private running = false
  // Triggered during a running sync: don't wait for the interval afterwards
  private kicked = false

  constructor(
    private readonly accountId: number,
    private readonly deps: LoopDeps
  ) {}

  start(): void {
    void this.run()
  }

  stop(): void {
    this.stopped = true
    this.wake?.()
    this.deps.onState(this.accountId, 'off', null)
  }

  /** Immediate sync (UI refresh, local change); also wakes backoff waits. */
  refreshNow(opts: { force?: boolean; clearReauth?: boolean } = {}): void {
    if (opts.force) this.forceNext = true
    if (opts.clearReauth) this.needsReauth = false
    if (this.needsReauth) return
    if (this.wake) this.wake()
    else this.kicked = true
  }

  /** After system sleep: wake up, but don't clear needs-reauth. */
  wakeUp(): void {
    if (!this.needsReauth) this.wake?.()
  }

  /** One run without waiting (also for tests). */
  async runOnce(): Promise<RunOutcome> {
    const { db } = this.deps
    const account = getCalAccount(db, this.accountId)
    if (!account) return 'error'
    const password = (this.deps.getPassword ?? ((id) => getSecret(calSecretKey(id))))(
      this.accountId
    )
    if (!password) {
      this.setState(account, 'needs-reauth', 'Kein Passwort im Vault')
      return 'needs-reauth'
    }
    const client = new DavClient({ username: account.username, password, fetch: this.deps.fetch })
    this.setState(account, 'syncing', null)
    this.running = true
    try {
      const force = this.forceNext
      this.forceNext = false
      await syncAccount({ db, client, events: this.deps.events }, account, { force })
      // Contacts (CardDAV) share credentials, backoff and needs-reauth with the calendar
      await syncAccountContacts(
        { db, client, onChanged: (id) => this.deps.events.onContactsChanged?.(id) },
        getCalAccount(db, account.id) ?? account,
        { force }
      )
      ensureInstanceWindow(db)
      db.prepare('UPDATE cal_accounts SET last_sync = ? WHERE id = ?').run(Date.now(), account.id)
      this.setState(account, 'idle', null)
      return 'ok'
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (error instanceof DavAuthError) {
        this.setState(account, 'needs-reauth', message)
        return 'needs-reauth'
      }
      console.warn(`[calendar:${account.name}] ${message}`)
      this.setState(account, 'error', message)
      return 'error'
    } finally {
      this.running = false
    }
  }

  private setState(account: CalAccountRow, state: CalSyncState, detail: string | null): void {
    this.deps.db
      .prepare('UPDATE cal_accounts SET state = ?, last_error = ? WHERE id = ?')
      .run(state, detail, account.id)
    this.deps.onState(account.id, state, detail)
  }

  isRunning(): boolean {
    return this.running
  }

  private async run(): Promise<void> {
    while (!this.stopped) {
      this.deps.onState(this.accountId, 'connecting', null)
      const outcome = await this.runOnce()
      if (this.stopped) break
      let delay: number | null
      if (outcome === 'ok') {
        this.attempt = 0
        delay = pollDelay()
      } else if (outcome === 'needs-reauth') {
        // No backoff loop against wrong credentials: wait until the user intervenes
        this.needsReauth = true
        this.attempt = 0
        delay = null
      } else {
        delay = backoffDelay(this.attempt)
        this.attempt += 1
      }
      if (this.kicked && delay !== null) {
        this.kicked = false
        continue
      }
      await new Promise<void>((resolve) => {
        const timer = delay === null ? null : setTimeout(resolve, delay)
        this.wake = () => {
          if (timer) clearTimeout(timer)
          resolve()
        }
      })
      this.wake = null
      this.needsReauth = false
    }
  }
}

// --- Engine -----------------------------------------------------------------------------------------

/** Manages the loops of all calendar accounts. */
export class CalendarSyncEngine {
  private db: Database.Database | null = null
  private loops = new Map<number, AccountLoop>()
  private states = new Map<number, { state: CalSyncState; detail: string | null }>()
  private errorSince = new Map<number, number>()
  private events: SyncEvents = { onChanged: () => {}, onConflict: () => {} }
  private stateListener: (accountId: number, state: CalSyncState, detail: string | null) => void =
    () => {}

  init(
    db: Database.Database,
    events: SyncEvents,
    onState: (accountId: number, state: CalSyncState, detail: string | null) => void
  ): void {
    this.db = db
    this.events = events
    this.stateListener = onState
  }

  startAll(): void {
    if (!this.db) return
    const rows = this.db.prepare('SELECT id FROM cal_accounts').all() as Array<{ id: number }>
    for (const { id } of rows) this.startAccount(id)
  }

  startAccount(accountId: number): void {
    if (!this.db || this.loops.has(accountId)) return
    const loop = new AccountLoop(accountId, {
      db: this.db,
      events: this.events,
      onState: (id, state, detail) => {
        this.states.set(id, { state, detail })
        if (state === 'error' || state === 'needs-reauth') {
          if (!this.errorSince.has(id)) this.errorSince.set(id, Date.now())
        } else if (state === 'idle' || state === 'off') {
          this.errorSince.delete(id)
        }
        this.stateListener(id, state, detail)
      }
    })
    this.loops.set(accountId, loop)
    loop.start()
  }

  stopAccount(accountId: number): void {
    this.loops.get(accountId)?.stop()
    this.loops.delete(accountId)
    this.states.delete(accountId)
    this.errorSince.delete(accountId)
  }

  stopAll(): void {
    for (const id of [...this.loops.keys()]) this.stopAccount(id)
  }

  /** Credentials changed: restart the loop (leaves needs-reauth). */
  restartAccount(accountId: number): void {
    this.stopAccount(accountId)
    this.startAccount(accountId)
  }

  getState(accountId: number): {
    state: CalSyncState
    detail: string | null
    errorSince: number | null
  } {
    const known = this.states.get(accountId)
    return {
      state: known?.state ?? 'off',
      detail: known?.detail ?? null,
      errorSince: this.errorSince.get(accountId) ?? null
    }
  }

  /** Manual refresh (all accounts or one); clears needs-reauth (user action). */
  refresh(accountId?: number, force = false): void {
    const targets = accountId !== undefined ? [this.loops.get(accountId)] : [...this.loops.values()]
    for (const loop of targets) loop?.refreshNow({ force, clearReauth: true })
  }

  /** After a local change: upload promptly. */
  kick(accountId: number): void {
    this.loops.get(accountId)?.refreshNow()
  }

  wakeAll(): void {
    for (const loop of this.loops.values()) loop.wakeUp()
  }
}

export const calendarSync = new CalendarSyncEngine()
