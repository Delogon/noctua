import { createServer, type Server } from 'node:http'
import { AuthError } from '@azure/msal-node'
import type { AuthorizeResponse } from '@azure/msal-node'

/**
 * Abortable loopback server for Microsoft OAuth (Design 3b).
 *
 * msal-node ships its own LoopbackClient, but offers no way to abort a
 * running login — the CANCEL button in the accounts sheet needs exactly
 * that. This implementation mirrors msal's behavior
 * (loopback on 127.0.0.1, redirect URI http://localhost:{port}, success/
 * error template) and adds cancel(): closes the server, rejects the pending
 * listenForAuthCode promise.
 *
 * MSAL 6 removed `ILoopbackClient` and the `loopbackClient` request option,
 * and MSAL 7's built-in `acquireTokenInteractive` always runs its own
 * (unabortable) loopback server with `form_post`. Noctua therefore drives the
 * two legs of the authorization-code flow itself (`getAuthCodeUrl` +
 * `acquireTokenByCode`, see msal.ts) and keeps this client as the redirect
 * receiver: the authorization response arrives in the query string
 * (`responseMode=query`, as with the msal 5 built-in flow this replaces).
 */
/** Both flows give up after 5 minutes without an OAuth callback. */
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000
const LISTEN_TIMEOUT_MS = 5000

const OAUTH_HTML_HEAD = '<html><body style="font-family:sans-serif;padding:2rem">'
export const OAUTH_SUCCESS_HTML = `${OAUTH_HTML_HEAD}<h3>Angemeldet.</h3>Du kannst dieses Fenster schließen und zu Noctua zurückkehren.</body></html>`
export const OAUTH_ERROR_HTML = `${OAUTH_HTML_HEAD}<h3>Anmeldung fehlgeschlagen.</h3>Bitte in Noctua erneut versuchen.</body></html>`

export interface LoopbackClientOptions {
  host?: 'localhost' | '127.0.0.1'
  callbackPath?: string
  timeoutMessage?: string
}

export class CancelableLoopbackClient {
  private readonly host: 'localhost' | '127.0.0.1'
  private readonly callbackPath: string
  private readonly timeoutMessage: string
  private server: Server | null = null
  private rejectListener: ((error: Error) => void) | null = null
  private canceled = false
  private timeout: NodeJS.Timeout | null = null
  private closeTimer: NodeJS.Timeout | null = null
  private readyWaiters: Array<{ resolve: (uri: string) => void; reject: (error: Error) => void }> =
    []

  constructor(options: LoopbackClientOptions = {}) {
    this.host = options.host ?? 'localhost'
    this.callbackPath = options.callbackPath ?? '/'
    this.timeoutMessage =
      options.timeoutMessage ?? 'Die Microsoft-Anmeldung ist abgelaufen – bitte versuche es erneut'
  }

  private flushReadyWaiters(uri: string): void {
    const waiters = this.readyWaiters
    this.readyWaiters = []
    for (const waiter of waiters) waiter.resolve(uri)
  }

  private rejectReadyWaiters(error: Error): void {
    const waiters = this.readyWaiters
    this.readyWaiters = []
    for (const waiter of waiters) waiter.reject(error)
  }

  listenForAuthCode(successTemplate?: string, errorTemplate?: string): Promise<AuthorizeResponse> {
    if (this.server) {
      return Promise.reject(new Error('Loopback-Server läuft bereits'))
    }
    return new Promise<AuthorizeResponse>((resolve, reject) => {
      let settled = false
      const successBody = successTemplate ?? 'Angemeldet. Dieses Fenster kann geschlossen werden.'
      this.rejectListener = reject
      this.timeout = setTimeout(() => {
        if (settled) return
        settled = true
        this.rejectListener = null
        this.closeServer()
        const error = new Error(this.timeoutMessage)
        this.rejectReadyWaiters(error)
        reject(error)
      }, LOGIN_TIMEOUT_MS)
      this.timeout.unref?.()

      this.server = createServer((req, res) => {
        const rawUrl = req.url ?? '/'
        const parsed = new URL(rawUrl, this.getOrigin())
        if (rawUrl === '/') {
          // After receiving the code this client redirects to "/" so the auth
          // code does not end up in the browser history — this is where the
          // success page comes.
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(successBody)
          return
        }
        if (parsed.pathname !== this.callbackPath) {
          res.writeHead(404).end()
          return
        }
        if (settled) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(successBody)
          return
        }
        const response: AuthorizeResponse = {}
        for (const [key, value] of parsed.searchParams) {
          ;(response as Record<string, string>)[key] = value
        }
        if (response.code) {
          const location = this.callbackPath === '/' ? this.getOrigin() : `${this.getOrigin()}/`
          res.writeHead(302, { location })
          res.end()
        } else {
          res
            .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
            .end(errorTemplate ?? `Anmeldung fehlgeschlagen: ${response.error ?? 'unbekannt'}`)
        }
        settled = true
        this.rejectListener = null
        resolve(response)
        // The redirect to "/" (success page) still needs the server briefly —
        // then close it so no port stays open. State and PKCE are validated by
        // the caller after listenForAuthCode resolves.
        this.closeTimer = setTimeout(() => this.closeServer(), 5000)
        this.closeTimer.unref?.()
      })

      this.server.once('listening', () => {
        try {
          this.flushReadyWaiters(this.getRedirectUri())
        } catch (error) {
          this.rejectReadyWaiters(error instanceof Error ? error : new Error(String(error)))
        }
      })
      this.server.once('error', (error: Error) => {
        this.rejectReadyWaiters(error)
        if (settled) return
        settled = true
        this.rejectListener = null
        this.closeServer()
        reject(error)
      })
      this.server.listen(0, '127.0.0.1')
    })
  }

  private getOrigin(): string {
    if (this.canceled) {
      // No NodeAuthError "noLoopbackServerExists": the redirect URI polling
      // would keep waiting on it — a generic error aborts immediately.
      throw new Error('Anmeldung abgebrochen')
    }
    if (!this.server || !this.server.listening) {
      // Exactly msal's error type + code, so waitForRedirectUri keeps waiting
      // until the server listens (race between listen() and getRedirectUri()).
      throw new AuthError('no_loopback_server_exists', 'Loopback-Server lauscht noch nicht')
    }
    const address = this.server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Loopback-Adresse unbekannt')
    }
    return `http://${this.host}:${address.port}`
  }

  getRedirectUri(): string {
    const origin = this.getOrigin()
    return this.callbackPath === '/' ? origin : `${origin}${this.callbackPath}`
  }

  /**
   * Event-driven wait for the loopback server to start listening, bounded by
   * the 5 s timeout while allowing immediate abort on cancel().
   */
  async waitForRedirectUri(): Promise<string> {
    try {
      return this.getRedirectUri()
    } catch (error) {
      const notListeningYet =
        error instanceof AuthError && error.errorCode === 'no_loopback_server_exists'
      if (!notListeningYet) throw error
    }

    return new Promise<string>((resolve, reject) => {
      const entry = {
        resolve: (uri: string): void => {
          clearTimeout(timer)
          resolve(uri)
        },
        reject: (err: Error): void => {
          clearTimeout(timer)
          reject(err)
        }
      }
      const timer = setTimeout(() => {
        this.readyWaiters = this.readyWaiters.filter((w) => w !== entry)
        reject(new AuthError('no_loopback_server_exists', 'Loopback-Server lauscht noch nicht'))
      }, LISTEN_TIMEOUT_MS)
      timer.unref?.()
      this.readyWaiters.push(entry)
    })
  }

  closeServer(): void {
    if (this.timeout) clearTimeout(this.timeout)
    this.timeout = null
    if (this.closeTimer) clearTimeout(this.closeTimer)
    this.closeTimer = null
    this.server?.close()
    this.server?.closeAllConnections()
    this.server = null
  }

  /** Aborts the waiting login — the caller gets `message` as the error. */
  cancel(message: string): void {
    this.canceled = true
    const reject = this.rejectListener
    this.rejectListener = null
    this.rejectReadyWaiters(new Error('Anmeldung abgebrochen'))
    this.closeServer()
    reject?.(new Error(message))
  }
}
