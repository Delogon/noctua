import { createHash, randomBytes } from 'node:crypto'
import { shell } from 'electron'
import { UserError } from '@shared/errors'
import { getSetting } from '../db'
import { getOrgConfig } from '../org-config'
import type { OrgConfig } from '@shared/org-config'
import { deleteSecret, getSecret, setSecret } from './secrets'
import { isGoogleReauthCode, ReauthRequiredError } from './reauth'
import { CancelableLoopbackClient, OAUTH_ERROR_HTML, OAUTH_SUCCESS_HTML } from './loopback'

/**
 * Google OAuth for Gmail accounts (loopback flow with PKCE, as with the
 * Microsoft login: sign-in in the system browser, no password in the app).
 *
 * Client ID: the default is Thunderbird's publicly documented Google client
 * (common practice among OSS mail tools; per Google, the "secret" of an
 * installed-app client is explicitly not considered confidential). Can be
 * replaced with your own registration via the settings
 * `google.clientId`/`google.clientSecret`. Only the refresh token is stored —
 * encrypted in the vault.
 */
const THUNDERBIRD_GOOGLE_CLIENT_ID =
  '406964657835-aq8lmia8j95dhl1a2bvharmfk3t1hgqj.apps.googleusercontent.com'
const THUNDERBIRD_GOOGLE_CLIENT_SECRET = 'kSmqreRr0qwBWJgbf5Y-PjSU'

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'

// mail.google.com covers IMAP and SMTP (XOAUTH2); openid email provides the
// signed-in address in the id_token without needing another API call.
export const GOOGLE_MAIL_SCOPE = 'https://mail.google.com/ openid email'

const EXPIRY_MARGIN_MS = 60_000

/**
 * Client resolution: explicit main settings > org configuration > Thunderbird
 * default. An org client NEVER gets the Thunderbird secret: without its own
 * clientSecret it stays empty (public client, not sent along).
 */
export function resolveGoogleClient(
  settings: { clientId: string | null; clientSecret: string | null },
  org: OrgConfig | null
): { clientId: string; clientSecret: string } {
  const orgGoogle = org?.oauth?.google
  const settingId = settings.clientId?.trim()
  const settingSecret = settings.clientSecret?.trim()
  if (settingId) {
    return {
      clientId: settingId,
      clientSecret: settingSecret || ''
    }
  }
  if (orgGoogle) {
    return {
      clientId: orgGoogle.clientId,
      clientSecret: settingSecret || orgGoogle.clientSecret || ''
    }
  }
  return {
    clientId: THUNDERBIRD_GOOGLE_CLIENT_ID,
    clientSecret: settingSecret || THUNDERBIRD_GOOGLE_CLIENT_SECRET
  }
}

function googleClient(): { clientId: string; clientSecret: string } {
  return resolveGoogleClient(
    { clientId: getSetting('google.clientId'), clientSecret: getSetting('google.clientSecret') },
    getOrgConfig()
  )
}

function clientId(): string {
  return googleClient().clientId
}

function clientSecret(): string {
  return googleClient().clientSecret
}

function refreshSecretKey(email: string): string {
  return `google:refresh:${email.toLowerCase()}`
}

function base64url(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** PKCE pair: verifier (random) + S256 challenge. */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(32))
  const challenge = base64url(createHash('sha256').update(verifier).digest())
  return { verifier, challenge }
}

/** Authorization URL — kept pure so the parameters are testable. */
export function googleAuthUrl(options: {
  clientId: string
  redirectUri: string
  challenge: string
  state: string
}): string {
  const params = new URLSearchParams({
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    response_type: 'code',
    scope: GOOGLE_MAIL_SCOPE,
    // Refresh token only with offline+consent — otherwise none comes after the
    // first login, and the app could not renew tokens.
    access_type: 'offline',
    prompt: 'consent',
    code_challenge: options.challenge,
    code_challenge_method: 'S256',
    state: options.state
  })
  return `${AUTH_ENDPOINT}?${params.toString()}`
}

/**
 * Email address from the id_token (JWT payload). No signature check needed:
 * the token comes directly from Google's token endpoint over TLS.
 */
export function emailFromIdToken(idToken: string): string | null {
  const payload = idToken.split('.')[1]
  if (!payload) return null
  try {
    const json = JSON.parse(
      Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
    ) as { email?: unknown }
    return typeof json.email === 'string' && json.email.includes('@')
      ? json.email.toLowerCase()
      : null
  } catch {
    return null
  }
}

interface TokenResponse {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  id_token?: string
  error?: string
  error_description?: string
}

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const response = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(
      Object.entries(params).filter(([key, value]) => key !== 'client_secret' || value !== '')
    ).toString(),
    signal: AbortSignal.timeout(30_000)
  })
  const body = (await response.json().catch(() => null)) as TokenResponse | null
  // Google reports errors (e.g. invalid_grant) as HTTP 400 with a JSON body —
  // we pass it through; callers evaluate error/error_description.
  // Without a usable body (proxy error page, 5xx) there is a clear error.
  if (!response.ok && !body?.error) {
    throw new UserError(`Die Anmeldung bei Google ist fehlgeschlagen (HTTP ${response.status})`)
  }
  if (!body) throw new UserError('Google hat keine gültige Antwort geliefert')
  return body
}

/** In-memory cache for access tokens (live ~1 h) per address. */
const accessTokens = new Map<string, { token: string; expiresAt: number }>()
/** Concurrent callers share one refresh request instead of racing refresh tokens. */
const inflightRefresh = new Map<string, Promise<string>>()
const accountGeneration = new Map<string, number>()

/** The currently waiting loopback client — target of the CANCEL button (Design 3b). */
let activeLoopback: CancelableLoopbackClient | null = null

/** Aborts a waiting Google login; false if none is running. */
export function cancelGoogleLogin(): boolean {
  if (!activeLoopback) return false
  const target = activeLoopback
  activeLoopback = null
  target.cancel('Google-Anmeldung abgebrochen')
  return true
}

/**
 * Interactive login: opens the system browser, receives the redirect on a
 * loopback port and exchanges the code for tokens. Returns the address
 * actually signed in; the refresh token goes into the vault.
 */
export async function googleInteractiveLogin(): Promise<{ email: string }> {
  const { verifier, challenge } = pkcePair()
  const state = base64url(randomBytes(16))

  activeLoopback?.cancel('Google-Anmeldung abgebrochen')
  const loopback = new CancelableLoopbackClient({
    host: '127.0.0.1',
    callbackPath: '/callback',
    timeoutMessage: 'Die Google-Anmeldung hat zu lange gedauert – bitte versuche es erneut'
  })
  activeLoopback = loopback
  const listener = loopback.listenForAuthCode(OAUTH_SUCCESS_HTML, OAUTH_ERROR_HTML)
  listener.catch(() => undefined)

  try {
    const redirectUri = await loopback.waitForRedirectUri()
    const url = googleAuthUrl({
      clientId: clientId(),
      redirectUri,
      challenge,
      state
    })
    await shell.openExternal(url)
    const response = await listener
    if (response.state !== state) {
      throw new UserError('Google-Anmeldung: state stimmt nicht überein')
    }
    if (response.error) {
      throw new UserError(`Google-Anmeldung abgebrochen (${response.error})`)
    }
    if (!response.code) {
      throw new UserError('Google-Anmeldung lieferte keinen Code')
    }
    let tokens: TokenResponse
    try {
      tokens = await tokenRequest({
        client_id: clientId(),
        client_secret: clientSecret(),
        code: response.code,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri
      })
    } catch (error: unknown) {
      throw error instanceof Error ? error : new UserError('Token-Tausch fehlgeschlagen')
    }
    if (!tokens.access_token || !tokens.refresh_token || !tokens.id_token) {
      throw new UserError(
        `Google-Anmeldung fehlgeschlagen: ${tokens.error_description ?? tokens.error ?? 'keine Tokens erhalten'}`
      )
    }
    const email = emailFromIdToken(tokens.id_token)
    if (!email) {
      throw new UserError('Google-Anmeldung lieferte keine E-Mail-Adresse')
    }
    setSecret(refreshSecretKey(email), tokens.refresh_token)
    accessTokens.set(email, {
      token: tokens.access_token,
      expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000
    })
    return { email }
  } finally {
    if (activeLoopback === loopback) activeLoopback = null
    loopback.closeServer()
  }
}

/** Fresh access token (with refresh); throws if a re-login is needed. */
export async function googleAccessToken(email: string): Promise<string> {
  const key = email.toLowerCase()
  const cached = accessTokens.get(key)
  if (cached && cached.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return cached.token

  const existing = inflightRefresh.get(key)
  if (existing) return existing

  const refreshToken = getSecret(refreshSecretKey(key))
  if (!refreshToken)
    throw new ReauthRequiredError('Google-Konto nicht angemeldet — bitte erneut anmelden')

  const generation = accountGeneration.get(key) ?? 0
  const pending = (async (): Promise<string> => {
    try {
      const tokens = await tokenRequest({
        client_id: clientId(),
        client_secret: clientSecret(),
        refresh_token: refreshToken,
        grant_type: 'refresh_token'
      })
      if (!tokens.access_token) {
        if (isGoogleReauthCode(tokens.error)) {
          // Access revoked or token expired — clean up the rest, re-login needed
          deleteSecret(refreshSecretKey(key))
          accessTokens.delete(key)
          throw new ReauthRequiredError('Google-Zugriff widerrufen — bitte erneut anmelden')
        }
        throw new UserError(
          `Google-Token-Refresh fehlgeschlagen: ${tokens.error_description ?? tokens.error ?? 'unbekannt'}`
        )
      }
      if ((accountGeneration.get(key) ?? 0) === generation) {
        accessTokens.set(key, {
          token: tokens.access_token,
          expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000
        })
      }
      return tokens.access_token
    } finally {
      if ((accountGeneration.get(key) ?? 0) === generation) inflightRefresh.delete(key)
    }
  })()

  inflightRefresh.set(key, pending)
  return pending
}

/** Removes the stored refresh token and cached access token for a Google address. */
export function forgetGoogleAccount(email: string): void {
  const key = email.toLowerCase()
  accountGeneration.set(key, (accountGeneration.get(key) ?? 0) + 1)
  inflightRefresh.delete(key)
  deleteSecret(refreshSecretKey(key))
  accessTokens.delete(key)
}
