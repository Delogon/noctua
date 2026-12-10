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
import { MailStub } from '../stubs/mail-server'
import { CalDavStub } from '../stubs/caldav'
import { LlmStub } from '../stubs/llm'

/**
 * Launches the built app (out/) in dev mode with a throwaway profile, one app
 * per test. `profile`:
 *   demo        the demo seed (NOCTUA_DEMO_SEED): one IMAP account with
 *               mail, calendars, tasks, contacts; no sync, no AI queue
 *   onboarding  the demo seed with onboarding left open at step 2
 *   fresh       an empty profile: onboarding from step 1, real sync
 */

export const ROOT = resolve(__dirname, '../..')
const nodeRequire = createRequire(__filename)

export type AiSetup = 'default' | 'none' | 'ollama' | 'openrouter-nokey' | 'custom'

export interface LaunchOptions {
  profile?: 'demo' | 'onboarding' | 'fresh'
  width?: number
  height?: number
  lang?: 'en' | 'de'
  /** demo profile: send the demo account's mail to this stub */
  smtp?: MailStub
  /** demo profile: which AI providers to seed */
  ai?: AiSetup
  aiUrl?: string
  localOnly?: boolean
  /** renderer settings applied before the test starts (window reloads once) */
  settings?: Record<string, string>
  /** start again on the profile of an earlier launch (close that app first) */
  userDataDir?: string
  /** skip the "app is ready" wait, e.g. when the app starts locked */
  noWait?: boolean
}

export interface Noctua {
  app: ElectronApplication
  page: Page
  userDataDir: string
  logs: string[]
}

function electronPath(): string {
  // scripts/e2e.mjs points this at the branded dev app on macOS
  return process.env.NOCTUA_E2E_ELECTRON || (nodeRequire('electron') as unknown as string)
}

export async function launch(opts: LaunchOptions = {}): Promise<Noctua> {
  const userDataDir = opts.userDataDir ?? mkdtempSync(join(tmpdir(), 'noctua-e2e-'))
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  delete env.NODE_OPTIONS
  delete env.ELECTRON_RUN_AS_NODE
  Object.assign(env, {
    TZ: 'Europe/Berlin',
    NOCTUA_DEV: '1',
    NOCTUA_DEMO_LANG: opts.lang ?? 'en',
    NOCTUA_DEMO_LOCAL_ONLY: opts.localOnly ? '1' : '0',
    NOCTUA_DEMO_AI: opts.ai ?? 'default'
  })
  const profile = opts.profile ?? 'demo'
  if (profile !== 'fresh') env.NOCTUA_DEMO_SEED = '1'
  if (profile === 'onboarding') env.NOCTUA_DEMO_ONBOARDING = '1'
  if (opts.smtp) env.NOCTUA_DEMO_SMTP = `127.0.0.1:${opts.smtp.smtpPort}`
  if (opts.aiUrl) env.NOCTUA_DEMO_AI_URL = opts.aiUrl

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
  // The demo seed sets the language; a fresh profile starts in German
  const settings =
    profile === 'fresh' ? { 'ui.language': opts.lang ?? 'en', ...opts.settings } : opts.settings
  if (settings) {
    for (const [key, value] of Object.entries(settings)) await setSetting(page, key, value)
    await page.reload()
    await page.waitForLoadState('domcontentloaded')
  }
  if (!opts.noWait) await waitUntilReady(page, profile)
  return { app, page, userDataDir, logs }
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

async function waitUntilReady(page: Page, profile: string): Promise<void> {
  if (profile === 'demo') {
    // Wait for the message list only, so this works in every UI language.
    await expect(page.locator('.list-row').first()).toBeVisible({ timeout: 30_000 })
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
    await provide(async (opts) => {
      const n = await launch(opts)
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
