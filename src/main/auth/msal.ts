import { shell } from 'electron'
import {
  CryptoProvider,
  PublicClientApplication,
  type AccountInfo,
  type AuthorizationCodePayload,
  type ICachePlugin,
  type TokenCacheContext
} from '@azure/msal-node'
import { getSetting } from '../db'
import { getOrgConfig } from '../org-config'
import type { OrgConfig } from '@shared/org-config'
import { getSecret, setSecret } from './secrets'
import { CancelableLoopbackClient } from './loopback'
import { mapMsalError, ReauthRequiredError } from './reauth'

/**
 * Microsoft OAuth for personal accounts (Hotmail/Outlook.com).
 *
 * Client ID: Microsoft no longer allows personal accounts their own
 * app registrations. The default is therefore Thunderbird's publicly
 * documented public client ID (common practice among OSS mail tools; no
 * secret, tokens stay local in the vault). Can be replaced at any time with
 * your own registration via the setting `ms.clientId`.
 */
const THUNDERBIRD_CLIENT_ID = '9e5f94bc-e8a4-4e73-b8be-63364c29d753'
const CACHE_SECRET_KEY = 'ms.tokenCache'

// Resource outlook.office.com (not office365.com): Thunderbird's
// app registration is configured for this resource — Microsoft rejects other
// resources with invalid_scope. The tokens still work for the
// IMAP/SMTP server outlook.office365.com.
export const MS_MAIL_SCOPES = [
  'https://outlook.office.com/IMAP.AccessAsUser.All',
  'https://outlook.office.com/SMTP.Send'
]

/** Client ID: explicit main setting > org configuration > Thunderbird default. */
export function resolveMicrosoftClientId(setting: string | null, org: OrgConfig | null): string {
  return setting?.trim() || org?.oauth?.microsoft?.clientId || THUNDERBIRD_CLIENT_ID
}

function clientId(): string {
  return resolveMicrosoftClientId(getSetting('ms.clientId'), getOrgConfig())
}

/** Persists the MSAL token cache encrypted in the safeStorage vault. */
const vaultCachePlugin: ICachePlugin = {
  async beforeCacheAccess(context: TokenCacheContext): Promise<void> {
    const cached = getSecret(CACHE_SECRET_KEY)
    if (cached) context.tokenCache.deserialize(cached)
  },
  async afterCacheAccess(context: TokenCacheContext): Promise<void> {
    if (context.cacheHasChanged) {
      setSecret(CACHE_SECRET_KEY, context.tokenCache.serialize())
    }
  }
}

let pca: PublicClientApplication | null = null
let pcaClientId: string | null = null

function getPca(): PublicClientApplication {
  const id = clientId()
  if (!pca || pcaClientId !== id) {
    pca = new PublicClientApplication({
      auth: {
        clientId: id,
        authority: 'https://login.microsoftonline.com/common'
      },
      cache: { cachePlugin: vaultCachePlugin }
    })
    pcaClientId = id
  }
  return pca
}

async function findAccount(email: string): Promise<AccountInfo | null> {
  const accounts = await getPca().getTokenCache().getAllAccounts()
  const lower = email.toLowerCase()
  // No fallback to accounts[0]: a token for a DIFFERENT account would be invalid
  // at the IMAP/SMTP server anyway (user ≠ token account) — pass it on
  // cleanly so the syncer goes to needs-reauth instead of failed attempts.
  return accounts.find((a) => a.username.toLowerCase() === lower) ?? null
}

/** The currently waiting loopback client — target of the CANCEL button (Design 3b). */
let activeLoopback: CancelableLoopbackClient | null = null

const SUCCESS_TEMPLATE =
  '<html><body style="font-family:sans-serif;padding:2rem"><h3>Angemeldet.</h3>Du kannst dieses Fenster schließen und zu Noctua zurückkehren.</body></html>'
const ERROR_TEMPLATE =
  '<html><body style="font-family:sans-serif;padding:2rem"><h3>Anmeldung fehlgeschlagen.</h3>Bitte in Noctua erneut versuchen.</body></html>'

/**
 * Interactive login: opens the system browser; the loopback redirect is received
 * by our abortable client so CANCEL really ends the round trip.
 * Returns the address actually signed in.
 *
 * MSAL 6 removed `ILoopbackClient` and the `loopbackClient` request option, and
 * MSAL 7's `acquireTokenInteractive` runs its own (unabortable) loopback server
 * and always asks for `form_post`. That API cannot serve the CANCEL button, so
 * the two legs of the authorization-code flow are driven here with the
 * supported APIs: `getAuthCodeUrl` (PKCE S256 + state) and `acquireTokenByCode`
 * (token exchange, state validation, token cache).
 */
export async function msInteractiveLogin(): Promise<{ email: string }> {
  const pca = getPca()
  const loopback = new CancelableLoopbackClient()
  activeLoopback = loopback
  const listener = loopback.listenForAuthCode(SUCCESS_TEMPLATE, ERROR_TEMPLATE)
  // Marks the pending login as handled: when a step below throws (authorization
  // URL, browser, redirect URI), it must not become an unhandled rejection.
  listener.catch(() => undefined)
  try {
    // The redirect URI carries the listening port, so the server comes first —
    // msal 7 does not read it from a caller-supplied loopback client any more.
    const redirectUri = await loopback.waitForRedirectUri()
    const crypto = new CryptoProvider()
    const { verifier, challenge } = await crypto.generatePkceCodes()
    const state = crypto.createNewGuid()
    const authCodeUrl = await pca.getAuthCodeUrl({
      scopes: MS_MAIL_SCOPES,
      redirectUri,
      // state + PKCE are generated here and checked by acquireTokenByCode below
      state,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      // Query as in the msal 5 flow this replaces: our loopback answers the code
      // with a redirect to "/", so it does not stay in the browser history.
      responseMode: 'query'
    })
    await shell.openExternal(authCodeUrl)
    const response = await listener
    if (response.error) {
      throw new Error(
        `Microsoft hat die Anmeldung abgelehnt (${response.error_description || response.error})`
      )
    }
    if (!response.code) throw new Error('Microsoft hat keinen Autorisierungscode geliefert')
    // Only code and state go into the authorization-code payload: that is all
    // msal needs there, and the returned state is what makes it compare against
    // the value from the authorization request (state_mismatch) before redeeming
    // the code. Everything else the browser callback may carry (client_info,
    // session_state, instance metadata) stays out of the SDK payload;
    // client_info travels in the token request as before.
    const authCodePayload: AuthorizationCodePayload = {
      code: response.code,
      state: response.state
    }
    const result = await pca.acquireTokenByCode(
      {
        scopes: MS_MAIL_SCOPES,
        redirectUri,
        code: response.code,
        codeVerifier: verifier,
        state,
        clientInfo: response.client_info ?? ''
      },
      authCodePayload
    )
    if (!result?.account?.username) throw new Error('Microsoft hat kein Konto zurückgegeben')
    return { email: result.account.username.toLowerCase() }
  } finally {
    if (activeLoopback === loopback) activeLoopback = null
    // Teardown on every path (code received, cancel, browser error, timeout):
    // no port stays open and no listener keeps the process alive.
    loopback.closeServer()
  }
}

/** Aborts a waiting Microsoft login; false if none is running. */
export function cancelMsLogin(): boolean {
  if (!activeLoopback) return false
  activeLoopback.cancel('Microsoft-Anmeldung abgebrochen')
  activeLoopback = null
  return true
}

/** Removes an account from the MSAL cache (e.g. after signing in with the wrong address). */
export async function msForgetAccount(email: string): Promise<void> {
  const lower = email.toLowerCase()
  const accounts = await getPca().getTokenCache().getAllAccounts()
  for (const account of accounts) {
    if (account.username.toLowerCase() === lower) {
      await getPca().getTokenCache().removeAccount(account)
    }
  }
}

/**
 * Fresh access token (silent, with refresh). If a re-login is needed
 * (refresh token expired/revoked, no account in the cache), the function
 * throws a ReauthRequiredError → needs-reauth instead of a backoff loop.
 */
export async function msAccessToken(email: string): Promise<string> {
  const account = await findAccount(email)
  if (!account) {
    throw new ReauthRequiredError('Microsoft-Konto nicht angemeldet — bitte erneut anmelden')
  }
  let result
  try {
    result = await getPca().acquireTokenSilent({ account, scopes: MS_MAIL_SCOPES })
  } catch (error) {
    throw mapMsalError(error)
  }
  if (!result?.accessToken) throw new Error('Kein Access-Token erhalten')
  return result.accessToken
}
