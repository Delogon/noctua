import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { SMTPServer } from 'smtp-server'
import PostalMime, { type Email } from 'postal-mime'
import { CERT_A, KEY_A } from '../../test/helpers/loopback-certs'
import { OWNER, worldMails, type WorldMail } from '../fixtures/world'

/**
 * Local IMAP + SMTP stub for the e2e suite.
 *
 * IMAP is Hoodiecrow (an in-memory, RFC-strict IMAP server by the imapflow
 * authors); SMTP is nodemailer's smtp-server. Both listen on 127.0.0.1 with
 * STARTTLS and a self-signed certificate, which Noctua accepts on loopback the
 * way it accepts Proton Bridge (trust on first use, see loopback-tls.ts).
 * Every message that goes out through SMTP is parsed and kept in `sent`.
 */

const nodeRequire = createRequire(__filename)
// Hoodiecrow ships no types; the surface used here is tiny.
interface HoodiecrowServer {
  listen(port: number, host: string, cb: () => void): void
  close(cb?: () => void): void
  address(): AddressInfo
  appendMessage(mailbox: string, flags: string[], internaldate: Date | false, raw: string): void
  getMailbox(path: string): { messages: Array<{ raw: string; flags: string[] }> } | undefined
}
const hoodiecrow = nodeRequire('hoodiecrow-imap') as (
  opts: Record<string, unknown>
) => HoodiecrowServer

export const MAIL_USER = 'nora@noctua.test'
export const MAIL_PASS = 'stub-password-1'

export interface SentMail {
  envelope: { from: string; to: string[] }
  raw: string
  parsed: Email
}

export interface StubMessage {
  from: string
  to?: string
  subject: string
  text: string
  html?: string
  /** A text/calendar REQUEST alternative (an invitation) */
  calendar?: string
  date?: Date
  messageId?: string
  inReplyTo?: string
  flags?: string[]
  extraHeaders?: string[]
  attachment?: { name: string; type: string; content: string }
}

export function buildRaw(m: StubMessage): string {
  const date = (m.date ?? new Date()).toUTCString().replace('GMT', '+0000')
  const head = [
    `From: ${m.from}`,
    `To: ${m.to ?? `Nora Brandt <${MAIL_USER}>`}`,
    `Subject: ${m.subject}`,
    `Date: ${date}`,
    `Message-ID: <${m.messageId ?? `${Math.random().toString(36).slice(2)}@stub.test`}>`,
    ...(m.inReplyTo ? [`In-Reply-To: <${m.inReplyTo}>`, `References: <${m.inReplyTo}>`] : []),
    ...(m.extraHeaders ?? []),
    'MIME-Version: 1.0'
  ]
  const part = (type: string, body: string): string =>
    [`Content-Type: ${type}`, '', body].join('\r\n')
  const alternatives = [
    part('text/plain; charset=utf-8', m.text),
    ...(m.html ? [part('text/html; charset=utf-8', m.html)] : []),
    ...(m.calendar ? [part('text/calendar; charset=utf-8; method=REQUEST', m.calendar)] : [])
  ]
  const multipart = (subtype: string, boundary: string, parts: string[]): string =>
    [
      `Content-Type: multipart/${subtype}; boundary="${boundary}"`,
      '',
      ...parts.flatMap((p) => [`--${boundary}`, p]),
      `--${boundary}--`,
      ''
    ].join('\r\n')
  let body =
    alternatives.length > 1 ? multipart('alternative', '=_alt', alternatives) : alternatives[0]
  if (m.attachment) {
    const file = [
      `Content-Type: ${m.attachment.type}; name="${m.attachment.name}"`,
      `Content-Disposition: attachment; filename="${m.attachment.name}"`,
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(m.attachment.content).toString('base64')
    ].join('\r\n')
    body = multipart('mixed', '=_mix', [body, file])
  }
  return [...head, body].join('\r\n')
}

/** A small, fixed mailbox that the sync tests can rely on. */
export function defaultMailbox(now = Date.now()): Record<string, unknown> {
  const msg = (m: StubMessage, flags: string[] = []): Record<string, unknown> => ({
    raw: buildRaw(m),
    flags,
    internaldate: m.date ?? new Date()
  })
  const ago = (min: number): Date => new Date(now - min * 60_000)
  return {
    INBOX: {
      messages: [
        msg(
          {
            from: 'Jonas Weber <jonas@stub.test>',
            subject: 'Stub: contract review',
            text: 'Hi Nora, could you review the contract by Friday? Jonas',
            date: ago(90),
            messageId: 'contract-1@stub.test'
          },
          []
        ),
        msg(
          {
            from: 'Lena Fischer <lena@stub.test>',
            subject: 'Stub: photos from the offsite',
            text: 'Here are the photos from the offsite.',
            date: ago(60),
            messageId: 'photos-1@stub.test',
            attachment: { name: 'offsite.txt', type: 'text/plain', content: 'pretend photo' }
          },
          ['\\Seen']
        )
      ]
    },
    '': {
      separator: '/',
      folders: {
        Sent: { 'special-use': '\\Sent', messages: [] },
        Drafts: { 'special-use': '\\Drafts', messages: [] },
        Trash: { 'special-use': '\\Trash', messages: [] },
        Junk: { 'special-use': '\\Junk', messages: [] },
        Archive: { 'special-use': '\\Archive', messages: [] }
      }
    }
  }
}

function worldRaw(m: WorldMail, date: Date): string {
  return buildRaw({
    ...m,
    from: `"${m.from[0]}" <${m.from[1]}>`,
    to: m.to ?? `${OWNER.name} <${OWNER.email}>`,
    date
  })
}

/** The world's mailbox (e2e/fixtures/world.ts) in Hoodiecrow's storage format. */
export function worldMailbox(now = Date.now()): Record<string, unknown> {
  const mails = worldMails(now)
  const messages = (folder: WorldMail['folder']): Array<Record<string, unknown>> =>
    mails
      .filter((m) => m.folder === folder && !m.arrivesLater)
      .map((m) => {
        const date = new Date(now - m.ageMin * 60_000)
        return { raw: worldRaw(m, date), flags: m.flags ?? [], internaldate: date }
      })
  return {
    INBOX: { messages: messages('INBOX') },
    '': {
      separator: '/',
      folders: {
        Sent: { 'special-use': '\\Sent', messages: messages('Sent') },
        Drafts: { 'special-use': '\\Drafts', messages: [] },
        Trash: { 'special-use': '\\Trash', messages: [] },
        Junk: { 'special-use': '\\Junk', messages: messages('Junk') },
        Archive: { 'special-use': '\\Archive', messages: messages('Archive') }
      }
    }
  }
}

export class MailStub {
  imap!: HoodiecrowServer
  smtp!: SMTPServer
  imapPort = 0
  smtpPort = 0
  sent: SentMail[] = []

  /** Logins the stub accepts, for IMAP and SMTP */
  users: Record<string, string> = { [MAIL_USER]: MAIL_PASS }

  async start(
    storage = defaultMailbox(),
    users: Record<string, string> = { [MAIL_USER]: MAIL_PASS }
  ): Promise<this> {
    this.users = users
    this.imap = hoodiecrow({
      plugins: [
        'STARTTLS',
        'LOGINDISABLED',
        'AUTH-PLAIN',
        'SPECIAL-USE',
        'ID',
        'IDLE',
        'NAMESPACE',
        'UIDPLUS',
        'MOVE',
        'ENABLE',
        'CONDSTORE',
        'LITERALPLUS'
      ],
      credentials: { key: KEY_A, cert: CERT_A },
      users: Object.fromEntries(
        Object.entries(users).map(([user, password]) => [user, { password }])
      ),
      storage
    })
    await new Promise<void>((r) => this.imap.listen(0, '127.0.0.1', r))
    this.imapPort = this.imap.address().port

    this.smtp = new SMTPServer({
      key: KEY_A,
      cert: CERT_A,
      logger: false,
      authMethods: ['PLAIN', 'LOGIN'],
      onAuth: (auth, _session, done) => {
        const user = auth.username ?? ''
        if (Object.hasOwn(this.users, user) && this.users[user] === auth.password) {
          done(null, { user: auth.username })
        } else done(new Error('Invalid username or password'))
      },
      onData: (stream, session, done) => {
        const chunks: Buffer[] = []
        stream.on('data', (c: Buffer) => chunks.push(c))
        stream.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8')
          void PostalMime.parse(raw).then((parsed) => {
            this.sent.push({
              envelope: {
                from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
                to: session.envelope.rcptTo.map((r) => r.address)
              },
              raw,
              parsed
            })
            done()
          }, done)
        })
      }
    })
    await new Promise<void>((r) => this.smtp.listen(0, '127.0.0.1', r))
    this.smtpPort = (this.smtp.server.address() as AddressInfo).port
    return this
  }

  /** Delivers a new message to a mailbox, as if it had just arrived. */
  deliver(m: StubMessage, mailbox = 'INBOX'): void {
    this.imap.appendMessage(mailbox, [], m.date ?? new Date(), buildRaw(m))
  }

  /** Delivers a world mail that arrives after setup (see WorldMail.arrivesLater). */
  deliverWorld(m: WorldMail): void {
    this.imap.appendMessage(m.folder, m.flags ?? [], new Date(), worldRaw(m, new Date()))
  }

  /** Subjects and flags of the messages in a mailbox on the server right now. */
  mailbox(path: string): Array<{ subject: string; flags: string[] }> {
    return (this.imap.getMailbox(path)?.messages ?? []).map((m) => ({
      subject: /^Subject: (.*)$/m.exec(m.raw)?.[1]?.trim() ?? '',
      flags: m.flags
    }))
  }

  async waitForSent(
    predicate: (m: SentMail) => boolean = () => true,
    timeoutMs = 20_000
  ): Promise<SentMail> {
    const until = Date.now() + timeoutMs
    while (Date.now() < until) {
      const hit = this.sent.find(predicate)
      if (hit) return hit
      await new Promise((r) => setTimeout(r, 200))
    }
    throw new Error(
      `No matching message reached the SMTP stub within ${timeoutMs} ms ` +
        `(${this.sent.length} received: ${this.sent.map((s) => s.parsed.subject).join(', ')})`
    )
  }

  /** Takes the IMAP server down (SMTP stays), as if the mail server became unreachable. */
  async stopImap(): Promise<void> {
    if (this.imapStopped) return
    this.imapStopped = true
    await new Promise<void>((r) => this.imap.close(() => r()))
  }

  private imapStopped = false

  async stop(): Promise<void> {
    await this.stopImap()
    await new Promise<void>((r) => this.smtp.close(() => r()))
  }
}
