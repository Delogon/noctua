import { describe, it, expect, afterEach, vi } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import { shell } from 'electron'
import { AuthError } from '@azure/msal-node'
import { cancelGoogleLogin, googleInteractiveLogin } from '@main/auth/google'
import { cancelMsLogin } from '@main/auth/msal'
import { CancelableLoopbackClient } from '@main/auth/loopback'
import { createTestDb, closeTestDb } from '../helpers/db'

// CANCEL really aborts the OAuth round trip (Design 3b): the waiting
// login rejects, the loopback server closes — no zombie listener.

describe('cancelGoogleLogin', () => {
  let db: Database.Database | null = null
  afterEach(() => {
    if (db) closeTestDb(db)
    db = null
  })

  it('bricht einen wartenden Login ab — das invoke-Promise verwirft', async () => {
    db = createTestDb()
    const login = googleInteractiveLogin()
    // The loopback server listens only once the browser has been opened
    await vi.waitFor(() => expect(shell.openExternal).toHaveBeenCalled())

    expect(cancelGoogleLogin()).toBe(true)
    await expect(login).rejects.toThrow(/abgebrochen/)
  })

  it('false, wenn gerade kein Login wartet', () => {
    expect(cancelGoogleLogin()).toBe(false)
  })

  it('bricht einen vorherigen wartenden Google-Login sauber ab, wenn ein zweiter gestartet wird', async () => {
    db = createTestDb()
    vi.mocked(shell.openExternal).mockClear()
    const first = googleInteractiveLogin()
    await vi.waitFor(() => expect(shell.openExternal).toHaveBeenCalledTimes(1))

    const second = googleInteractiveLogin()
    await expect(first).rejects.toThrow(/abgebrochen/)
    await vi.waitFor(() => expect(shell.openExternal).toHaveBeenCalledTimes(2))

    expect(cancelGoogleLogin()).toBe(true)
    await expect(second).rejects.toThrow(/abgebrochen/)
  })
})

describe('cancelMsLogin', () => {
  it('false, wenn gerade kein Login wartet', () => {
    expect(cancelMsLogin()).toBe(false)
  })
})

describe('CancelableLoopbackClient (msal-Loopback mit Abbruchpfad)', () => {
  async function redirectUriOf(client: CancelableLoopbackClient): Promise<string> {
    // msal polls getRedirectUri until the server listens — same here
    return vi.waitFor(() => client.getRedirectUri())
  }

  it('meldet vor dem Lauschen msals Poll-Fehlercode', () => {
    const client = new CancelableLoopbackClient()
    try {
      client.getRedirectUri()
      expect.unreachable('getRedirectUri hätte werfen müssen')
    } catch (error) {
      expect(error).toBeInstanceOf(AuthError)
      expect((error as AuthError).errorCode).toBe('no_loopback_server_exists')
    }
  })

  it('nimmt den Auth-Code entgegen wie msals eigener Client', async () => {
    const client = new CancelableLoopbackClient()
    const listener = client.listenForAuthCode('OK', 'FEHLER')
    const uri = await redirectUriOf(client)
    const port = Number(new URL(uri).port)
    expect(uri).toBe(`http://localhost:${port}`)

    const response = await fetch(`http://127.0.0.1:${port}/?code=abc-123&state=xyz`, {
      redirect: 'manual'
    })
    // 302 to the redirect URI so the code does not stay in the browser history
    expect(response.status).toBe(302)
    await expect(listener).resolves.toMatchObject({ code: 'abc-123', state: 'xyz' })
    client.closeServer()
  })

  it('cancel verwirft den wartenden Listener und schließt den Server', async () => {
    const client = new CancelableLoopbackClient()
    const listener = client.listenForAuthCode()
    const uri = await redirectUriOf(client)

    client.cancel('Microsoft-Anmeldung abgebrochen')
    await expect(listener).rejects.toThrow(/abgebrochen/)
    // After the cancel, msal's redirect polling stops immediately (no poll code)
    expect(() => client.getRedirectUri()).toThrow(/abgebrochen/)
    // The port is free again — nobody is listening anymore
    await expect(fetch(`${uri.replace('localhost', '127.0.0.1')}/?code=x`)).rejects.toThrow()
  })

  // MSAL 7 made its redirect-URI polling private, so the two-leg flow waits
  // here instead — same 100 ms interval, same 5 s limit, cancel wins.
  it('waitForRedirectUri liefert die URI, sobald der Server lauscht', async () => {
    const client = new CancelableLoopbackClient()
    const listener = client.listenForAuthCode()
    await expect(client.waitForRedirectUri()).resolves.toMatch(/^http:\/\/localhost:\d+$/)
    client.cancel('Microsoft-Anmeldung abgebrochen')
    await expect(listener).rejects.toThrow(/abgebrochen/)
  })

  it('waitForRedirectUri gibt nach 5 s auf, wenn nichts lauscht', async () => {
    vi.useFakeTimers()
    try {
      const client = new CancelableLoopbackClient()
      const outcome = client.waitForRedirectUri().then(
        () => null,
        (error: AuthError) => error
      )
      await vi.advanceTimersByTimeAsync(6000)
      const error = await outcome
      expect(error).toBeInstanceOf(AuthError)
      expect(error?.errorCode).toBe('no_loopback_server_exists')
    } finally {
      vi.useRealTimers()
    }
  })

  it('waitForRedirectUri bricht das Warten bei cancel sofort ab', async () => {
    const client = new CancelableLoopbackClient()
    const outcome = client.waitForRedirectUri().then(
      () => null,
      (error: Error) => error
    )
    client.cancel('Microsoft-Anmeldung abgebrochen')
    expect((await outcome)?.message).toMatch(/abgebrochen/)
  })

  it('unterstützt host + callbackPath (/callback): 404 für fremde Pfade, 302 auf / und HTML auf /', async () => {
    const client = new CancelableLoopbackClient({ host: '127.0.0.1', callbackPath: '/callback' })
    const listener = client.listenForAuthCode('OK-GOOGLE', 'ERR-GOOGLE')
    const uri = await client.waitForRedirectUri()
    const parsed = new URL(uri)
    expect(uri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)

    const unknownRes = await fetch(`http://127.0.0.1:${parsed.port}/other`)
    expect(unknownRes.status).toBe(404)

    const cbRes = await fetch(`http://127.0.0.1:${parsed.port}/callback?code=c1&state=s1`, {
      redirect: 'manual'
    })
    expect(cbRes.status).toBe(302)
    expect(cbRes.headers.get('location')).toBe(`http://127.0.0.1:${parsed.port}/`)
    await expect(listener).resolves.toMatchObject({ code: 'c1', state: 's1' })

    const rootRes = await fetch(`http://127.0.0.1:${parsed.port}/`)
    expect(rootRes.status).toBe(200)
    expect(await rootRes.text()).toBe('OK-GOOGLE')

    client.closeServer()
  })
})
