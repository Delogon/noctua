import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3-multiple-ciphers'
import { UserError } from '@shared/errors'
import type { FreeBusyResult } from '@shared/invitation-types'
import { getSecret } from '../auth/secrets'
import { getDb } from '../db'
import { DavClient, DavError, type FetchLike } from '../dav'
import { child, children, NS, parseXml, textOf } from '../dav/xml'
import { calendarAccountAddresses, myAddresses, ownAddressOf } from './identity'
import {
  buildFreeBusyRequest,
  findMyAttendee,
  mergeBusy,
  parseFreeBusy,
  ridKey,
  type BusyInterval
} from './itip'
import { parseCalendar, readAttendees, splitComponents, vtimezonesOf } from './ics'
import { calSecretKey, getCalAccount, type CalAccountRow } from './repo'
import { listEvents } from './service'
import { systemTimeZone, wallToUtcIana } from './tz'

/**
 * Free/busy: own availability from the local DB (`calendar:freebusy:self`) and
 * that of other attendees via the CalDAV scheduling outbox (RFC 6638 §5: POST of a
 * VFREEBUSY request). Without server support: only "me" from my own
 * calendars, everyone else `unavailable`.
 */

const MAX_RANGE_MS = 62 * 24 * 3600_000
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/

let defaultDeps: FreeBusyDeps = {}

/** Dev/demo only: fixed dependencies for `queryFreeBusy` (e.g. a demo server response). */
export function setFreeBusyDeps(deps: FreeBusyDeps): void {
  defaultDeps = deps
}

export interface FreeBusyDeps {
  fetch?: FetchLike
  getPassword?: (accountId: number) => string | null
  now?: () => number
  newUid?: () => string
}

// --- Own availability -------------------------------------------------------------------------------------

export interface SelfBusyInput {
  rangeStart: number
  rangeEnd: number
  calendarIds?: number[]
  /** This event does not count as busy (editor: the event itself) */
  excludeObjectId?: number
}

/**
 * Busy times from all (or the given) calendars: excluding cancelled
 * events, TRANSPARENT (free) ones and those I declined; TENTATIVE
 * (status or PARTSTAT) counts as BUSY-TENTATIVE.
 */
interface ParsedObjectCache {
  vtz: ReturnType<typeof vtimezonesOf>
  master: ReturnType<typeof splitComponents>['master']
  overrides: ReturnType<typeof splitComponents>['overrides']
}

function parseCachedObject(ics: string): ParsedObjectCache | null {
  try {
    const root = parseCalendar(ics)
    const { master, overrides } = splitComponents(root, 'vevent')
    return { vtz: vtimezonesOf(root), master, overrides }
  } catch {
    return null
  }
}

export function selfBusy(input: SelfBusyInput, db: Database.Database = getDb()): BusyInterval[] {
  if (!(input.rangeEnd > input.rangeStart)) return []
  const range = Math.min(input.rangeEnd, input.rangeStart + MAX_RANGE_MS * 3)
  const calendarIds =
    input.calendarIds ??
    (
      db
        .prepare(`SELECT id FROM calendars WHERE (',' || components || ',') LIKE '%,VEVENT,%'`)
        .all() as Array<{ id: number }>
    ).map((r) => r.id)
  const mine = myAddresses(db)
  const events = listEvents({ rangeStart: input.rangeStart, rangeEnd: range, calendarIds }, db)
  const zone = systemTimeZone()
  const cache = new Map<number, ParsedObjectCache | null>()
  const out: BusyInterval[] = []
  for (const e of events) {
    if (e.status === 'CANCELLED' || e.objectId === input.excludeObjectId) continue
    let cached = cache.get(e.objectId)
    if (cached === undefined) {
      const row = db.prepare('SELECT ics FROM cal_objects WHERE id = ?').get(e.objectId) as
        { ics: string } | undefined
      cached = row ? parseCachedObject(row.ics) : null
      cache.set(e.objectId, cached)
    }
    let tentative = e.status === 'TENTATIVE'
    if (cached) {
      const flags = occurrenceFlags(cached, e.recurrenceId, mine)
      if (flags.transparent || flags.declined) continue
      tentative = tentative || flags.tentative
    }
    let start = e.startUtc
    let end = e.endUtc
    if (e.allDay && e.startDay && e.endDay) {
      // All-day: local midnight instead of UTC midnight
      const [sy, sm, sd] = e.startDay.split('-').map(Number)
      const [ey, em, ed] = e.endDay.split('-').map(Number)
      start = wallToUtcIana({ y: sy, m: sm, d: sd, h: 0, mi: 0, s: 0 }, zone)
      end = wallToUtcIana({ y: ey, m: em, d: ed, h: 0, mi: 0, s: 0 }, zone)
    }
    out.push({
      startUtc: Math.max(start, input.rangeStart),
      endUtc: Math.min(end, input.rangeEnd),
      type: tentative ? 'BUSY-TENTATIVE' : 'BUSY'
    })
  }
  return mergeBusy(out)
}

function occurrenceFlags(
  cached: ParsedObjectCache,
  recurrenceId: string | null,
  mine: ReadonlySet<string>
): { transparent: boolean; declined: boolean; tentative: boolean } {
  try {
    const comp =
      (recurrenceId && cached.overrides.find((o) => ridKey(o, cached.vtz) === recurrenceId)) ||
      cached.master ||
      cached.overrides[0]
    if (!comp) return { transparent: false, declined: false, tentative: false }
    const transp = String(comp.getFirstPropertyValue('transp') ?? '').toUpperCase()
    const me = findMyAttendee(readAttendees(comp), mine)
    return {
      transparent: transp === 'TRANSPARENT',
      declined: me?.partstat === 'DECLINED',
      tentative: me?.partstat === 'TENTATIVE'
    }
  } catch {
    return { transparent: false, declined: false, tentative: false }
  }
}

// --- Scheduling outbox ----------------------------------------------------------------------------------------

export interface ScheduleRecipientResult {
  email: string
  ok: boolean
  status: string | null
  busy: BusyInterval[]
}

/** Read the scheduling outbox response (schedule-response, RFC 6638 §10.1). */
export function parseScheduleResponse(xml: string): ScheduleRecipientResult[] {
  const out: ScheduleRecipientResult[] = []
  let root
  try {
    root = parseXml(xml)
  } catch {
    return out
  }
  for (const resp of children(root, NS.caldav, 'response')) {
    const href = textOf(child(child(resp, NS.caldav, 'recipient'), NS.dav, 'href'))
    const email = href
      ? href
          .replace(/^mailto:/i, '')
          .trim()
          .toLowerCase()
      : null
    if (!email) continue
    const status = textOf(child(resp, NS.caldav, 'request-status'))
    const data = textOf(child(resp, NS.caldav, 'calendar-data'))
    // "2.0;Success" (also 2.x) = success; 3.x/5.x = error (e.g. 3.7 Invalid calendar user)
    const ok = status !== null && /^2\./.test(status)
    out.push({ email, ok, status, busy: ok && data ? parseFreeBusy(data) : [] })
  }
  return out
}

export interface FreeBusyQuery {
  accountId: number
  attendees: string[]
  rangeStart: number
  rangeEnd: number
}

/**
 * Busy intervals per address. "Me" always comes from the local DB (current,
 * including pending changes); everyone else via the scheduling outbox if
 * the account supports it, otherwise `unavailable`.
 */
export async function queryFreeBusy(
  query: FreeBusyQuery,
  db: Database.Database = getDb(),
  deps: FreeBusyDeps = defaultDeps
): Promise<FreeBusyResult[]> {
  const { rangeStart, rangeEnd } = query
  if (!(rangeEnd > rangeStart) || rangeEnd - rangeStart > MAX_RANGE_MS) {
    throw new UserError('Ungültiger Zeitraum (maximal 62 Tage)')
  }
  const account = getCalAccount(db, query.accountId)
  if (!account) throw new UserError('Kalender-Konto nicht gefunden')
  const mine = myAddresses(db)
  const emails: string[] = []
  for (const raw of query.attendees) {
    const e = raw
      .trim()
      .replace(/^mailto:/i, '')
      .toLowerCase()
    if (EMAIL_RE.test(e) && !emails.includes(e)) emails.push(e)
  }
  const results = new Map<string, FreeBusyResult>()
  const others: string[] = []
  for (const e of emails) {
    if (mine.has(e)) {
      results.set(e, {
        email: e,
        source: 'local',
        busy: selfBusy({ rangeStart, rangeEnd }, db),
        error: null
      })
    } else others.push(e)
  }

  if (others.length > 0) {
    const server = await serverFreeBusy(account, others, rangeStart, rangeEnd, db, deps)
    for (const e of others) {
      results.set(e, server.get(e) ?? { email: e, source: 'unavailable', busy: [], error: null })
    }
  }
  return emails.map((e) => results.get(e)!)
}

async function serverFreeBusy(
  account: CalAccountRow,
  emails: string[],
  rangeStart: number,
  rangeEnd: number,
  db: Database.Database,
  deps: FreeBusyDeps
): Promise<Map<string, FreeBusyResult>> {
  const out = new Map<string, FreeBusyResult>()
  const unavailable = (error: string | null): Map<string, FreeBusyResult> => {
    for (const e of emails) out.set(e, { email: e, source: 'unavailable', busy: [], error })
    return out
  }
  // The schedule-outbox URL is only offered by servers with scheduling (RFC 6638)
  if (!account.schedule_outbox_url) return unavailable(null)
  const organizer = ownAddressOf(db, account) ?? calendarAccountAddresses(account)[0]
  if (!organizer) return unavailable('Eigene Adresse unbekannt')
  const password = (deps.getPassword ?? ((id) => getSecret(calSecretKey(id))))(account.id)
  if (!password) return unavailable('Kein Passwort für das Kalender-Konto')
  const client = new DavClient({ username: account.username, password, fetch: deps.fetch })
  const now = deps.now?.() ?? Date.now()
  const body = buildFreeBusyRequest({
    organizer,
    attendees: emails,
    rangeStart,
    rangeEnd,
    uid: deps.newUid?.() ?? `${randomUUID()}@noctua`,
    now
  })
  try {
    const res = await client.request('POST', account.schedule_outbox_url, {
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        Originator: `mailto:${organizer}`,
        Recipient: emails.map((e) => `mailto:${e}`).join(', ')
      },
      body
    })
    for (const r of parseScheduleResponse(res.text)) {
      if (!emails.includes(r.email)) continue
      out.set(r.email, {
        email: r.email,
        source: r.ok ? 'server' : 'unavailable',
        busy: r.busy,
        error: r.ok ? null : (r.status ?? 'Keine Auskunft')
      })
    }
    return out
  } catch (error) {
    return unavailable(error instanceof DavError ? error.message : 'Free/Busy nicht abrufbar')
  }
}
