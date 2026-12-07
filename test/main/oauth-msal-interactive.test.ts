import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { shell } from 'electron'
import type { AuthorizationCodeRequest, AuthorizationUrlRequest } from '@azure/msal-node'
import { cancelMsLogin, msInteractiveLogin, MS_MAIL_SCOPES } from '@main/auth/msal'

// MSAL 6 removed ILoopbackClient and the loopbackClient request option; MSAL 7
// requires form_post in the built-in acquireTokenInteractive flow, which runs
// its own loopback server and cannot be aborted. These tests pin the
// replacement: Noctua drives getAuthCodeUrl + acquireTokenByCode itself and
// keeps its cancelable loopback client. Everything runs against a mocked MSAL
// public client and the local loopback server only — no tenant, no secrets.

const acquireTokenInteractive = vi.hoisted(() => vi.fn())

const msal = vi.hoisted(() => ({
  getAuthCodeUrl: vi.fn(),
  acquireTokenByCode: vi.fn(),
  acquireTokenSilent: vi.fn(),
  getAllAccounts: vi.fn(async () => [] as unknown[]),
  removeAccount: vi.fn(async () => {}),
  acquireTokenInteractive
}))

vi.mock('@azure/msal-node', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@azure/msal-node')>()
  return {
    ...actual,
    PublicClientApplication: class {
      acquireTokenInteractive = msal.acquireTokenInteractive
      getAuthCodeUrl = msal.getAuthCodeUrl
      acquireTokenByCode = msal.acquireTokenByCode
      acquireTokenSilent = msal.acquireTokenSilent
      getTokenCache(): unknown {
        return { getAllAccounts: msal.getAllAccounts, removeAccount: msal.removeAccount }
      }
    }
  }
})

vi.mock('@main/db', () => ({ getSetting: () => null }))
vi.mock('@main/auth/secrets', () => ({
  getSecret: vi.fn(() => null),
  setSecret: vi.fn(),
  deleteSecret: vi.fn()
}))

type LoginOutcome = { ok: true; value: { email: string } } | { ok: false; error: Error }

/**
 * Starts the login and keeps a rejection observed from the first tick — the
 * flow is expected to fail in some tests, and Node must not see a promise
 * rejection without a handler while the test drives the browser leg.
 */
function startLogin(): Promise<LoginOutcome> {
  return msInteractiveLogin().then(
    (value) => ({ ok: true as const, value }),
    (error: Error) => ({ ok: false as const, error })
  )
}

/** Authorization URL built from the request, as msal would build it. */
function fakeAuthCodeUrl(request: AuthorizationUrlRequest): string {
  const url = new URL('https://login.microsoftonline.com/common/oauth2/v2.0/authorize')
  url.searchParams.set('redirect_uri', request.redirectUri)
  url.searchParams.set('state', request.state)
  url.searchParams.set('code_challenge', request.codeChallenge ?? '')
  url.searchParams.set('code_challenge_method', request.codeChallengeMethod ?? '')
  return url.toString()
}

async function openedAuthUrl(): Promise<string> {
  await vi.waitFor(() => expect(shell.openExternal).toHaveBeenCalled())
  return vi.mocked(shell.openExternal).mock.calls[0][0] as string
}

function redirectUriOf(authUrl: string): string {
  const redirectUri = new URL(authUrl).searchParams.get('redirect_uri') ?? ''
  expect(redirectUri).toMatch(/^http:\/\/localhost:\d+$/)
  return redirectUri
}

/** The browser's redirect: the loopback server receives the response. */
function deliverRedirect(authUrl: string, query: string): Promise<Response> {
  const target = `${redirectUriOf(authUrl).replace('localhost', '127.0.0.1')}/${query}`
  return fetch(target, { redirect: 'manual' })
}

function stateOf(authUrl: string): string {
  return new URL(authUrl).searchParams.get('state') ?? ''
}

describe('msInteractiveLogin (MSAL 7: authorization-code APIs instead of acquireTokenInteractive)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    msal.getAuthCodeUrl.mockImplementation(async (request: AuthorizationUrlRequest) =>
      fakeAuthCodeUrl(request)
    )
    msal.acquireTokenByCode.mockResolvedValue({ account: { username: 'Me@Hotmail.de' } })
  })

  it('führt beide Legen selbst aus: getAuthCodeUrl → Loopback → acquireTokenByCode', async () => {
    const login = startLogin()
    const authUrl = await openedAuthUrl()

    // The real callback carries more than code+state; only those two belong in
    // the SDK payload of the second leg.
    const callback = `?code=abc-123&state=${stateOf(authUrl)}&client_info=Y2xpZW50&session_state=sess-1&cloud_instance_host_name=evil.example`
    const response = await deliverRedirect(authUrl, callback)
    // 302 to "/" — the code does not stay in the browser history
    expect(response.status).toBe(302)

    await expect(login).resolves.toEqual({ ok: true, value: { email: 'me@hotmail.de' } })

    // The removed MSAL API is never touched.
    expect(msal.acquireTokenInteractive).not.toHaveBeenCalled()

    expect(msal.getAuthCodeUrl).toHaveBeenCalledTimes(1)
    const urlRequest = msal.getAuthCodeUrl.mock.calls[0][0] as AuthorizationUrlRequest
    expect(urlRequest.scopes).toEqual(MS_MAIL_SCOPES)
    expect(urlRequest.responseMode).toBe('query')
    expect(urlRequest.codeChallengeMethod).toBe('S256')
    expect(urlRequest.codeChallenge).toBeTruthy()
    expect(urlRequest.state).toBe(stateOf(authUrl))

    expect(msal.acquireTokenByCode).toHaveBeenCalledTimes(1)
    const [tokenRequest, payload] = msal.acquireTokenByCode.mock.calls[0] as [
      AuthorizationCodeRequest,
      Record<string, unknown>
    ]
    expect(tokenRequest.code).toBe('abc-123')
    expect(tokenRequest.scopes).toEqual(MS_MAIL_SCOPES)
    expect(tokenRequest.redirectUri).toBe(urlRequest.redirectUri)
    // state plus the callback state let msal compare them (state_mismatch)
    expect(tokenRequest.state).toBe(urlRequest.state)
    expect(payload).toEqual({ code: 'abc-123', state: urlRequest.state })
    // No arbitrary browser callback parameters are spread into the SDK payload
    expect(Object.keys(payload).sort()).toEqual(['code', 'state'])
    expect(payload.client_info).toBeUndefined()
    expect(payload.session_state).toBeUndefined()
    expect(payload.cloud_instance_host_name).toBeUndefined()
    // client_info still travels in the token request, as in the old flow
    expect(tokenRequest.clientInfo).toBe('Y2xpZW50')
  })

  it('schickt den PKCE-Verifier zum Challenge der Autorisierungs-URL', async () => {
    const login = startLogin()
    const authUrl = await openedAuthUrl()
    const challenge = new URL(authUrl).searchParams.get('code_challenge')

    await deliverRedirect(authUrl, `?code=code-1&state=${stateOf(authUrl)}`)
    await expect(login).resolves.toEqual({ ok: true, value: { email: 'me@hotmail.de' } })

    const tokenRequest = msal.acquireTokenByCode.mock.calls[0][0] as AuthorizationCodeRequest
    expect(tokenRequest.codeVerifier).toBeTruthy()
    const expected = createHash('sha256')
      .update(tokenRequest.codeVerifier as string)
      .digest('base64url')
    expect(challenge).toBe(expected)
  })

  it('meldet eine abgelehnte Anmeldung und schließt den Loopback-Server', async () => {
    const login = startLogin()
    const authUrl = await openedAuthUrl()

    const response = await deliverRedirect(
      authUrl,
      '?error=access_denied&error_description=AADSTS65004%3A+Zustimmung+verweigert'
    )
    expect(response.status).toBe(200)

    const outcome = await login
    expect(outcome.ok).toBe(false)
    expect((outcome as { error: Error }).error.message).toMatch(/AADSTS65004/)
    expect(msal.acquireTokenByCode).not.toHaveBeenCalled()
    // Teardown: the port is free again, nobody is listening
    await expect(deliverRedirect(authUrl, '?code=late')).rejects.toThrow()
  })

  it('CANCEL bricht den wartenden Login ab, bevor der Code getauscht wird', async () => {
    const login = startLogin()
    await openedAuthUrl()

    expect(cancelMsLogin()).toBe(true)
    const outcome = await login
    expect(outcome.ok).toBe(false)
    expect((outcome as { error: Error }).error.message).toMatch(/abgebrochen/)
    expect(msal.acquireTokenByCode).not.toHaveBeenCalled()
    expect(cancelMsLogin()).toBe(false)
  })

  it('ohne Konto in der Antwort bleibt der Login ein Fehler', async () => {
    msal.acquireTokenByCode.mockResolvedValueOnce({ account: null })
    const login = startLogin()
    const authUrl = await openedAuthUrl()

    await deliverRedirect(authUrl, `?code=abc-123&state=${stateOf(authUrl)}`)

    const outcome = await login
    expect(outcome.ok).toBe(false)
    expect((outcome as { error: Error }).error.message).toMatch(/kein Konto/)
  })
})
