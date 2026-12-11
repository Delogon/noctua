import type Database from 'better-sqlite3-multiple-ciphers'
import { ACCOUNT_COLORS } from '@shared/types'
import type { CalendarEventFields } from '@shared/calendar-types'
import { isDev } from '../dev-mode'
import { setLocalOnly } from '../privacy'
import { setSecret } from '../auth/secrets'
import { accountSecretKey } from '../auth/providers'
import { parseMail } from '../mail/parser'
import { storeBody, upsertEnvelope, type EnvelopeData } from '../mail/ingest'
import { createEventIcs, updateIcs, type EditContext } from '../calendar/edit'
import { setFreeBusyDeps } from '../calendar/freebusy'
import { calSecretKey, newObjectHref, upsertObject } from '../calendar/repo'
import { upsertContact } from '../contacts/repo'
import { buildTodoIcs, fieldsHash, taskUid } from '../tasks/todo'
import { createProfile, setProfileKey, setTaskAssignment } from '../ai/providers/registry'
import {
  buildDemoMime,
  DAY,
  dayOf,
  DEMO_EMAIL,
  demoMails,
  demoScheduleResponse,
  HOUR,
  pad,
  TZ,
  weekStart
} from './demo-seed-data'

export { DEMO_EMAIL }

export function demoSeedRequested(): boolean {
  return isDev && process.env.NOCTUA_DEMO_SEED === '1'
}

function seedPerfSmokeInboxVolume(
  db: Database.Database,
  accountId: number,
  inboxFolderId: number,
  now: number,
  count: number,
  insAnn: Database.Statement
): number {
  const senders = [
    ['Weekly Dispatch', 'news@perf-synthetic.example'],
    ['Marta Lindqvist', 'marta@perf-synthetic.example'],
    ['CodeForge', 'notifications@perf-synthetic.example'],
    ['ParcelHub', 'orders@perf-synthetic.example'],
    ['Jonas Weber', 'jonas@perf-synthetic.example'],
    ['Acme Billing', 'billing@perf-synthetic.example']
  ] as const
  let inserted = 0
  let uid = 1000
  for (let i = 0; i < count; i++) {
    const [fromName, fromAddr] = senders[i % senders.length]
    const date = now - (i + 1) * 90_000
    const threadSuffix = `perf-${i}`
    const env: EnvelopeData = {
      uid: uid++,
      gmMsgid: null,
      gmThrid: null,
      messageId: `<${threadSuffix}@perf-synthetic.example>`,
      inReplyTo: null,
      references: [],
      subject: `Synthetic mailbox item ${i + 1} about rollout ${threadSuffix}`,
      fromAddr,
      fromName,
      to: [{ name: 'Nora Brandt', address: DEMO_EMAIL }],
      cc: [],
      replyTo: [],
      date,
      internalDate: date,
      size: 4000,
      flags: new Set(i % 4 === 0 ? [] : ['\\Seen']),
      hasAttachments: i % 7 === 0,
      listUnsubscribe: false,
      listUnsubscribeUrl: null,
      listUnsubscribePost: false
    }
    const res = upsertEnvelope(db, accountId, inboxFolderId, env)
    if (!res) continue
    inserted += 1
    if (i % 3 === 0) {
      insAnn.run(
        res.messageId,
        'work',
        (i % 5) + 1,
        `Synthetic summary for item ${i + 1}: rollout status unchanged.`,
        JSON.stringify([]),
        i % 2,
        now
      )
    }
  }
  return inserted
}

async function seedMail(db: Database.Database, now: number): Promise<number> {
  const color = ACCOUNT_COLORS[0]
  const acc = Number(
    db
      .prepare(
        `INSERT INTO accounts (email, account_name, display_name, provider, credential_type,
           imap_host, imap_port, smtp_host, smtp_port, ai_enabled, color, created_at)
         VALUES (?, 'Work', 'Nora Brandt', 'imap', 'password', 'imap.acme-corp.example', 993,
           'smtp.acme-corp.example', 465, 1, ?, ?)`
      )
      .run(DEMO_EMAIL, color, now).lastInsertRowid
  )
  setSecret(accountSecretKey(acc), 'demo-password')

  const folderIds: Record<string, number> = {}
  const mkFolder = db.prepare(
    `INSERT INTO folders (account_id, path, special_use, uidvalidity, uidnext, sync_mode, last_synced_at)
     VALUES (?, ?, ?, 1, 100, 'full', ?)`
  )
  for (const [key, path, use] of [
    ['inbox', 'INBOX', '\\Inbox'],
    ['sent', 'Sent', '\\Sent'],
    ['drafts', 'Drafts', '\\Drafts'],
    ['spam', 'Junk', '\\Junk'],
    ['trash', 'Trash', '\\Trash'],
    ['archive', 'Archive', '\\Archive']
  ] as const) {
    folderIds[key] = Number(mkFolder.run(acc, path, use, now).lastInsertRowid)
  }

  const insAnn = db.prepare(
    `INSERT INTO ai_annotations (message_id, category, priority, summary, action_items_json,
       needs_reply, confidence, model, prompt_version, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0.9, 'demo', 1, ?)`
  )
  let uid = 1
  for (const m of demoMails(now)) {
    const to = m.to ?? `Nora Brandt <${DEMO_EMAIL}>`
    const parsed = await parseMail(Buffer.from(buildDemoMime(m, to, now), 'utf8'))
    const date = now - m.ageMin * 60_000
    const env: EnvelopeData = {
      uid: uid++,
      gmMsgid: null,
      gmThrid: null,
      messageId: `<${m.messageId}>`,
      inReplyTo: m.inReplyTo ? `<${m.inReplyTo}>` : null,
      references: m.inReplyTo ? [`<${m.inReplyTo}>`] : [],
      subject: m.subject,
      fromAddr: m.from[1],
      fromName: m.from[0],
      to: parsed.to,
      cc: [],
      replyTo: [],
      date,
      internalDate: date,
      size: 4000,
      flags: new Set([
        ...(m.seen || m.folder === 'sent' ? ['\\Seen'] : []),
        ...(m.flagged ? ['\\Flagged'] : [])
      ]),
      hasAttachments: !!m.attachment,
      listUnsubscribe: !!m.extraHeaders?.some((h) => h.startsWith('List-Unsubscribe:')),
      listUnsubscribeUrl: m.extraHeaders?.some((h) => h.startsWith('List-Unsubscribe:'))
        ? 'https://weeklydispatch.example/unsubscribe'
        : null,
      listUnsubscribePost: !!m.extraHeaders?.some((h) => h.startsWith('List-Unsubscribe-Post'))
    }
    const res = upsertEnvelope(db, acc, folderIds[m.folder], env)
    if (!res) continue
    storeBody(db, res.messageId, parsed)
    if (m.ai) {
      insAnn.run(
        res.messageId,
        m.ai.category,
        m.ai.priority,
        m.ai.summary,
        JSON.stringify(m.ai.actions ?? []),
        m.ai.needsReply ? 1 : 0,
        now
      )
    }
  }
  if (process.env.NOCTUA_PERF_SMOKE === '1') {
    const extra = Math.max(0, Math.min(2000, Number(process.env.NOCTUA_PERF_SMOKE_THREADS ?? 0)))
    if (extra > 0) {
      seedPerfSmokeInboxVolume(db, acc, folderIds.inbox, now, extra, insAnn)
    }
  }
  return acc
}

interface Ev {
  summary: string
  day: number
  from?: string
  to?: string
  allDayDays?: number
  endDay?: number
  location?: string
  description?: string
  rrule?: string
  attendees?: CalendarEventFields['attendees']
  organizer?: CalendarEventFields['organizer']
  alarms?: boolean
  transparent?: boolean
}

function seedCalendar(
  db: Database.Database,
  now: number,
  mailAccountId: number
): { tasksCal: number } {
  const accId = Number(
    db
      .prepare(
        `INSERT INTO cal_accounts (name, server_url, principal_url, home_url, username, mail_account_id,
           schedule_inbox_url, schedule_outbox_url, user_addresses, auto_schedule, dav_capabilities,
           state, last_sync, created_at)
         VALUES ('Acme Nextcloud', 'https://cloud.acme-corp.example/remote.php/dav',
           '/remote.php/dav/principals/users/nora/', 'https://cloud.acme-corp.example/remote.php/dav/calendars/nora/',
           ?, ?, '/remote.php/dav/calendars/nora/inbox/', 'https://cloud.acme-corp.example/remote.php/dav/calendars/nora/outbox/', ?, 1,
           '["calendar-access","calendar-auto-schedule","addressbook"]', 'idle', ?, ?)`
      )
      .run(DEMO_EMAIL, mailAccountId, JSON.stringify([DEMO_EMAIL]), now - 4 * 60_000, now)
      .lastInsertRowid
  )
  setSecret(calSecretKey(accId), 'demo-password')

  const mkCal = db.prepare(
    `INSERT INTO calendars (account_id, url, display_name, color, components, read_only, supports_sync, sort_order, color_user_set)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, 0)`
  )
  const base = 'https://cloud.acme-corp.example/remote.php/dav/calendars/nora/'
  const cal = (
    slug: string,
    name: string,
    color: string | null,
    comps: string,
    ro: number,
    order: number
  ): number =>
    Number(mkCal.run(accId, `${base}${slug}/`, name, color, comps, ro, order).lastInsertRowid)
  const work = cal('work', 'Work', '#2F5D8A', 'VEVENT', 0, 0)
  const personal = cal('personal', 'Personal', '#3F6B4F', 'VEVENT', 0, 1)
  const team = cal('team-holidays', 'Team holidays', '#B8791F', 'VEVENT', 1, 2)
  const tasksCal = cal('tasks', 'Tasks', '#6B4A8A', 'VTODO', 0, 3)
  db.prepare(
    "INSERT OR REPLACE INTO settings (key, value) VALUES ('calendar.defaultCalendarId', ?)"
  ).run(String(work))

  let n = 0
  const mkCtx = (): EditContext => ({ now, newUid: () => `demo-${++n}@acme-corp.example` })
  const ws = weekStart(now)
  const att = (
    email: string,
    name: string,
    partstat: string,
    role = 'REQ-PARTICIPANT'
  ): CalendarEventFields['attendees'][number] => ({
    email,
    name,
    role,
    partstat,
    rsvp: partstat === 'NEEDS-ACTION',
    cutype: 'INDIVIDUAL'
  })
  const me = { email: DEMO_EMAIL, name: 'Nora Brandt' }

  const add = (calId: number, e: Ev): { objectId: number; ics: string; href: string } => {
    const dayMs = ws + e.day * DAY
    let time: CalendarEventFields['time']
    if (e.allDayDays) {
      time = {
        allDay: true,
        start: dayOf(dayMs),
        end: dayOf(dayMs + e.allDayDays * DAY + 3 * HOUR),
        tzid: null
      }
    } else {
      const [fh, fm] = (e.from ?? '09:00').split(':').map(Number)
      const [th, tm] = (e.to ?? '10:00').split(':').map(Number)
      const endDayMs = ws + (e.endDay ?? e.day) * DAY
      const mk = (ms: number, h: number, mi: number): string =>
        `${dayOf(ms)}T${pad(h)}:${pad(mi)}:00`
      time = { allDay: false, start: mk(dayMs, fh, fm), end: mk(endDayMs, th, tm), tzid: TZ }
    }
    const fields: CalendarEventFields = {
      summary: e.summary,
      location: e.location ?? null,
      description: e.description ?? null,
      time,
      rrule: e.rrule ?? null,
      status: null,
      transparency: e.transparent ? 'TRANSPARENT' : null,
      alarms: e.alarms
        ? [
            {
              action: 'DISPLAY',
              relativeTo: 'START',
              offsetSeconds: -900,
              absoluteUtc: null,
              description: null
            }
          ]
        : [],
      attendees: e.attendees ?? [],
      organizer: e.organizer ?? null
    }
    const { ics, uid } = createEventIcs(fields, mkCtx())
    const calRow = db.prepare('SELECT url FROM calendars WHERE id = ?').get(calId) as {
      url: string
    }
    const href = newObjectHref(calRow.url, uid)
    const objectId = upsertObject(db, { calendarId: calId, href, etag: `"demo-${n}"`, ics })
    return { objectId, ics, href }
  }

  const sync = add(work, {
    summary: 'Team sync',
    day: 0,
    from: '10:00',
    to: '10:45',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
    location: 'Meeting room Lighthouse',
    alarms: true
  })
  const rid = db
    .prepare(
      'SELECT recurrence_id r FROM cal_instances WHERE object_id = ? ORDER BY start_utc LIMIT 2'
    )
    .all(sync.objectId) as Array<{ r: string | null }>
  const second = rid[1]?.r
  if (second) {
    const nextMon = ws + 7 * DAY
    const out = updateIcs(
      sync.ics,
      {
        scope: 'this',
        recurrenceId: second,
        patch: {
          summary: 'Team sync (moved)',
          time: {
            allDay: false,
            start: `${dayOf(nextMon)}T14:00:00`,
            end: `${dayOf(nextMon)}T14:45:00`,
            tzid: TZ
          }
        }
      },
      mkCtx()
    )
    upsertObject(db, { calendarId: work, href: sync.href, etag: '"demo-sync"', ics: out.ics })
  }

  const today = (new Date(now).getDay() + 6) % 7
  const nextHour = new Date(now)
  nextHour.setMinutes(0, 0, 0)
  const h0 = Math.min(nextHour.getHours() + 1, 20)
  add(work, {
    summary: 'Sprint planning',
    day: today,
    from: `${pad(h0)}:00`,
    to: `${pad(h0 + 1)}:30`,
    location: 'Zoom',
    alarms: true
  })
  add(personal, {
    summary: 'Dentist',
    day: today,
    from: `${pad(Math.min(h0 + 3, 21))}:00`,
    to: `${pad(Math.min(h0 + 3, 21))}:45`,
    location: 'Dr. Albrecht, Hafenstr. 12'
  })

  add(work, { summary: 'Design review', day: 1, from: '10:00', to: '11:30', location: 'Room 2.04' })
  add(work, {
    summary: 'Customer call: Nordwind',
    day: 1,
    from: '10:30',
    to: '12:00',
    location: 'Zoom'
  })
  add(personal, {
    summary: 'Lunch with Sven',
    day: 1,
    from: '12:15',
    to: '13:15',
    location: 'Cafe Seeblick',
    transparent: true
  })
  add(work, { summary: '1:1 Anna', day: 1, from: '11:00', to: '11:45' })

  add(work, {
    summary: 'Quarterly planning',
    day: 2,
    from: '14:00',
    to: '15:30',
    location: 'Boardroom',
    description: 'Review Q3 results, agree on priorities for Q4. Slides are in the shared folder.',
    organizer: me,
    attendees: [
      att(DEMO_EMAIL, 'Nora Brandt', 'ACCEPTED'),
      att('jonas.weber@acme-corp.example', 'Jonas Weber', 'ACCEPTED'),
      att('lena.fischer@acme-corp.example', 'Lena Fischer', 'TENTATIVE'),
      att('priya.nair@acme-partners.example', 'Priya Nair', 'NEEDS-ACTION'),
      att('marta.lindqvist@acme-partners.example', 'Marta Lindqvist', 'DECLINED', 'OPT-PARTICIPANT')
    ],
    alarms: true
  })
  add(personal, { summary: "Anna's birthday", day: 2, allDayDays: 1 })
  add(work, { summary: 'Team offsite', day: 3, allDayDays: 3, location: 'Lakeside Lodge' })
  add(work, {
    summary: 'Workshop: onboarding flow',
    day: 3,
    from: '14:30',
    to: '16:00',
    location: 'Room 3.01'
  })
  add(work, {
    summary: 'Release night',
    day: 4,
    from: '22:00',
    to: '01:30',
    endDay: 5,
    location: 'On call'
  })
  add(team, { summary: 'Public holiday (Berlin)', day: 7 + 4, allDayDays: 1 })
  add(work, { summary: 'Board meeting', day: 9, from: '09:00', to: '12:00', location: 'HQ' })
  add(personal, { summary: 'Train to Hamburg', day: 12, from: '08:12', to: '11:40' })
  add(work, { summary: 'Product demo', day: 15, from: '16:00', to: '17:00' })
  add(personal, { summary: 'Vacation', day: 18, allDayDays: 4 })
  add(work, { summary: 'Retro', day: 16, from: '15:00', to: '16:00' })
  add(work, { summary: 'Hiring panel', day: 20, from: '13:00', to: '14:30' })
  add(work, { summary: 'Budget review', day: 22, from: '10:00', to: '11:00' })
  return { tasksCal }
}

function seedTasks(db: Database.Database, now: number, accountId: number, tasksCal: number): void {
  const budget = db.prepare("SELECT id FROM messages WHERE subject LIKE 'Q4 budget%'").get() as
    | { id: number }
    | undefined
  const ins = db.prepare(
    `INSERT INTO tasks (source_kind, source_id, account_id, title, notes, due_date, status, created_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  const rows: Array<{
    id: number
    title: string
    notes: string | null
    due: string | null
    status: string
  }> = []
  const add = (
    kind: 'mail' | 'manual',
    src: number | null,
    title: string,
    notes: string | null,
    due: string | null,
    status = 'open'
  ): number => {
    const id = Number(
      ins.run(
        kind,
        src,
        kind === 'mail' ? accountId : null,
        title,
        notes,
        due,
        status,
        now - HOUR,
        status === 'done' ? now - 30 * 60_000 : null
      ).lastInsertRowid
    )
    rows.push({ id, title, notes, due, status })
    return id
  }
  const day = (n: number): string => dayOf(now + n * DAY)
  add(
    'mail',
    budget?.id ?? null,
    'Review Q4 budget draft (marketing + contractors)',
    'Aus: Q4 budget draft: please review by Friday',
    day(3)
  )
  add('manual', null, 'Book train tickets for the offsite', null, day(1))
  add('manual', null, 'Send dietary requirements to Lena', 'Vegetarian, no nuts', day(2))
  add('manual', null, 'Renew parking permit', null, day(-1))
  add(
    'manual',
    null,
    'Prepare slides for quarterly planning',
    'Include the Q3 retro numbers',
    day(2)
  )
  add('manual', null, 'Order notebooks for the team', null, null)
  add('manual', null, 'Reply to Sven about climbing', null, null, 'done')

  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('tasks.caldavCalendar', ?)").run(
    String(tasksCal)
  )
  const calRow = db.prepare('SELECT url FROM calendars WHERE id = ?').get(tasksCal) as {
    url: string
  }
  const map = db.prepare(
    `INSERT INTO task_caldav (task_id, calendar_id, uid, synced_hash, synced_etag, last_synced) VALUES (?, ?, ?, ?, ?, ?)`
  )
  const link = (idx: number, mode: 'synced' | 'pending' | 'conflict'): void => {
    const r = rows[idx]
    const uid = taskUid(r.id)
    const fields = { title: r.title, notes: r.notes, due: r.due, done: r.status === 'done' }
    const ics = buildTodoIcs(uid, fields, { now })
    upsertObject(db, {
      calendarId: tasksCal,
      href: newObjectHref(calRow.url, uid),
      etag: `"todo-${r.id}"`,
      ics
    })
    if (mode === 'pending') {
      map.run(
        r.id,
        tasksCal,
        uid,
        fieldsHash({ ...fields, title: r.title + ' (old)' }),
        `"todo-${r.id}"`,
        now - HOUR
      )
    } else {
      map.run(r.id, tasksCal, uid, fieldsHash(fields), `"todo-${r.id}"`, now - 10 * 60_000)
    }
    if (mode === 'conflict') {
      db.prepare(
        `INSERT INTO cal_pending_ops (account_id, calendar_id, object_id, kind, href, uid, base_etag, summary, status, attempts, last_error, created_at)
         VALUES ((SELECT account_id FROM calendars WHERE id = ?), ?, NULL, 'update', ?, ?, NULL, ?, 'dead', 1, 'conflict', ?)`
      ).run(tasksCal, tasksCal, newObjectHref(calRow.url, uid), uid, r.title, now - 5 * 60_000)
    }
  }
  link(0, 'synced')
  link(1, 'synced')
  link(2, 'pending')
  link(4, 'conflict')
  link(6, 'synced')
}

function seedContacts(db: Database.Database, now: number): void {
  const acc = (db.prepare('SELECT id FROM cal_accounts LIMIT 1').get() as { id: number }).id
  db.prepare(
    'INSERT OR REPLACE INTO contacts_accounts (account_id, enabled, home_url, error, last_sync) VALUES (?, 1, ?, NULL, ?)'
  ).run(
    acc,
    'https://cloud.acme-corp.example/remote.php/dav/addressbooks/users/nora/',
    now - 4 * 60_000
  )
  const mkBook = db.prepare(
    'INSERT INTO addressbooks (account_id, url, display_name, supports_sync, enabled, last_sync) VALUES (?, ?, ?, 1, ?, ?)'
  )
  const contacts = Number(
    mkBook.run(
      acc,
      'https://cloud.acme-corp.example/remote.php/dav/addressbooks/users/nora/contacts/',
      'Contacts',
      1,
      now - 4 * 60_000
    ).lastInsertRowid
  )
  mkBook.run(
    acc,
    'https://cloud.acme-corp.example/remote.php/dav/addressbooks/users/nora/team/',
    'Team directory',
    0,
    null
  )
  const people: Array<[string, string, string]> = [
    ['Marta Lindqvist', 'marta.lindqvist@acme-partners.example', 'Acme Partners'],
    ['Priya Nair', 'priya.nair@acme-partners.example', 'Acme Partners'],
    ['Jonas Weber', 'jonas.weber@acme-corp.example', 'Acme Corp'],
    ['Lena Fischer', 'lena.fischer@acme-corp.example', 'Acme Corp'],
    ['Mara Hoffmann', 'mara.hoffmann@acme-corp.example', 'Acme Corp'],
    ['Matteo Rossi', 'matteo.rossi@acme-partners.example', 'Acme Partners']
  ]
  people.forEach(([name, mail, org], i) => {
    const [given, ...rest] = name.split(' ')
    upsertContact(db, {
      addressBookId: contacts,
      href: `c${i}.vcf`,
      etag: `"c${i}"`,
      vcard: `BEGIN:VCARD\r\nVERSION:3.0\r\nUID:c${i}\r\nFN:${name}\r\nN:${rest.join(' ')};${given};;;\r\nORG:${org}\r\nEMAIL;TYPE=WORK:${mail}\r\nEND:VCARD\r\n`
    })
  })
}

function seedAi(): void {
  setProfileKey('openrouter', 'sk-or-demo-0000')
  const ollama = createProfile({
    name: 'Ollama (local)',
    baseUrl: 'http://localhost:11434/v1',
    apiStyle: 'chat',
    isLocal: true
  })
  setTaskAssignment('triage', ollama.id, 'llama3.1:8b')
  setTaskAssignment('draft', 'openrouter', 'anthropic/claude-sonnet-4.6')
}

export async function seedDemoData(db: Database.Database): Promise<void> {
  if (!isDev) return
  installDemoFreeBusy()
  const lang = process.env.NOCTUA_DEMO_LANG === 'de' ? 'de' : 'en'
  const set = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
  const existing = db.prepare('SELECT id FROM accounts WHERE email = ?').get(DEMO_EMAIL) as
    | { id: number }
    | undefined
  if (!existing) {
    const now = Date.now()
    const mailAcc = await seedMail(db, now)
    const { tasksCal } = seedCalendar(db, now, mailAcc)
    seedTasks(db, now, mailAcc, tasksCal)
    seedContacts(db, now)
    seedAi()
    if (process.env.NOCTUA_DEMO_ONBOARDING === '1') {
      set.run('noctua.onboardingStarted', '1')
    } else {
      set.run('noctua.onboarded', '1')
    }
    console.log('[demo] Demo-Daten angelegt')
  }
  set.run('ui.language', lang)
  setLocalOnly(process.env.NOCTUA_DEMO_LOCAL_ONLY === '1')
}

export function installDemoFreeBusy(): void {
  if (!isDev) return
  setFreeBusyDeps({
    getPassword: () => 'demo-password',
    fetch: async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      const recipients = (headers['Recipient'] ?? '')
        .split(',')
        .map((r) =>
          r
            .trim()
            .replace(/^mailto:/i, '')
            .toLowerCase()
        )
        .filter(Boolean)
      const body = typeof init?.body === 'string' ? init.body : ''
      const ts = (name: string): number => {
        const m = new RegExp(`${name}:(\\d{4})(\\d{2})(\\d{2})T(\\d{2})(\\d{2})(\\d{2})Z`).exec(
          body
        )
        return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : 0
      }
      return new Response(demoScheduleResponse(recipients, ts('DTSTART'), ts('DTEND')), {
        status: 200,
        headers: { 'Content-Type': 'application/xml' }
      })
    }
  })
}
