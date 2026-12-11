import {
  _electron,
  test as base,
  expect,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { MailStub, worldMailbox } from '../stubs/mail-server'
import { CalDavStub } from '../stubs/caldav'
import { LlmStub, defaultReply } from '../stubs/llm'
import {
  CALDAV_LOGIN,
  OWNER,
  WORLD_CALENDARS,
  worldCalendarObjects,
  worldMails
} from '../fixtures/world'

/**
 * Launches the built app (out/) with a throwaway profile, one app per test.
 * `profile`:
 *   world  (default) the synthetic world of e2e/fixtures/world.ts: its mail,
 *          calendars and model answers are put into local stub servers, and the
 *          app is set up through its own IPC (AI provider, IMAP account, CalDAV
 *          account) and syncs them like a real account
 *   fresh  an empty profile: onboarding from step 1
 */

export const ROOT = resolve(__dirname, '../..')
const nodeRequire = createRequire(__filename)

export type AiSetup = 'default' | 'none' | 'ollama' | 'openrouter-nokey' | 'custom'

export interface LaunchOptions {
  profile?: 'world' | 'fresh'
  width?: number
  height?: number
  lang?: 'en' | 'de'
  /** world profile: which AI providers to set up (default: the world's local model) */
  ai?: AiSetup
  /** world profile: the model server for `ollama` and `custom` (default: the world's own) */
  llm?: LlmStub
  localOnly?: boolean
  /** renderer settings applied before the test starts (window reloads once) */
  settings?: Record<string, string>
  /** start again on the profile of an earlier launch (close that app first) */
  userDataDir?: string
  /** skip the "app is ready" wait, e.g. when the app starts locked */
  noWait?: boolean
}

/** The stub servers a world profile talks to */
export interface World {
  mail: MailStub
  caldav: CalDavStub
  llm: LlmStub
}

export interface Noctua {
  app: ElectronApplication
  page: Page
  userDataDir: string
  logs: string[]
  world: World
}

function electronPath(): string {
  // scripts/e2e.mjs points this at the branded dev app on macOS
  return process.env.NOCTUA_E2E_ELECTRON || (nodeRequire('electron') as unknown as string)
}

/** Starts the stub servers with the world's data. */
export async function startWorld(): Promise<World> {
  const now = Date.now()
  const [mail, caldav, llm] = await Promise.all([
    new MailStub().start(worldMailbox(now), { [OWNER.email]: OWNER.password }),
    new CalDavStub({
      calendars: WORLD_CALENDARS.map((c) => [c.slug, c.name]),
      user: CALDAV_LOGIN.user,
      password: CALDAV_LOGIN.password,
      email: OWNER.email
    }).start(),
    new LlmStub().start()
  ])
  for (const [cal, file, ics] of worldCalendarObjects(now)) caldav.fake.put(cal, file, ics)
  return { mail, caldav, llm }
}

export async function stopWorld(world: World): Promise<void> {
  await Promise.all([world.mail.stop(), world.caldav.stop(), world.llm.stop()])
}

export async function launch(world: World, opts: LaunchOptions = {}): Promise<Noctua> {
  const reuse = opts.userDataDir !== undefined
  const userDataDir = opts.userDataDir ?? mkdtempSync(join(tmpdir(), 'noctua-e2e-'))
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  delete env.NODE_OPTIONS
  delete env.ELECTRON_RUN_AS_NODE
  Object.assign(env, { TZ: 'Europe/Berlin', NOCTUA_DEV: '1' })
  const profile = opts.profile ?? 'world'

  const args = [ROOT, `--user-data-dir=${userDataDir}`]
  if (process.platform === 'linux') args.push('--password-store=gnome-libsecret', '--no-sandbox')
  const app = await _electron.launch({
    executablePath: electronPath(),
    args,
    env,
    timeout: 60_000
  })
  const logs: string[] = []
  app.process().stdout?.on('data', (d: Buffer) => logs.push(d.toString()))
  app.process().stderr?.on('data', (d: Buffer) => logs.push(d.toString()))
  const page = await app.firstWindow()
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning')
      logs.push(`[renderer ${m.type()}] ${m.text()}`)
  })
  page.on('pageerror', (e) => logs.push(`[renderer exception] ${e.message}`))
  await page.waitForLoadState('domcontentloaded')
  await setSize(app, opts.width ?? 1440, opts.height ?? 900)
  if (!reuse) {
    // A new profile starts in German until a language is chosen
    await setSetting(page, 'ui.language', opts.lang ?? 'en')
    if (profile === 'world') await setUpWorld(page, world, opts)
  }
  if (!reuse || opts.settings) {
    for (const [key, value] of Object.entries(opts.settings ?? {})) {
      await setSetting(page, key, value)
    }
    await page.reload()
    await page.waitForLoadState('domcontentloaded')
  }
  if (!opts.noWait) await waitUntilReady(page, profile, opts)
  return { app, page, userDataDir, logs, world }
}

/**
 * Sets the app up for the world the way a person would in onboarding and the
 * settings, through the app's own IPC: AI provider first (so mail is triaged on
 * arrival), then the IMAP account, then the calendar account and task list.
 */
async function setUpWorld(page: Page, world: World, opts: LaunchOptions): Promise<void> {
  const ai = opts.ai ?? 'default'
  const llm = opts.llm ?? world.llm
  if (ai === 'default' || ai === 'ollama' || ai === 'custom') {
    const local = ai !== 'custom'
    const { profile } = await invoke<{ profile: { id: string } }>(page, 'ai:profiles:create', {
      name: local ? 'Ollama (local)' : 'Custom cloud',
      baseUrl: llm.baseUrl,
      apiStyle: 'chat',
      isLocal: local
    })
    if (!local) await invoke(page, 'ai:profiles:setKey', { id: profile.id, key: 'stub-cloud-key' })
    for (const task of ['triage', 'draft']) {
      await invoke(page, 'ai:tasks:set', { task, profileId: profile.id, model: 'stub-chat:8b' })
    }
  } else if (ai === 'openrouter-nokey') {
    await invoke(page, 'ai:tasks:set', {
      task: 'draft',
      profileId: 'openrouter',
      model: 'anthropic/claude-sonnet-4.6'
    })
  }
  if (opts.localOnly) await invoke(page, 'privacy:setLocalOnly', { localOnly: true })

  const { accountId } = await invoke<{ accountId: number }>(page, 'accounts:add', {
    provider: 'imap',
    accountName: OWNER.accountName,
    email: OWNER.email,
    displayName: OWNER.name,
    password: OWNER.password,
    imapHost: '127.0.0.1',
    imapPort: world.mail.imapPort,
    smtpHost: '127.0.0.1',
    smtpPort: world.mail.smtpPort
  })
  await invoke(page, 'calendar:accounts:add', {
    name: 'Acme calendar',
    serverInput: world.caldav.davUrl,
    username: CALDAV_LOGIN.user,
    password: CALDAV_LOGIN.password,
    mailAccountId: accountId
  })
  const { calendars } = await invoke<{ calendars: Array<{ id: number; displayName: string }> }>(
    page,
    'calendar:list',
    {}
  )
  const tasks = calendars.find((c) => c.displayName === 'Tasks')
  if (!tasks) throw new Error('world setup: the Tasks list was not discovered')
  await invoke(page, 'tasks:sync:set', { calendarId: tasks.id })
  await setSetting(page, 'noctua.onboarded', '1')
  // Mail that existed before the account was added counts as history and never
  // becomes a task, so the mails that should arrive now are delivered now.
  for (const m of worldMails().filter((w) => w.arrivesLater)) world.mail.deliverWorld(m)
}
export async function setSize(app: ElectronApplication, w: number, h: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, s) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(Math.min(800, s.w), Math.min(600, s.h))
      win.setContentSize(s.w, s.h)
    },
    { w, h }
  )
  await expect
    .poll(() => app.windows()[0].evaluate(() => [innerWidth, innerHeight].join('x')))
    .toBe(`${w}x${h}`)
}

/** Writes a renderer-writable setting through the app's own IPC bridge. */
export async function setSetting(page: Page, key: string, value: string): Promise<void> {
  await page.evaluate(
    ([k, v]) =>
      (
        window as unknown as {
          noctua: { invoke: (c: string, i: unknown) => Promise<unknown> }
        }
      ).noctua.invoke('settings:set', { key: k, value: v }),
    [key, value]
  )
}

export async function invoke<T = unknown>(page: Page, channel: string, input: unknown): Promise<T> {
  return page.evaluate(
    ([c, i]) =>
      (
        window as unknown as {
          noctua: { invoke: (c: string, i: unknown) => Promise<unknown> }
        }
      ).noctua.invoke(c as string, i),
    [channel, input] as const
  ) as Promise<T>
}

async function waitUntilReady(page: Page, profile: string, opts: LaunchOptions): Promise<void> {
  if (profile === 'world') {
    // The inbox has synced; with a model set up, wait until it has triaged the mail too
    await expect(page.locator('.list-row').filter({ hasText: 'Jonas Weber' }).first()).toBeVisible({
      timeout: 60_000
    })
    // Only when the model answers triage the world's way (not failing, not overridden)
    const llm = opts.llm
    const worldModel = !llm || (llm.reply === defaultReply && !llm.failWith)
    const triaged = (opts.ai ?? 'default') !== 'none' && opts.ai !== 'openrouter-nokey'
    if (triaged && worldModel && !opts.localOnly) {
      await expect(page.getByText('Jonas needs your review of the Q4 budget').first()).toBeVisible({
        timeout: 60_000
      })
    }
  } else {
    await expect(page.locator('body')).not.toBeEmpty({ timeout: 30_000 })
    await page.waitForTimeout(1500)
  }
}

interface Fixtures {
  launchApp: (opts?: LaunchOptions) => Promise<Noctua>
  mail: MailStub
  caldav: CalDavStub
  llm: LlmStub
}

export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern
  launchApp: async ({}, provide, testInfo) => {
    const running: Noctua[] = []
    let world: World | null = null
    await provide(async (opts) => {
      // One world per test: a relaunch on the same profile finds the same servers
      world ??= await startWorld()
      const n = await launch(world, opts)
      running.push(n)
      return n
    })
    for (const [i, n] of running.entries()) {
      const failed = testInfo.status !== testInfo.expectedStatus
      if (failed) {
        for (const [w, win] of n.app.windows().entries()) {
          const path = testInfo.outputPath(`screen-app${i}-window${w}.png`)
          const shot = await win.screenshot({ path }).catch(() => null)
          if (shot) {
            await testInfo.attach(`screen-app${i}-window${w}.png`, {
              path,
              contentType: 'image/png'
            })
          }
        }
        await testInfo.attach(`log-app${i}.txt`, {
          body: n.logs.join('').slice(-20_000),
          contentType: 'text/plain'
        })
      }
      await closeApp(n.app)
    }
    for (const dir of new Set(running.map((n) => n.userDataDir))) {
      rmSync(dir, { recursive: true, force: true })
    }
    if (world) await stopWorld(world)
  },
  // eslint-disable-next-line no-empty-pattern
  mail: async ({}, provide) => {
    const stub = await new MailStub().start()
    await provide(stub)
    await stub.stop()
  },
  // eslint-disable-next-line no-empty-pattern
  caldav: async ({}, provide) => {
    const stub = await new CalDavStub().start()
    await provide(stub)
    await stub.stop()
  },
  // eslint-disable-next-line no-empty-pattern
  llm: async ({}, provide) => {
    const stub = await new LlmStub().start()
    await provide(stub)
    await stub.stop()
  }
})

export { expect }

/** Close the app; if it hangs (for example on a pending draft), kill the process. */
async function closeApp(app: ElectronApplication): Promise<void> {
  let proc: ReturnType<ElectronApplication['process']> | undefined
  try {
    proc = app.process()
  } catch {
    return // already closed by the test
  }
  const closed = app.close().then(
    () => true,
    () => true
  )
  const timedOut = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 10_000))
  if (!(await Promise.race([closed, timedOut]))) proc?.kill('SIGKILL')
}
