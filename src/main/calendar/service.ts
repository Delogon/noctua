import type Database from 'better-sqlite3-multiple-ciphers'
import type {
  CalendarAccountSummary,
  CalendarEditScope,
  CalendarEventDetail,
  CalendarEventInput,
  CalendarEventPatch,
  CalendarInstance,
  CalendarSummary
} from '@shared/calendar-types'
import { getDb } from '../db'
import { createEventIcs, deleteFromIcs, updateIcs, type EditContext } from './edit'
import {
  dateStringToUtcMs,
  eventTimes,
  exdatesOf,
  expandResource,
  parseCalendar,
  readFields,
  splitComponents,
  vtimezonesOf,
  wallToDateString,
  type Occurrence
} from './ics'
import {
  enqueueCreate,
  enqueueDelete,
  enqueueUpdate,
  getCalAccount,
  getCalendar,
  getInstanceWindow,
  getObject,
  type CalAccountRow,
  type CalendarRow,
  type CalObjectRow
} from './repo'
import {
  dropQueuedItip,
  planUpdate,
  queueForCreate,
  queueForDelete,
  withDefaultOrganizer,
  withDefaultOrganizerPatch,
  type SchedulingOptions
} from './organizer'
import { calendarSync } from './sync'
import { systemTimeZone, resolveZone } from './tz'

/**
 * Calendar domain API. All writes are optimistic: immediately in
 * the local DB (and thus in listEvents), the upload to the server goes
 * through cal_pending_ops and the sync engine.
 */

type ChangedFn = (accountId: number, calendarIds: number[]) => void
let changedFn: ChangedFn = () => {}

/** Set by the bootstrap: push `calendar:changed` after local changes. */
export function setCalendarChangedHandler(fn: ChangedFn): void {
  changedFn = fn
}

// --- Accounts & calendars --------------------------------------------------------------------

export function accountSummary(
  db: Database.Database,
  row: CalAccountRow,
  state?: { state: CalendarAccountSummary['state']; errorSince: number | null }
): CalendarAccountSummary {
  const engine = calendarSync.getState(row.id)
  const count = (
    db.prepare('SELECT count(*) n FROM calendars WHERE account_id = ?').get(row.id) as { n: number }
  ).n
  const ops = db
    .prepare(
      `SELECT sum(status = 'pending') p, sum(status = 'dead') d FROM cal_pending_ops WHERE account_id = ?`
    )
    .get(row.id) as { p: number | null; d: number | null }
  return {
    id: row.id,
    name: row.name,
    serverUrl: row.server_url,
    username: row.username,
    mailAccountId: row.mail_account_id,
    // If the engine isn't running (e.g. stopped), show the last stored state info
    state: state?.state ?? (engine.state === 'off' ? (row.state as never) : engine.state),
    lastError: engine.state === 'off' ? row.last_error : engine.detail,
    errorSince: state?.errorSince ?? engine.errorSince,
    lastSync: row.last_sync,
    autoSchedule: row.auto_schedule === 1,
    calendarCount: count,
    pendingOps: ops.p ?? 0,
    deadOps: ops.d ?? 0
  }
}

export function listAccounts(db: Database.Database = getDb()): CalendarAccountSummary[] {
  const rows = db.prepare('SELECT * FROM cal_accounts ORDER BY id').all() as CalAccountRow[]
  return rows.map((r) => accountSummary(db, r))
}

function toCalendarSummary(c: CalendarRow): CalendarSummary {
  return {
    id: c.id,
    accountId: c.account_id,
    url: c.url,
    displayName: c.display_name,
    color: c.color,
    components: c.components.split(',').filter(Boolean),
    readOnly: c.read_only === 1,
    visible: c.visible === 1,
    order: c.sort_order
  }
}

export function listCalendars(
  accountId?: number,
  db: Database.Database = getDb()
): CalendarSummary[] {
  const rows = (
    accountId === undefined
      ? db.prepare('SELECT * FROM calendars ORDER BY account_id, sort_order, display_name').all()
      : db
          .prepare('SELECT * FROM calendars WHERE account_id = ? ORDER BY sort_order, display_name')
          .all(accountId)
  ) as CalendarRow[]
  return rows.map(toCalendarSummary)
}

export function setCalendarVisible(
  calendarId: number,
  visible: boolean,
  db: Database.Database = getDb()
): void {
  const cal = requireCalendar(db, calendarId)
  db.prepare('UPDATE calendars SET visible = ? WHERE id = ?').run(visible ? 1 : 0, calendarId)
  changedFn(cal.account_id, [])
}

/** Set the color (#RRGGBB); null = back to the server color on the next sync. */
export function setCalendarColor(
  calendarId: number,
  color: string | null,
  db: Database.Database = getDb()
): void {
  const cal = requireCalendar(db, calendarId)
  if (color !== null && !/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error('Ungültige Farbe')
  db.prepare('UPDATE calendars SET color = ?, color_user_set = ? WHERE id = ?').run(
    color?.toLowerCase() ?? null,
    color === null ? 0 : 1,
    calendarId
  )
  changedFn(cal.account_id, [])
}

function requireCalendar(db: Database.Database, id: number): CalendarRow {
  const cal = getCalendar(db, id)
  if (!cal) throw new Error('Kalender nicht gefunden')
  return cal
}

// --- Reading events --------------------------------------------------------------------------------

export interface ListEventsInput {
  /** Start of the range (UTC ms, inclusive) */
  rangeStart: number
  /** End of the range (UTC ms, exclusive) */
  rangeEnd: number
  /** Only these calendars (regardless of `visible`); otherwise all visible ones */
  calendarIds?: number[]
  /** The viewer's time zone for all-day entries (default: system zone) */
  tz?: string
}

interface InstanceJoinRow {
  object_id: number
  calendar_id: number
  recurrence_id: string | null
  start_utc: number
  end_utc: number
  all_day: number
  start_day: string | null
  end_day: string | null
  is_override: number
  summary: string | null
  location: string | null
  status: string | null
  has_rrule: number
  pending_op: string | null
  read_only: number
}

function rowToInstance(r: InstanceJoinRow): CalendarInstance {
  return {
    key: `${r.object_id}:${r.recurrence_id ?? ''}`,
    objectId: r.object_id,
    calendarId: r.calendar_id,
    recurrenceId: r.recurrence_id,
    startUtc: r.start_utc,
    endUtc: r.end_utc,
    allDay: r.all_day === 1,
    startDay: r.start_day,
    endDay: r.end_day,
    summary: r.summary ?? '',
    location: r.location,
    status: r.status,
    recurring: r.has_rrule === 1,
    isOverride: r.is_override === 1,
    pending: r.pending_op !== null,
    readOnly: r.read_only === 1
  }
}

/**
 * Occurrences in [rangeStart, rangeEnd), expanded, sorted by start.
 * If the range lies within the materialized window, everything comes from cal_instances;
 * beyond it, recurring events are expanded directly.
 */
export function listEvents(
  input: ListEventsInput,
  db: Database.Database = getDb()
): CalendarInstance[] {
  const { rangeStart, rangeEnd } = input
  if (!(rangeEnd > rangeStart)) return []
  const tz = input.tz && resolveZoneSafe(input.tz) ? input.tz : systemTimeZone()
  const zone = resolveZone(tz)
  const firstDay = wallToDateString(zone.utcToWall(rangeStart))
  const lastDay = wallToDateString(zone.utcToWall(rangeEnd - 1))
  const window = getInstanceWindow(db)
  const inWindow = rangeStart >= window.from && rangeEnd <= window.to

  const calFilter =
    input.calendarIds === undefined
      ? 'c.visible = 1'
      : `c.id IN (${input.calendarIds.map(() => '?').join(',') || 'NULL'})`
  const params: unknown[] = [...(input.calendarIds ?? [])]
  const rows = db
    .prepare(
      `SELECT i.object_id, i.calendar_id, i.recurrence_id, i.start_utc, i.end_utc, i.all_day,
              i.start_day, i.end_day, i.is_override, i.summary, i.location, i.status,
              o.has_rrule, o.pending_op, c.read_only
       FROM cal_instances i
       JOIN cal_objects o ON o.id = i.object_id
       JOIN calendars c ON c.id = i.calendar_id
       WHERE ${calFilter}
         AND o.pending_op IS NOT 'delete'
         ${inWindow ? '' : 'AND o.has_rrule = 0'}
         AND (
           (i.all_day = 0 AND i.start_utc < ? AND (i.end_utc > ? OR (i.end_utc = i.start_utc AND i.start_utc >= ?)))
           OR (i.all_day = 1 AND i.start_day <= ? AND i.end_day > ?)
         )
       ORDER BY i.start_utc, i.end_utc`
    )
    .all(...params, rangeEnd, rangeStart, rangeStart, lastDay, firstDay) as InstanceJoinRow[]
  const out = rows.map(rowToInstance)

  if (!inWindow) {
    const objects = db
      .prepare(
        `SELECT o.*, c.read_only FROM cal_objects o JOIN calendars c ON c.id = o.calendar_id
         WHERE ${calFilter} AND o.has_rrule = 1 AND o.component = 'VEVENT' AND o.pending_op IS NOT 'delete'`
      )
      .all(...params) as Array<CalObjectRow & { read_only: number }>
    for (const obj of objects) {
      let occurrences: Occurrence[]
      try {
        occurrences = expandResource(parseCalendar(obj.ics), {
          windowStart: rangeStart,
          windowEnd: rangeEnd
        })
      } catch {
        continue
      }
      for (const occ of occurrences) {
        if (occ.allDay) {
          if (!(occ.startDay! <= lastDay && occ.endDay! > firstDay)) continue
        }
        out.push({
          key: `${obj.id}:${occ.recurrenceId ?? ''}`,
          objectId: obj.id,
          calendarId: obj.calendar_id,
          recurrenceId: occ.recurrenceId,
          startUtc: occ.startUtc,
          endUtc: occ.endUtc,
          allDay: occ.allDay,
          startDay: occ.startDay,
          endDay: occ.endDay,
          summary: textOf(occ, 'summary') ?? '',
          location: textOf(occ, 'location'),
          status: textOf(occ, 'status')?.toUpperCase() ?? null,
          recurring: true,
          isOverride: occ.isOverride,
          pending: obj.pending_op !== null,
          readOnly: obj.read_only === 1
        })
      }
    }
    out.sort((a, b) => a.startUtc - b.startUtc || a.endUtc - b.endUtc)
  }
  return out
}

function textOf(occ: Occurrence, name: string): string | null {
  const v = occ.comp.getFirstPropertyValue(name)
  return typeof v === 'string' && v !== '' ? v : null
}

function resolveZoneSafe(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** Details of an event or an occurrence (`recurrenceId` from CalendarInstance). */
export function getEvent(
  objectId: number,
  recurrenceId: string | null = null,
  db: Database.Database = getDb()
): CalendarEventDetail {
  const obj = getObject(db, objectId)
  if (!obj || obj.pending_op === 'delete') throw new Error('Termin nicht gefunden')
  if (obj.component !== 'VEVENT') throw new Error('Das ist kein Termin')
  const cal = requireCalendar(db, obj.calendar_id)
  const root = parseCalendar(obj.ics)
  const vtz = vtimezonesOf(root)
  const { master, overrides } = splitComponents(root, 'vevent')
  const recurring = !!master && (master.hasProperty('rrule') || master.hasProperty('rdate'))

  let occ: Occurrence | undefined
  if (recurrenceId !== null) {
    const center =
      recurrenceId.length === 10 ? dateStringToUtcMs(recurrenceId) : Date.parse(recurrenceId)
    if (!Number.isFinite(center)) throw new Error('Ungültige Vorkommens-ID')
    occ = expandResource(root, {
      windowStart: center - 86_400_000,
      windowEnd: center + 4 * 86_400_000
    }).find((o) => o.recurrenceId === recurrenceId)
    // Moved exception: may lie outside the search range
    occ ??= expandResource(root, { windowStart: 0, windowEnd: 0, all: true }).find(
      (o) => o.recurrenceId === recurrenceId
    )
    if (!occ) throw new Error('Termin der Serie nicht gefunden')
  } else {
    const all = expandResource(root, { windowStart: 0, windowEnd: 0, all: true })
    occ = all[0]
    if (!occ) {
      // Series without occurrences in the counting range: show the master event itself
      const first = expandResource(root, {
        windowStart: obj.dtstart_utc ?? 0,
        windowEnd: (obj.dtstart_utc ?? 0) + 1
      })[0]
      occ = first
    }
    if (!occ) throw new Error('Termin ohne passendes Vorkommen')
    if (recurring && !occ.isOverride) occ = { ...occ, recurrenceId: null }
  }

  const comp = occ.comp
  const zoneId = occ.allDay ? null : (eventTimes(comp, vtz)?.start.tzid ?? null)
  const fields = readFields(comp, vtz, {
    startUtc: occ.startUtc,
    endUtc: occ.endUtc,
    allDay: occ.allDay,
    zone: resolveZone(zoneId, vtz),
    tzid: zoneId
  })
  // Show the master rule for generated occurrences too
  if (master && !occ.isOverride)
    fields.rrule = master.getFirstPropertyValue('rrule')?.toString() ?? null
  const sequence = Number(comp.getFirstPropertyValue('sequence') ?? 0)
  return {
    objectId: obj.id,
    calendarId: obj.calendar_id,
    uid: obj.uid,
    etag: obj.etag,
    readOnly: cal.read_only === 1,
    pending: obj.pending_op !== null,
    recurrenceId: occ.recurrenceId,
    recurring: recurring || overrides.length > 0,
    isOverride: occ.isOverride,
    startUtc: occ.startUtc,
    endUtc: occ.endUtc,
    startDay: occ.startDay,
    endDay: occ.endDay,
    fields,
    exdates: master ? exdatesOf(master, vtz) : [],
    sequence: Number.isFinite(sequence) ? sequence : 0
  }
}

// --- Writing events -----------------------------------------------------------------------------------

function writableCalendar(db: Database.Database, id: number): CalendarRow {
  const cal = requireCalendar(db, id)
  if (cal.read_only) throw new Error('Dieser Kalender ist schreibgeschützt')
  if (!cal.components.split(',').includes('VEVENT'))
    throw new Error('Dieser Kalender unterstützt keine Termine')
  return cal
}

function afterWrite(cal: CalendarRow): void {
  changedFn(cal.account_id, [cal.id])
  calendarSync.kick(cal.account_id)
}

/** Create a new event (optimistically local, upload in the background). */
export function createEvent(
  input: CalendarEventInput,
  db: Database.Database = getDb(),
  ctx?: EditContext,
  scheduling: SchedulingOptions = {}
): { objectId: number } {
  const cal = writableCalendar(db, input.calendarId)
  const account = getCalAccount(db, cal.account_id)
  const { calendarId: _calendarId, ...rawFields } = input
  void _calendarId
  // With attendees the user is the organizer (default: primary address of the account)
  const fields = account ? withDefaultOrganizer(db, account, rawFields) : rawFields
  const { ics, uid } = createEventIcs(fields, ctx)
  let objectId = 0
  db.transaction(() => {
    objectId = enqueueCreate(db, cal, uid, ics)
    // Without server scheduling: the invitation goes out by mail after a successful PUT
    if (account) queueForCreate(db, account, uid, ics, scheduling, ctx?.now)
  })()
  afterWrite(cal)
  return { objectId }
}

/**
 * Update an event. `scope`: 'this' = this occurrence only (RECURRENCE-ID override),
 * 'following' = this and all following (the series is split via UNTIL, the
 * continuation is a new object), 'all' = whole series. For non-recurring
 * events 'all' always applies.
 */
export function updateEvent(
  objectId: number,
  scope: CalendarEditScope,
  recurrenceId: string | null,
  patch: CalendarEventPatch,
  db: Database.Database = getDb(),
  ctx?: EditContext,
  scheduling: SchedulingOptions = {}
): { objectId: number; createdObjectId: number | null } {
  const obj = getObject(db, objectId)
  if (!obj || obj.pending_op === 'delete') throw new Error('Termin nicht gefunden')
  const cal = writableCalendar(db, obj.calendar_id)
  const account = getCalAccount(db, cal.account_id)
  const result = updateIcs(
    obj.ics,
    {
      scope,
      recurrenceId,
      patch: account ? withDefaultOrganizerPatch(db, account, obj.ics, patch) : patch
    },
    ctx
  )
  let createdObjectId: number | null = null
  db.transaction(() => {
    // Organizer with attendees: maintain SEQUENCE/PARTSTAT per RFC 5546, queue mails
    const plan = account
      ? planUpdate(db, account, obj.uid, obj.ics, result.ics, scheduling, ctx?.now)
      : { ics: result.ics }
    enqueueUpdate(db, obj, cal, plan.ics)
    if (result.created) {
      createdObjectId = enqueueCreate(db, cal, result.created.uid, result.created.ics)
      if (account) queueForCreate(db, account, result.created.uid, result.created.ics, scheduling)
    }
  })()
  afterWrite(cal)
  return { objectId, createdObjectId }
}

/** Executes event deletion DB writes inside an active transaction and returns the affected calendar. */
export function deleteEventInTx(
  objectId: number,
  scope: CalendarEditScope,
  recurrenceId: string | null,
  db: Database.Database = getDb(),
  ctx?: EditContext,
  scheduling: SchedulingOptions = {}
): CalendarRow {
  const obj = getObject(db, objectId)
  if (!obj || obj.pending_op === 'delete') throw new Error('Termin nicht gefunden')
  const cal = writableCalendar(db, obj.calendar_id)
  const account = getCalAccount(db, cal.account_id)
  const result = deleteFromIcs(obj.ics, { scope, recurrenceId }, ctx)
  if (result.kind === 'delete') {
    if (account) {
      if (obj.pending_op === 'create') {
        // Never uploaded, never invited: discard the pending invitation, cancel nothing
        dropQueuedItip(db, account.id, obj.uid)
      } else {
        queueForDelete(db, account, obj.uid, obj.ics, { range: 'all' }, scheduling, ctx?.now)
      }
    }
    enqueueDelete(db, obj, cal)
  } else {
    if (account && recurrenceId !== null && scope !== 'all') {
      queueForDelete(
        db,
        account,
        obj.uid,
        obj.ics,
        { range: scope, recurrenceId },
        scheduling,
        ctx?.now
      )
    }
    enqueueUpdate(db, obj, cal, result.ics)
  }
  return cal
}

/** Notifies UI and kicks background CalDAV sync after a committed calendar write. */
export function notifyCalendarWrite(cal: CalendarRow): void {
  afterWrite(cal)
}

/** Delete an event (or an occurrence / the rest of a series). Scopes as for updateEvent. */
export function deleteEvent(
  objectId: number,
  scope: CalendarEditScope,
  recurrenceId: string | null,
  db: Database.Database = getDb(),
  ctx?: EditContext,
  scheduling: SchedulingOptions = {}
): void {
  const cal = db.transaction(() =>
    deleteEventInTx(objectId, scope, recurrenceId, db, ctx, scheduling)
  )()
  afterWrite(cal)
}

/**
 * Sets a fully built ICS version for an existing object (e.g. a
 * PARTSTAT change through RSVP or an incoming reply). Optimistically
 * local, upload via sync; no sending to attendees (the caller
 * decides on the reply path).
 */
export function applyIcsToObject(
  objectId: number,
  ics: string,
  db: Database.Database = getDb()
): void {
  const obj = getObject(db, objectId)
  if (!obj || obj.pending_op === 'delete') throw new Error('Termin nicht gefunden')
  const cal = writableCalendar(db, obj.calendar_id)
  db.transaction(() => enqueueUpdate(db, obj, cal, ics))()
  afterWrite(cal)
}

/** Creates a fully built ICS resource in the calendar (invitation accepted). */
export function createObjectFromIcs(
  calendarId: number,
  uid: string,
  ics: string,
  db: Database.Database = getDb()
): number {
  const cal = writableCalendar(db, calendarId)
  let objectId = 0
  db.transaction(() => {
    objectId = enqueueCreate(db, cal, uid, ics)
  })()
  afterWrite(cal)
  return objectId
}
