/**
 * The synthetic world the e2e tasks run in: one person's mailbox, calendars and
 * the answers the stub model gives about each mail. The tasks put it into the
 * local stub servers (IMAP, CalDAV, LLM) and the app syncs it like a real
 * account, so no test data lives in the app.
 *
 * Every name is invented and every address and link uses a reserved domain
 * (.example, .test); test/dev/synthetic-data.test.ts enforces that.
 */

export const OWNER = {
  name: 'Nora Brandt',
  email: 'nora.brandt@acme-corp.example',
  password: 'world-password-1',
  accountName: 'Work'
}

export const CALDAV_LOGIN = { user: 'nora', password: 'world-dav-password-1' }

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export interface WorldMail {
  folder: 'INBOX' | 'Sent' | 'Junk' | 'Archive'
  ageMin: number
  from: [name: string, address: string]
  to?: string
  subject: string
  messageId: string
  inReplyTo?: string
  text: string
  html?: string
  /** A text/calendar REQUEST part (an invitation) */
  calendar?: string
  attachment?: { name: string; type: string; content: string }
  extraHeaders?: string[]
  flags?: string[]
  /** What the stub model answers when the app triages this mail */
  triage?: TriageAnswer
  /** Delivered after the account is set up (new mail, not history: only new mail creates tasks) */
  arrivesLater?: boolean
}

export interface TriageAnswer {
  category:
    'personal' | 'work' | 'newsletter' | 'promotions' | 'notifications' | 'transactional' | 'other'
  priority: number
  summary: string
  action_items?: Array<{ title: string; due: string | null }>
  needs_reply?: boolean
}

/** YYYY-MM-DD of a local date */
export function dayOf(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** Monday 00:00 local time of the week that contains `now` */
export function weekStart(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d.getTime()
}

/** Local wall time as an iCalendar UTC stamp (the app shows it in its own zone) */
function icsUtc(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
}

const NEWSLETTER_HTML = `<!DOCTYPE html>
<html><body style="margin:0;padding:0;background-color:#f3efe6;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;">
 <tr><td style="padding:22px 28px 8px;font-family:Georgia,serif;font-size:13px;color:#8a3b12;">The Weekly Dispatch &middot; Issue 214</td></tr>
 <tr><td style="padding:0 28px 14px;font-family:Georgia,serif;font-size:30px;color:#1b1b1b;"><strong>Why small teams ship faster than big ones</strong></td></tr>
 <tr><td style="padding:0 28px;"><img src="https://images.weeklydispatch.example/issue-214/hero.jpg" width="544" height="260" alt="A desk with a typewriter"></td></tr>
 <tr><td style="padding:18px 28px 6px;font-family:Helvetica,Arial,sans-serif;font-size:15px;color:#333333;">
   Good morning,<br><br>This week we look at three habits that keep product teams fast: short feedback loops, written decisions and boring infrastructure.
 </td></tr>
 <tr><td style="padding:10px 28px;font-family:Helvetica,Arial,sans-serif;font-size:15px;">
   <a href="https://weeklydispatch.example/issue-214/feedback-loops">Read: Feedback loops, measured in hours</a>
 </td></tr>
 <tr><td style="padding:14px 28px 22px;font-size:11px;color:#8a8a8a;">
   <a href="https://weeklydispatch.example/unsubscribe">Unsubscribe</a>
 </td></tr>
</table>
<img src="https://tracking.weeklydispatch.example/open.gif?u=8f2c" width="1" height="1" alt="">
</body></html>`

const PHISH_HTML = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;">
<p>Dear customer,</p>
<p>we noticed an unusual sign-in to your account. Please confirm your details within 24 hours:</p>
<p><a href="https://login-secure.verify-account.example.net/session?id=4412">https://www.harbour-savings.example/account/confirm</a></p>
<p>Regards,<br>Customer Service</p></div>`

const SHIPPING_HTML = `<div style="font-family:Arial,sans-serif;color:#222;">
<h2>Your order is on its way</h2>
<p>Order #A-20931 &middot; Arrives Thursday</p>
<img src="https://cdn.parcelhub.example/orders/20931/item.jpg" width="160" height="160" alt="Notebook, A5 dotted">
<p><a href="https://parcelhub.example/track/PH88123">Track your parcel</a></p>
</div>`

function inviteIcs(now: number): string {
  const start = weekStart(now) + 3 * DAY + 15 * HOUR // Thursday 15:00
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Noctua e2e//World//EN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    'UID:kickoff-world@acme-partners.example',
    `DTSTAMP:${icsUtc(now - 3 * HOUR)}`,
    `DTSTART:${icsUtc(start)}`,
    `DTEND:${icsUtc(start + HOUR)}`,
    'SEQUENCE:0',
    'SUMMARY:Project kickoff: Harbour redesign',
    'LOCATION:Acme Partners HQ\\, Room 4.12',
    'ORGANIZER;CN=Marta Lindqvist:mailto:marta.lindqvist@acme-partners.example',
    `ATTENDEE;CN=${OWNER.name};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${OWNER.email}`,
    'ATTENDEE;CN=Jonas Weber;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED:mailto:jonas.weber@acme-corp.example',
    'END:VEVENT',
    'END:VCALENDAR',
    ''
  ].join('\r\n')
}

export function worldMails(now = Date.now()): WorldMail[] {
  const due = (days: number): string => dayOf(now + days * DAY)
  return [
    {
      folder: 'INBOX',
      ageMin: 25,
      from: ['The Weekly Dispatch', 'news@weeklydispatch.example'],
      subject: 'Why small teams ship faster than big ones',
      messageId: 'dispatch-214@weeklydispatch.example',
      text: 'The Weekly Dispatch, Issue 214. Read online: https://weeklydispatch.example/issue-214',
      html: NEWSLETTER_HTML,
      extraHeaders: ['List-Unsubscribe: <https://weeklydispatch.example/unsubscribe>'],
      triage: {
        category: 'newsletter',
        priority: 1,
        summary: 'Weekly essay on why small teams ship faster: feedback loops, written decisions.'
      }
    },
    {
      folder: 'INBOX',
      ageMin: 70,
      from: ['Marta Lindqvist', 'marta.lindqvist@acme-partners.example'],
      subject: 'Invitation: Project kickoff: Harbour redesign',
      messageId: 'kickoff-invite@acme-partners.example',
      text: 'Marta Lindqvist invited you to Project kickoff: Harbour redesign on Thursday at 15:00.',
      calendar: inviteIcs(now),
      triage: {
        category: 'work',
        priority: 4,
        summary: 'Marta invites you to the Harbour redesign kickoff on Thursday 15:00.'
      }
    },
    {
      folder: 'INBOX',
      ageMin: 140,
      from: ['Jonas Weber', 'jonas.weber@acme-corp.example'],
      subject: 'Q4 budget draft: please review by Friday',
      messageId: 'budget-q4-1@acme-corp.example',
      text: 'Hi Nora,\n\nattached is the first draft of the Q4 budget. Could you check the marketing lines and the contractor estimates before Friday noon? I need your sign-off to send it to finance.\n\nThe open points are on page 3.\n\nThanks,\nJonas',
      attachment: {
        name: 'Q4-budget-draft.pdf',
        type: 'application/pdf',
        content: '%PDF-1.4\n% synthetic e2e attachment\n'
      },
      flags: ['\\Flagged'],
      arrivesLater: true,
      triage: {
        category: 'work',
        priority: 5,
        summary: 'Jonas needs your review of the Q4 budget draft by Friday noon.',
        needs_reply: true,
        action_items: [{ title: 'Review Q4 budget draft (marketing + contractors)', due: due(3) }]
      }
    },
    {
      folder: 'INBOX',
      ageMin: 260,
      from: ['Harbour Savings Service', 'service@harbour-savings-alerts.example'],
      subject: 'Action required: confirm your account details',
      messageId: 'alert-4412@harbour-savings-alerts.example',
      text: 'Please confirm your account details: https://www.harbour-savings.example/account/confirm',
      html: PHISH_HTML,
      triage: {
        category: 'notifications',
        priority: 2,
        summary: 'Account confirmation request; the link text does not match its target.'
      }
    },
    {
      folder: 'INBOX',
      ageMin: 330,
      from: ['Lena Fischer', 'lena.fischer@acme-corp.example'],
      subject: 'Offsite logistics',
      messageId: 'offsite-1@acme-corp.example',
      text: 'Hi all,\n\nI booked the venue for the offsite (Thu to Sat). Can everyone tell me about dietary requirements by Wednesday?\n\nLena',
      flags: ['\\Seen'],
      triage: {
        category: 'work',
        priority: 3,
        summary: 'Lena asks for dietary requirements for the offsite by Wednesday.'
      }
    },
    {
      folder: 'INBOX',
      ageMin: 300,
      from: ['Jonas Weber', 'jonas.weber@acme-corp.example'],
      subject: 'Re: Offsite logistics',
      messageId: 'offsite-2@acme-corp.example',
      inReplyTo: 'offsite-1@acme-corp.example',
      text: 'Vegetarian for me, thanks! Also: can we start an hour later on Thursday? The train gets in at 10.',
      flags: ['\\Seen'],
      triage: {
        category: 'work',
        priority: 2,
        summary: 'Jonas is vegetarian and asks for a later start on Thursday.'
      }
    },
    {
      folder: 'Sent',
      ageMin: 280,
      from: [OWNER.name, OWNER.email],
      to: 'Lena Fischer <lena.fischer@acme-corp.example>',
      subject: 'Re: Offsite logistics',
      messageId: 'offsite-3@acme-corp.example',
      inReplyTo: 'offsite-2@acme-corp.example',
      text: 'Hi Lena,\n\nno dietary requirements on my side. A later start on Thursday works for me too.\n\nNora',
      flags: ['\\Seen']
    },
    {
      folder: 'INBOX',
      ageMin: 600,
      from: ['ParcelHub', 'orders@parcelhub.example'],
      subject: 'Your order #A-20931 has shipped',
      messageId: 'ship-20931@parcelhub.example',
      text: 'Your order #A-20931 has shipped. Track: https://parcelhub.example/track/PH88123',
      html: SHIPPING_HTML,
      triage: {
        category: 'transactional',
        priority: 2,
        summary: 'Order #A-20931 shipped, arriving Thursday.'
      }
    },
    {
      folder: 'INBOX',
      ageMin: 900,
      from: ['Sven Aaltonen', 'sven@aaltonen.example'],
      subject: 'Weekend plans?',
      messageId: 'weekend-1@aaltonen.example',
      text: 'Hey Nora,\n\nare you around on Saturday? We could finally try the new climbing hall.\n\nSven',
      triage: {
        category: 'personal',
        priority: 3,
        summary: 'Sven asks if you want to go climbing on Saturday.',
        needs_reply: true
      }
    },
    {
      folder: 'INBOX',
      ageMin: 1700,
      from: ['CodeForge', 'notifications@codeforge.example'],
      subject: '[harbour/web] CI failed on main (build #4821)',
      messageId: 'cf-4821@codeforge.example',
      text: 'The build for commit 3f9a1c2 on main failed. See the logs: https://codeforge.example/harbour/web/runs/4821',
      flags: ['\\Seen'],
      triage: { category: 'notifications', priority: 2, summary: 'CI build #4821 failed on main.' }
    }
  ]
}

/** The stub model's triage answer for the mail a prompt is about (longest subject wins). */
export function triageFor(prompt: string, now = Date.now()): TriageAnswer | null {
  const hits = worldMails(now)
    .filter((m) => m.triage && prompt.includes(m.subject))
    .sort((a, b) => b.subject.length - a.subject.length)
  return hits[0]?.triage ?? null
}

// --- Calendars --------------------------------------------------------------------------------

export interface WorldCalendar {
  slug: string
  name: string
  components: Array<'VEVENT' | 'VTODO'>
}

export const WORLD_CALENDARS: WorldCalendar[] = [
  { slug: 'work', name: 'Work', components: ['VEVENT'] },
  { slug: 'personal', name: 'Personal', components: ['VEVENT'] },
  { slug: 'tasks', name: 'Tasks', components: ['VTODO'] }
]

interface WorldEvent {
  calendar: 'work' | 'personal'
  uid: string
  summary: string
  /** Day offset from this week's Monday */
  day: number
  from?: [number, number]
  to?: [number, number]
  allDayDays?: number
  location?: string
  rrule?: string
}

function worldEvents(now: number): WorldEvent[] {
  const today = (new Date(now).getDay() + 6) % 7
  const h0 = Math.min(new Date(now).getHours() + 1, 20)
  return [
    {
      calendar: 'work',
      uid: 'team-sync',
      summary: 'Team sync',
      day: 0,
      from: [10, 0],
      to: [10, 45],
      location: 'Meeting room Lighthouse',
      rrule: 'FREQ=WEEKLY;BYDAY=MO'
    },
    {
      calendar: 'work',
      uid: 'sprint-planning',
      summary: 'Sprint planning',
      day: today,
      from: [h0, 0],
      to: [h0 + 1, 30],
      location: 'Room 1.10'
    },
    {
      calendar: 'personal',
      uid: 'dentist',
      summary: 'Dentist',
      day: today,
      from: [Math.min(h0 + 3, 21), 0],
      to: [Math.min(h0 + 3, 21), 45],
      location: 'Harbour Street 12'
    },
    {
      calendar: 'work',
      uid: 'design-review',
      summary: 'Design review',
      day: 1,
      from: [10, 0],
      to: [11, 30],
      location: 'Room 2.04'
    },
    {
      calendar: 'work',
      uid: 'quarterly-planning',
      summary: 'Quarterly planning',
      day: 2,
      from: [14, 0],
      to: [15, 30],
      location: 'Boardroom'
    },
    {
      calendar: 'work',
      uid: 'team-offsite',
      summary: 'Team offsite',
      day: 3,
      allDayDays: 3,
      location: 'Lakeside Lodge'
    },
    {
      calendar: 'work',
      uid: 'release-night',
      summary: 'Release night',
      day: 4,
      from: [22, 0],
      to: [25, 30],
      location: 'On call'
    },
    { calendar: 'personal', uid: 'vacation', summary: 'Vacation', day: 18, allDayDays: 4 }
  ]
}

function eventIcs(e: WorldEvent, now: number): string {
  const base = weekStart(now) + e.day * DAY
  const when = e.allDayDays
    ? [
        `DTSTART;VALUE=DATE:${dayOf(base).replace(/-/g, '')}`,
        `DTEND;VALUE=DATE:${dayOf(base + e.allDayDays * DAY + 3 * HOUR).replace(/-/g, '')}`
      ]
    : [
        `DTSTART:${icsUtc(base + e.from![0] * HOUR + e.from![1] * MIN)}`,
        `DTEND:${icsUtc(base + e.to![0] * HOUR + e.to![1] * MIN)}`
      ]
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Noctua e2e//World//EN',
    'BEGIN:VEVENT',
    `UID:${e.uid}@world.test`,
    `DTSTAMP:${icsUtc(now - DAY)}`,
    ...when,
    `SUMMARY:${e.summary}`,
    ...(e.location ? [`LOCATION:${e.location}`] : []),
    ...(e.rrule ? [`RRULE:${e.rrule}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
    ''
  ].join('\r\n')
}

/** Tasks on the server's task list (VTODO) */
const WORLD_TODOS: Array<{ uid: string; summary: string; dueDays: number | null; done?: boolean }> =
  [
    { uid: 'todo-train', summary: 'Book train tickets for the offsite', dueDays: 1 },
    { uid: 'todo-dietary', summary: 'Send dietary requirements to Lena', dueDays: 2 },
    { uid: 'todo-parking', summary: 'Renew parking permit', dueDays: -1 },
    { uid: 'todo-notebooks', summary: 'Order notebooks for the team', dueDays: null },
    { uid: 'todo-sven', summary: 'Reply to Sven about climbing', dueDays: null, done: true }
  ]

function todoIcs(t: (typeof WORLD_TODOS)[number], now: number): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Noctua e2e//World//EN',
    'BEGIN:VTODO',
    `UID:${t.uid}@world.test`,
    `DTSTAMP:${icsUtc(now - DAY)}`,
    `SUMMARY:${t.summary}`,
    ...(t.dueDays !== null
      ? [`DUE;VALUE=DATE:${dayOf(now + t.dueDays * DAY).replace(/-/g, '')}`]
      : []),
    `STATUS:${t.done ? 'COMPLETED' : 'NEEDS-ACTION'}`,
    'END:VTODO',
    'END:VCALENDAR',
    ''
  ].join('\r\n')
}

/** Every calendar object of the world, as [calendar slug, file name, ics] */
export function worldCalendarObjects(now = Date.now()): Array<[string, string, string]> {
  return [
    ...worldEvents(now).map((e): [string, string, string] => [
      e.calendar,
      `${e.uid}.ics`,
      eventIcs(e, now)
    ]),
    ...WORLD_TODOS.map((t): [string, string, string] => ['tasks', `${t.uid}.ics`, todoIcs(t, now)])
  ]
}
