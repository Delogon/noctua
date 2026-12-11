import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { FakeCalDavServer } from '../../test/helpers/fake-caldav'

/**
 * CalDAV stub over real HTTP on 127.0.0.1 (Noctua allows http:// on loopback
 * only). The calendar logic is the unit tests' FakeCalDavServer; this adds
 * the discovery the setup dialog runs first: /.well-known/caldav, the
 * principal and the calendar home.
 */

export const DAV_USER = 'nora'
export const DAV_PASS = 'stub-dav-password'
const PRINCIPAL = '/dav/principals/anna/'
const HOME = '/dav/calendars/anna/'

const NS =
  'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/"'

export interface DavRequest {
  method: string
  path: string
  auth: string | null
}

export interface CalDavStubOptions {
  calendars?: Array<[slug: string, name: string]>
  user?: string
  password?: string
  email?: string
}

export class CalDavStub {
  fake = new FakeCalDavServer({ components: ['VEVENT', 'VTODO'] })
  server!: Server
  port = 0
  requests: DavRequest[] = []
  email: string
  private readonly user: string
  private readonly password: string
  private readonly calendars: Array<[string, string]>

  constructor(opts: CalDavStubOptions = {}) {
    this.calendars = opts.calendars ?? [
      ['work', 'Stub work'],
      ['tasks', 'Stub tasks']
    ]
    this.user = opts.user ?? DAV_USER
    this.password = opts.password ?? DAV_PASS
    this.email = opts.email ?? 'nora@noctua.test'
  }

  get origin(): string {
    return `http://127.0.0.1:${this.port}`
  }

  get davUrl(): string {
    return `${this.origin}/dav/`
  }

  async start(): Promise<this> {
    for (const [slug, name] of this.calendars) this.fake.addCalendar(slug, name)
    this.server = createServer((req, res) => {
      void this.handle(req).then(
        ({ status, headers, body }) => {
          res.writeHead(status, headers)
          res.end(body)
        },
        (e: Error) => {
          res.writeHead(500)
          res.end(e.message)
        }
      )
    })
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r))
    this.port = (this.server.address() as AddressInfo).port
    return this
  }

  private async handle(
    req: IncomingMessage
  ): Promise<{ status: number; headers: Record<string, string>; body: string }> {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const body = Buffer.concat(chunks).toString('utf8')
    const url = new URL(req.url ?? '/', this.origin)
    const method = req.method ?? 'GET'
    this.requests.push({ method, path: url.pathname, auth: req.headers.authorization ?? null })

    const expected = 'Basic ' + Buffer.from(`${this.user}:${this.password}`).toString('base64')
    if (req.headers.authorization !== expected) {
      return { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="stub"' }, body: '' }
    }
    const xml = (
      inner: string
    ): { status: number; headers: Record<string, string>; body: string } => ({
      status: 207,
      headers: { 'content-type': 'application/xml; charset=utf-8' },
      body: `<?xml version="1.0"?><d:multistatus ${NS}>${inner}</d:multistatus>`
    })
    const prop = (href: string, inner: string): string =>
      `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${inner}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`

    if (url.pathname === '/.well-known/caldav' || url.pathname === '/.well-known/carddav') {
      return { status: 301, headers: { location: `${this.origin}/dav/` }, body: '' }
    }
    if (method === 'PROPFIND' && (url.pathname === '/dav/' || url.pathname === '/')) {
      return xml(
        prop(
          url.pathname,
          `<d:current-user-principal><d:href>${PRINCIPAL}</d:href></d:current-user-principal><d:resourcetype><d:collection/></d:resourcetype>`
        )
      )
    }
    if (method === 'PROPFIND' && url.pathname === PRINCIPAL) {
      return xml(
        prop(
          PRINCIPAL,
          `<d:displayname>Nora</d:displayname><d:current-user-principal><d:href>${PRINCIPAL}</d:href></d:current-user-principal>` +
            `<c:calendar-home-set><d:href>${HOME}</d:href></c:calendar-home-set>` +
            `<c:calendar-user-address-set><d:href>mailto:${this.email}</d:href></c:calendar-user-address-set>`
        )
      )
    }
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers[k] = v
    const res = await this.fake.fetch(url.toString(), { method, headers, body })
    const out: Record<string, string> = {}
    res.headers.forEach((v, k) => (out[k] = v))
    return { status: res.status, headers: out, body: await res.text() }
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise<void>((r) => this.server.close(() => r()))
  }
}
