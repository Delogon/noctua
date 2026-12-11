import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { SMTPServer } from 'smtp-server'
import PostalMime, { type Email } from 'postal-mime'
import { CERT_A, KEY_A } from '../../test/helpers/loopback-certs'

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
/** The demo seed's account (src/main/dev/demo-seed.ts), for sends from the demo profile. */
const DEMO_LOGIN = { user: 'nora.brandt@acme-corp.example', pass: 'demo-password' }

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
  if (!m.attachment) {
    return [...head, 'Content-Type: text/plain; charset=utf-8', '', m.text, ''].join('\r\n')
  }
  const b = '=_stub_boundary'
  return [
    ...head,
    `Content-Type: multipart/mixed; boundary="${b}"`,
    '',
    `--${b}`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    m.text,
    `--${b}`,
    `Content-Type: ${m.attachment.type}; name="${m.attachment.name}"`,
    `Content-Disposition: attachment; filename="${m.attachment.name}"`,
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(m.attachment.content).toString('base64'),
    `--${b}--`,
    ''
  ].join('\r\n')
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

export class MailStub {
  imap!: HoodiecrowServer
  smtp!: SMTPServer
  imapPort = 0
  smtpPort = 0
  sent: SentMail[] = []

  async start(storage = defaultMailbox()): Promise<this> {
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
      users: { [MAIL_USER]: { password: MAIL_PASS } },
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
        const ok =
          (auth.username === MAIL_USER && auth.password === MAIL_PASS) ||
          (auth.username === DEMO_LOGIN.user && auth.password === DEMO_LOGIN.pass)
        if (ok) {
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

  async stop(): Promise<void> {
    await new Promise<void>((r) => this.imap.close(() => r()))
    await new Promise<void>((r) => this.smtp.close(() => r()))
  }
}
