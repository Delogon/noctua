export const DEMO_EMAIL = 'nora.brandt@acme-corp.example'
export const HOUR = 3_600_000
export const DAY = 24 * HOUR
export const TZ = 'Europe/Berlin'

export const pad = (n: number): string => String(n).padStart(2, '0')

/** Local wall-clock time (process TZ; the launcher sets TZ=Europe/Berlin). */
export function wallOf(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`
}

export const dayOf = (ms: number): string => wallOf(ms).slice(0, 10)

/** Monday 00:00 of the current week. */
export function weekStart(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  const dow = (d.getDay() + 6) % 7
  return d.getTime() - dow * DAY
}

export interface DemoMail {
  folder: 'inbox' | 'sent' | 'spam'
  /** Age in minutes (date = now - ageMin) */
  ageMin: number
  from: [string, string]
  to?: string
  subject: string
  messageId: string
  inReplyTo?: string
  text?: string
  html?: string
  extraHeaders?: string[]
  /** complete MIME parts (e.g. text/calendar) instead of text/html */
  calendar?: string
  attachment?: { name: string; type: string; size: number }
  seen?: boolean
  flagged?: boolean
  ai?: {
    category: string
    priority: number
    summary: string
    needsReply?: boolean
    actions?: Array<{ title: string; due: string | null }>
  }
}

const rfcDate = (ms: number): string => new Date(ms).toUTCString().replace('GMT', '+0000')

/** Builds an RFC 822 message; parseMail resolves the structure just as on a real fetch. */
export function buildDemoMime(m: DemoMail, to: string, now: number): string {
  const head = [
    `From: "${m.from[0]}" <${m.from[1]}>`,
    `To: ${to}`,
    `Subject: ${m.subject}`,
    `Date: ${rfcDate(now - m.ageMin * 60_000)}`,
    `Message-ID: <${m.messageId}>`,
    ...(m.inReplyTo ? [`In-Reply-To: <${m.inReplyTo}>`, `References: <${m.inReplyTo}>`] : []),
    ...(m.extraHeaders ?? []),
    'MIME-Version: 1.0'
  ]
  const text = m.text ?? 'This message needs an HTML-capable mail client.'
  const alt = (parts: string[]): string[] => {
    const b = '=_alt_' + m.messageId.length
    return [
      `Content-Type: multipart/alternative; boundary="${b}"`,
      '',
      ...parts.flatMap((p) => [`--${b}`, p, '']),
      `--${b}--`
    ]
  }
  const plain = ['Content-Type: text/plain; charset=utf-8', '', text].join('\r\n')
  const htmlPart = m.html
    ? ['Content-Type: text/html; charset=utf-8', '', m.html].join('\r\n')
    : null
  const calPart = m.calendar
    ? [
        'Content-Type: text/calendar; charset=utf-8; method=REQUEST',
        'Content-Transfer-Encoding: 7bit',
        '',
        m.calendar
      ].join('\r\n')
    : null
  const alternatives = [plain, ...(htmlPart ? [htmlPart] : []), ...(calPart ? [calPart] : [])]
  let body: string[]
  if (m.attachment) {
    const outer = '=_mix_' + m.messageId.length
    const data = Buffer.alloc(Math.min(m.attachment.size, 2048), 'x').toString('base64')
    body = [
      `Content-Type: multipart/mixed; boundary="${outer}"`,
      '',
      `--${outer}`,
      ...alt(alternatives),
      '',
      `--${outer}`,
      `Content-Type: ${m.attachment.type}; name="${m.attachment.name}"`,
      `Content-Disposition: attachment; filename="${m.attachment.name}"`,
      'Content-Transfer-Encoding: base64',
      '',
      data,
      `--${outer}--`
    ]
  } else if (alternatives.length > 1) {
    body = alt(alternatives)
  } else {
    body = ['Content-Type: text/plain; charset=utf-8', '', text]
  }
  return [...head, ...body].join('\r\n')
}

const NEWSLETTER_HTML = `<!DOCTYPE html>
<html><head><style>body{background:#ff00ff}</style></head>
<body style="margin:0;padding:0;background-color:#f3efe6;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f3efe6;">
 <tr><td align="center" style="padding:24px 12px;">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;border:1px solid #d9d2c3;">
   <tr><td style="padding:22px 28px 8px;font-family:Georgia,'Times New Roman',serif;font-size:13px;letter-spacing:2px;text-transform:uppercase;color:#8a3b12;">The Weekly Dispatch &middot; Issue 214</td></tr>
   <tr><td style="padding:0 28px 14px;font-family:Georgia,serif;font-size:30px;line-height:1.15;color:#1b1b1b;"><strong>Why small teams ship faster than big ones</strong></td></tr>
   <tr><td style="padding:0 28px;"><img src="https://images.weeklydispatch.example/issue-214/hero.jpg" width="544" height="260" alt="A desk with a typewriter" style="display:block;width:100%;height:auto;border:0;background:#e5dfd1;"></td></tr>
   <tr><td style="padding:18px 28px 6px;font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#333333;">
     Good morning,<br><br>
     This week we look at <span style="color:#b8431e;font-weight:bold;">three habits</span> that keep product teams fast: short feedback loops, written decisions and boring infrastructure. We also visited a print shop that still sets type by hand.
   </td></tr>
   <tr><td style="padding:10px 28px;font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#333333;">
     <a href="https://weeklydispatch.example/issue-214/feedback-loops" style="color:#0b57d0;">Read: Feedback loops, measured in hours</a><br>
     <a href="https://weeklydispatch.example/issue-214/decisions" style="color:#0b57d0;text-decoration:underline;">Read: The one-page decision record</a>
   </td></tr>
   <tr><td align="left" style="padding:12px 28px 22px;">
     <a href="https://weeklydispatch.example/subscribe/pro" style="display:inline-block;background:#1b1b1b;color:#ffffff;font-family:Helvetica,Arial,sans-serif;font-size:14px;padding:11px 20px;text-decoration:none;border-radius:4px;">Upgrade to Dispatch Pro</a>
   </td></tr>
   <tr><td style="padding:0 28px 14px;font-family:Helvetica,Arial,sans-serif;font-size:13px;line-height:1.5;color:#555555;background:#faf7f0;">
     <p style="margin:12px 0;">Your reading list sync is waiting: <a href="https://tracking.weeklydispatch.example/r/8f2c" style="color:#0b57d0;">https://weeklydispatch.example/account</a></p>
   </td></tr>
   <tr><td style="padding:14px 28px 22px;font-family:Helvetica,Arial,sans-serif;font-size:11px;line-height:1.5;color:#8a8a8a;border-top:1px solid #e6e0d2;">
     You receive this newsletter because you subscribed at weeklydispatch.example.<br>
     <a href="https://weeklydispatch.example/unsubscribe" style="color:#8a8a8a;">Unsubscribe</a> &middot; <a href="https://weeklydispatch.example/prefs" style="color:#8a8a8a;">Preferences</a>
   </td></tr>
  </table>
 </td></tr>
</table>
<img src="https://tracking.weeklydispatch.example/open.gif?u=8f2c" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;">
</body></html>`

const PHISH_HTML = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;line-height:1.5;">
<p>Dear customer,</p>
<p>we noticed an unusual sign-in to your account. Please confirm your details within 24 hours:</p>
<p><a href="https://login-secure.verify-account.example.net/session?id=4412">https://www.harbour-savings.example/account/confirm</a></p>
<p>If you did not request this, you can safely ignore this message. For questions see our
<a href="https://www.harbour-savings.example/help">help centre</a>.</p>
<p>Regards,<br>Customer Service</p></div>`

const SHIPPING_HTML = `<div style="font-family:'Helvetica Neue',Arial,sans-serif;max-width:560px;margin:0 auto;color:#222;">
<h2 style="font-weight:600;margin:0 0 8px;">Your order is on its way</h2>
<p style="margin:0 0 14px;color:#555;">Order #A-20931 &middot; Arrives Thursday</p>
<img src="https://cdn.parcelhub.example/orders/20931/item.jpg" width="160" height="160" alt="Notebook, A5 dotted" style="float:left;margin:0 14px 8px 0;border-radius:6px;">
<p style="margin:0 0 6px;"><strong>Notebook, A5 dotted</strong> &times; 3</p>
<p style="margin:0 0 6px;">Carrier: ParcelHub Express</p>
<p style="clear:both;margin:14px 0;"><a href="https://parcelhub.example/track/PH88123" style="color:#0b57d0;">Track your parcel</a></p>
</div>`

function inviteIcs(now: number): string {
  const ws = weekStart(now)
  const start = ws + 3 * DAY + 15 * HOUR // Thu 15:00
  const end = start + HOUR
  const f = (ms: number): string => wallOf(ms).replace(/[-:]/g, '')
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Acme Partners//Calendar//EN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    'UID:kickoff-2026-demo@acme-partners.example',
    `DTSTAMP:${new Date(now - 3 * HOUR).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`,
    `DTSTART;TZID=${TZ}:${f(start)}`,
    `DTEND;TZID=${TZ}:${f(end)}`,
    'SEQUENCE:0',
    'SUMMARY:Project kickoff: Harbour redesign',
    'LOCATION:Acme Partners HQ\\, Room 4.12 (or Zoom)',
    'DESCRIPTION:Agenda: goals and scope\\, timeline\\, roles. Please bring your\\n questions about the budget draft.',
    'ORGANIZER;CN=Marta Lindqvist:mailto:marta.lindqvist@acme-partners.example',
    `ATTENDEE;CN=Nora Brandt;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${DEMO_EMAIL}`,
    'ATTENDEE;CN=Jonas Weber;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED:mailto:jonas.weber@acme-corp.example',
    'ATTENDEE;CN=Priya Nair;ROLE=OPT-PARTICIPANT;PARTSTAT=TENTATIVE:mailto:priya.nair@acme-partners.example',
    'END:VEVENT',
    'END:VCALENDAR',
    ''
  ].join('\r\n')
}

export function demoMails(now: number): DemoMail[] {
  return [
    {
      folder: 'inbox',
      ageMin: 25,
      from: ['The Weekly Dispatch', 'news@weeklydispatch.example'],
      subject: 'Why small teams ship faster than big ones',
      messageId: 'dispatch-214@weeklydispatch.example',
      text: 'The Weekly Dispatch, Issue 214. Why small teams ship faster than big ones. Read online: https://weeklydispatch.example/issue-214',
      html: NEWSLETTER_HTML,
      extraHeaders: [
        'List-Unsubscribe: <https://weeklydispatch.example/unsubscribe>',
        'List-Unsubscribe-Post: List-Unsubscribe=One-Click'
      ],
      ai: {
        category: 'newsletter',
        priority: 1,
        summary: 'Weekly essay on why small teams ship faster: feedback loops, written decisions.'
      }
    },
    {
      folder: 'inbox',
      ageMin: 70,
      from: ['Marta Lindqvist', 'marta.lindqvist@acme-partners.example'],
      subject: 'Invitation: Project kickoff: Harbour redesign',
      messageId: 'kickoff-invite@acme-partners.example',
      text: 'Marta Lindqvist invited you to Project kickoff: Harbour redesign on Thursday at 15:00.',
      calendar: inviteIcs(now),
      ai: {
        category: 'work',
        priority: 4,
        summary: 'Marta invites you to the Harbour redesign kickoff on Thursday 15:00.'
      }
    },
    {
      folder: 'inbox',
      ageMin: 140,
      from: ['Jonas Weber', 'jonas.weber@acme-corp.example'],
      subject: 'Q4 budget draft: please review by Friday',
      messageId: 'budget-q4-1@acme-corp.example',
      text: 'Hi Nora,\n\nattached is the first draft of the Q4 budget. Could you check the marketing lines and the contractor estimates before Friday noon? I need your sign-off to send it to finance.\n\nThe open points are on page 3.\n\nThanks,\nJonas',
      attachment: { name: 'Q4-budget-draft.pdf', type: 'application/pdf', size: 482_113 },
      flagged: true,
      ai: {
        category: 'work',
        priority: 5,
        summary: 'Jonas needs your review of the Q4 budget draft by Friday noon.',
        needsReply: true,
        actions: [
          { title: 'Review Q4 budget draft (marketing + contractors)', due: dayOf(now + 3 * DAY) }
        ]
      }
    },
    {
      folder: 'inbox',
      ageMin: 260,
      from: ['Harbour Savings Service', 'service@harbour-savings-alerts.example'],
      subject: 'Action required: confirm your account details',
      messageId: 'alert-4412@harbour-savings-alerts.example',
      text: 'Please confirm your account details: https://www.harbour-savings.example/account/confirm',
      html: PHISH_HTML,
      ai: {
        category: 'notifications',
        priority: 2,
        summary: 'Account confirmation request; the link text does not match its target.'
      }
    },
    {
      folder: 'inbox',
      ageMin: 330,
      from: ['Lena Fischer', 'lena.fischer@acme-corp.example'],
      subject: 'Offsite logistics',
      messageId: 'offsite-1@acme-corp.example',
      text: 'Hi all,\n\nI booked the venue for the offsite (Thu to Sat). Can everyone tell me about dietary requirements by Wednesday?\n\nLena',
      seen: true,
      ai: {
        category: 'work',
        priority: 3,
        summary: 'Lena asks for dietary requirements for the offsite by Wednesday.'
      }
    },
    {
      folder: 'inbox',
      ageMin: 300,
      from: ['Jonas Weber', 'jonas.weber@acme-corp.example'],
      subject: 'Re: Offsite logistics',
      messageId: 'offsite-2@acme-corp.example',
      inReplyTo: 'offsite-1@acme-corp.example',
      text: 'Vegetarian for me, thanks! Also: can we start an hour later on Thursday? The train gets in at 10.',
      seen: true,
      ai: {
        category: 'work',
        priority: 2,
        summary: 'Jonas is vegetarian and asks for a later start on Thursday.'
      }
    },
    {
      folder: 'sent',
      ageMin: 280,
      from: ['Nora Brandt', DEMO_EMAIL],
      to: 'Lena Fischer <lena.fischer@acme-corp.example>',
      subject: 'Re: Offsite logistics',
      messageId: 'offsite-3@acme-corp.example',
      inReplyTo: 'offsite-2@acme-corp.example',
      text: 'Hi Lena,\n\nno dietary requirements on my side. A later start on Thursday works for me too.\n\nNora',
      seen: true
    },
    {
      folder: 'inbox',
      ageMin: 600,
      from: ['ParcelHub', 'orders@parcelhub.example'],
      subject: 'Your order #A-20931 has shipped',
      messageId: 'ship-20931@parcelhub.example',
      text: 'Your order #A-20931 has shipped. Track: https://parcelhub.example/track/PH88123',
      html: SHIPPING_HTML,
      ai: {
        category: 'transactional',
        priority: 2,
        summary: 'Order #A-20931 shipped, arriving Thursday.'
      }
    },
    {
      folder: 'inbox',
      ageMin: 900,
      from: ['Sven Aaltonen', 'sven@aaltonen.example'],
      subject: 'Weekend plans?',
      messageId: 'weekend-1@aaltonen.example',
      text: 'Hey Nora,\n\nare you around on Saturday? We could finally try the new climbing hall. Bring your harness, I can lend shoes.\n\nSven',
      ai: {
        category: 'personal',
        priority: 3,
        summary: 'Sven asks if you want to go climbing on Saturday.',
        needsReply: true
      }
    },
    {
      folder: 'inbox',
      ageMin: 1700,
      from: ['CodeForge', 'notifications@codeforge.example'],
      subject: '[harbour/web] CI failed on main (build #4821)',
      messageId: 'cf-4821@codeforge.example',
      text: 'The build for commit 3f9a1c2 on main failed. See the logs: https://codeforge.example/harbour/web/actions/runs/4821',
      seen: true,
      ai: { category: 'notifications', priority: 2, summary: 'CI build #4821 failed on main.' }
    }
  ]
}

const DEMO_BUSY: Record<string, Array<[number, number, number[]?]>> = {
  'jonas.weber@acme-corp.example': [
    [9, 10.5],
    [13, 14, [1, 3, 5]]
  ],
  'lena.fischer@acme-corp.example': [
    [10, 12, [1, 3]],
    [14.5, 16, [3]],
    [15, 17, [2, 4]]
  ],
  'priya.nair@acme-partners.example': [
    [8.5, 9.5],
    [11, 12, [3]],
    [16, 18, [1, 2, 3, 4]]
  ]
}

function icsUtc(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z'
}

export function demoScheduleResponse(
  recipients: string[],
  rangeStart: number,
  rangeEnd: number
): string {
  const parts: string[] = []
  for (const email of recipients) {
    const periods: string[] = []
    const blocks = DEMO_BUSY[email]
    if (blocks) {
      const days = Math.ceil((rangeEnd - rangeStart) / 86_400_000)
      for (let d = 0; d < days; d++) {
        const day = new Date(rangeStart + d * 86_400_000)
        const wd = day.getDay()
        if (wd === 0 || wd === 6) continue
        for (const [from, to, only] of blocks) {
          if (only && !only.includes(wd)) continue
          const a = rangeStart + d * 86_400_000 + from * 3_600_000
          const b = rangeStart + d * 86_400_000 + to * 3_600_000
          periods.push(`FREEBUSY;FBTYPE=BUSY:${icsUtc(a)}/${icsUtc(b)}`)
        }
      }
      parts.push(`<C:response><C:recipient><D:href>mailto:${email}</D:href></C:recipient>
<C:request-status>2.0;Success</C:request-status>
<C:calendar-data>BEGIN:VCALENDAR
VERSION:2.0
METHOD:REPLY
BEGIN:VFREEBUSY
DTSTAMP:${icsUtc(Date.now())}
DTSTART:${icsUtc(rangeStart)}
DTEND:${icsUtc(rangeEnd)}
ATTENDEE:mailto:${email}
${periods.join('\n')}
END:VFREEBUSY
END:VCALENDAR
</C:calendar-data></C:response>`)
    } else {
      parts.push(`<C:response><C:recipient><D:href>mailto:${email}</D:href></C:recipient>
<C:request-status>3.7;Invalid Calendar User</C:request-status></C:response>`)
    }
  }
  return `<?xml version="1.0" encoding="utf-8"?>
<C:schedule-response xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
${parts.join('\n')}
</C:schedule-response>`
}
