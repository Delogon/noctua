import { describe, it, expect, afterEach, vi } from 'vitest'
import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3-multiple-ciphers'
import {
  emailFromIdToken,
  googleAccessToken,
  googleAuthUrl,
  pkcePair,
  resolveGoogleClient
} from '@main/auth/google'
import { setSecret, getSecret } from '@main/auth/secrets'
import { createTestDb, closeTestDb } from '../helpers/db'

function fakeIdToken(payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload))
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  return `header.${body}.signature`
}

function tokenFetch(body: Record<string, unknown>): typeof fetch {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve(body)
  }) as unknown as typeof fetch
}

describe('google-auth', () => {
  let db: Database.Database | null = null
  afterEach(() => {
    if (db) closeTestDb(db)
    db = null
    vi.unstubAllGlobals()
  })

  it('baut die Autorisierungs-URL mit PKCE, offline-Zugriff und Consent', () => {
    const url = new URL(
      googleAuthUrl({
        clientId: 'client-123',
        redirectUri: 'http://127.0.0.1:49152/callback',
        challenge: 'challenge-abc',
        state: 'state-xyz'
      })
    )
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('client_id')).toBe('client-123')
    expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:49152/callback')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('scope')).toContain('https://mail.google.com/')
    // Without offline+consent Google would not hand out a refresh token
    expect(url.searchParams.get('access_type')).toBe('offline')
    expect(url.searchParams.get('prompt')).toBe('consent')
    expect(url.searchParams.get('code_challenge')).toBe('challenge-abc')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('state')).toBe('state-xyz')
  })

  it('erzeugt ein konsistentes PKCE-Paar (S256, base64url)', () => {
    const { verifier, challenge } = pkcePair()
    const expected = createHash('sha256')
      .update(verifier)
      .digest('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    expect(challenge).toBe(expected)
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,}$/)
    expect(pkcePair().verifier).not.toBe(verifier)
  })

  it('liest die Adresse kleingeschrieben aus dem id_token', () => {
    expect(emailFromIdToken(fakeIdToken({ email: 'Lena.Hartmann@GMail.com' }))).toBe(
      'lena.hartmann@gmail.com'
    )
    expect(emailFromIdToken(fakeIdToken({ sub: '123' }))).toBeNull()
    expect(emailFromIdToken('kein-jwt')).toBeNull()
  })

  it('erneuert das Access-Token per Refresh-Token und cached es', async () => {
    db = createTestDb()
    setSecret('google:refresh:cache@gmail.com', 'refresh-1')
    const fetchMock = tokenFetch({ access_token: 'at-1', expires_in: 3600 })
    vi.stubGlobal('fetch', fetchMock)

    expect(await googleAccessToken('cache@gmail.com')).toBe('at-1')
    expect(await googleAccessToken('cache@gmail.com')).toBe('at-1')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const body = String((fetchMock as ReturnType<typeof vi.fn>).mock.calls[0][1].body)
    expect(body).toContain('grant_type=refresh_token')
    expect(body).toContain('refresh_token=refresh-1')
  })

  it('verlangt ohne Refresh-Token einen Re-Login', async () => {
    db = createTestDb()
    await expect(googleAccessToken('unbekannt@gmail.com')).rejects.toThrow(
      /nicht angemeldet.*erneut anmelden/
    )
  })

  it('wirft einen klaren Fehler bei HTTP-Fehler ohne JSON-Body', async () => {
    db = createTestDb()
    setSecret('google:refresh:proxy@gmail.com', 'refresh-1')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: () => Promise.reject(new SyntaxError('Unexpected token <'))
      })
    )
    await expect(googleAccessToken('proxy@gmail.com')).rejects.toThrow(/HTTP 502/)
    // Refresh token is kept (no invalid_grant)
    expect(getSecret('google:refresh:proxy@gmail.com')).toBe('refresh-1')
  })

  it('räumt bei widerrufenem Zugriff auf und verlangt einen Re-Login', async () => {
    db = createTestDb()
    setSecret('google:refresh:widerrufen@gmail.com', 'refresh-alt')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: () => Promise.resolve({ error: 'invalid_grant' })
      }) as unknown as typeof fetch
    )

    await expect(googleAccessToken('widerrufen@gmail.com')).rejects.toThrow(/widerrufen/)
    expect(getSecret('google:refresh:widerrufen@gmail.com')).toBeNull()
  })

  it('bündelt gleichzeitige Access-Token-Refreshes zu einem einzigen Token-Request', async () => {
    db = createTestDb()
    setSecret('google:refresh:coalesce@gmail.com', 'refresh-c')
    let resolveJson!: (value: Record<string, unknown>) => void
    const jsonPromise = new Promise<Record<string, unknown>>((resolve) => {
      resolveJson = resolve
    })
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => jsonPromise
    }) as unknown as typeof fetch
    vi.stubGlobal('fetch', fetchMock)

    const p1 = googleAccessToken('coalesce@gmail.com')
    const p2 = googleAccessToken('coalesce@gmail.com')
    resolveJson({ access_token: 'at-shared', expires_in: 3600 })

    expect(await Promise.all([p1, p2])).toEqual(['at-shared', 'at-shared'])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('never pairs a custom setting clientId with org or default clientSecret', () => {
    const resolved = resolveGoogleClient(
      { clientId: 'custom-client.apps.googleusercontent.com', clientSecret: null },
      null
    )
    expect(resolved).toEqual({
      clientId: 'custom-client.apps.googleusercontent.com',
      clientSecret: ''
    })
  })
})
