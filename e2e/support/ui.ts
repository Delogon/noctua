import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { MAIL_PASS, MAIL_USER, type MailStub } from '../stubs/mail-server'

/**
 * Shared user actions. Locators go by what a person sees (role, label,
 * placeholder, text) so a task breaks when the UI a person relies on breaks,
 * not when a class name changes. Labels are English (the suite runs the app
 * in English unless a task asks for German).
 */

export const btn = (page: Page | Locator, name: RegExp | string): Locator =>
  page.getByRole('button', { name }).first()

/** A row in the middle list (threads, tasks, settings pages). */
export const listRow = (page: Page, text: string | RegExp): Locator =>
  page.locator('.list-row').filter({ hasText: text }).first()

export async function openThread(page: Page, sender: string): Promise<void> {
  await listRow(page, sender).click()
  await expect(page.locator('.sheet-card')).toContainText(sender)
}

export async function goTo(
  page: Page,
  view: 'inbox' | 'waiting' | 'tasks' | 'calendar' | 'settings'
): Promise<void> {
  const names = {
    inbox: /^inbox/i,
    waiting: /^waiting/i,
    tasks: /^tasks/i,
    calendar: /^calendar/i,
    settings: /^settings/i
  }
  await page.getByRole('button', { name: names[view] }).first().click()
}

const SETTINGS_PAGES = {
  accounts: /^Accounts/,
  calendars: /^Calendars & contacts/,
  privacy: /^Privacy & security/,
  encryption: /^Encryption/,
  appearance: /^Appearance/,
  style: /^Style/,
  signature: /^Signature/,
  ai: /^AI/,
  tech: /^Under the hood/
} as const
export type SettingsPage = keyof typeof SETTINGS_PAGES

export async function openSettings(page: Page, section: SettingsPage): Promise<void> {
  await goTo(page, 'settings')
  await page.locator('.list-row').filter({ hasText: SETTINGS_PAGES[section] }).first().click()
}

/** The message editor of the open composer (new mail or reply). */
export const editor = (page: Page): Locator =>
  page.locator('.mail-composer [contenteditable="true"]').first()

export async function newEmail(
  page: Page,
  m: { to?: string[]; subject?: string; body?: string }
): Promise<void> {
  await btn(page, /^new email/i).click()
  const to = page.getByPlaceholder(/name or address/i)
  await expect(to).toBeVisible()
  for (const r of m.to ?? []) {
    await to.fill(r)
    await to.press('Enter')
  }
  if (m.subject !== undefined) await page.getByPlaceholder(/what is it about/i).fill(m.subject)
  if (m.body !== undefined) {
    await editor(page).click()
    await page.keyboard.type(m.body)
  }
}

/** Visible, inside the viewport, and not covered by anything else. */
export async function expectReachable(page: Page, loc: Locator, what: string): Promise<void> {
  await expect(loc, `${what} should be visible`).toBeVisible()
  const vp = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  const inView = async (): Promise<boolean> => {
    const b = await loc.boundingBox()
    return !!b && b.x >= -1 && b.y >= -1 && b.x + b.width <= vp.w + 1 && b.y + b.height <= vp.h + 1
  }
  // Scroll the way a person does, with the mouse wheel over the content. A programmatic
  // scrollIntoView would also move containers with overflow:hidden, which no user can scroll.
  for (let i = 0; i < 20 && !(await inView()); i++) {
    const b = await loc.boundingBox()
    await page.mouse.move(vp.w / 2, vp.h / 2)
    await page.mouse.wheel(0, b && b.y < 0 ? -300 : 300)
    await page.waitForTimeout(100)
  }
  expect(
    await inView(),
    `${what} cannot be scrolled into the ${vp.w}x${vp.h} window: ${JSON.stringify(await loc.boundingBox())}`
  ).toBe(true)
  // Polls so a toast that passes over the element does not count as covering it
  await expect
    .poll(
      () =>
        loc.evaluate((el) => {
          const r = el.getBoundingClientRect()
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          return !!hit && (el === hit || el.contains(hit) || hit.contains(el))
        }),
      { message: `${what} is covered by another element`, timeout: 8_000 }
    )
    .toBe(true)
}

/** No element in the page is wider than the window (horizontal overflow). */
export async function expectNoHorizontalOverflow(page: Page, where: string): Promise<void> {
  const over = await page.evaluate(() => {
    const doc = document.scrollingElement ?? document.documentElement
    return doc.scrollWidth - innerWidth
  })
  expect(over, `${where}: page scrolls sideways by ${over}px`).toBeLessThanOrEqual(1)
}

/** Fills the IMAP form of onboarding step 2 and connects to the mail stub. */
export async function connectImapInOnboarding(
  page: Page,
  mail: MailStub,
  name = 'Stub',
  password = MAIL_PASS
): Promise<void> {
  const imapRow = page
    .locator('div')
    .filter({ hasText: /^I\s*IMAP/ })
    .last()
  await imapRow.getByRole('button', { name: /^connect$/i }).click()
  await page.getByPlaceholder(/^account name/i).fill(name)
  await page.getByPlaceholder(/^address/i).fill(MAIL_USER)
  await page.getByPlaceholder(/^imap host/i).fill('127.0.0.1')
  await page.getByPlaceholder('993').fill(String(mail.imapPort))
  await page.getByPlaceholder(/^password$/i).fill(password)
  await page
    .getByRole('button', { name: /^connect$/i })
    .last()
    .click()
}

/** Settings → Accounts → IMAP: adds an account on the mail stub, SMTP included. */
export async function addImapAccountInSettings(
  page: Page,
  mail: MailStub,
  name = 'Stub'
): Promise<void> {
  await openSettings(page, 'accounts')
  await btn(page, /IMAP$/).click()
  await page.getByPlaceholder(/^account name/i).fill(name)
  await page.getByPlaceholder(/^address/i).fill(MAIL_USER)
  await page.getByPlaceholder(/^imap host/i).fill('127.0.0.1')
  await page.getByPlaceholder('993').fill(String(mail.imapPort))
  await page.getByPlaceholder(/^smtp host/i).fill('127.0.0.1')
  await page.getByPlaceholder('587').fill(String(mail.smtpPort))
  await page.getByPlaceholder(/^password$/i).fill(MAIL_PASS)
  await page
    .getByRole('button', { name: /^connect$/i })
    .last()
    .click()
  await expect(page.getByText(MAIL_USER).first()).toBeVisible({ timeout: 30_000 })
}

/**
 * Fires the application menu item with this accelerator (e.g. 'Cmd+N').
 * Native menu accelerators do not see synthetic key presses, so this is how
 * a task "presses" a shortcut that only lives in the menu bar.
 */
export async function menuShortcut(app: ElectronApplication, accelerator: string): Promise<void> {
  const found = await app.evaluate(({ Menu }, acc) => {
    const walk = (menu: Electron.Menu): boolean => {
      for (const item of menu.items) {
        if (item.accelerator === acc) {
          item.click()
          return true
        }
        if (item.submenu && walk(item.submenu)) return true
      }
      return false
    }
    const menu = Menu.getApplicationMenu()
    return menu ? walk(menu) : false
  }, accelerator)
  expect(found, `menu item with accelerator ${accelerator}`).toBe(true)
}

/**
 * An app with a real, synced account: empty profile, onboarding skipped, then
 * the account added in Settings (which, unlike onboarding, takes an SMTP port)
 * against the mail stub.
 */
export async function setUpSyncedAccount(page: Page, mail: MailStub): Promise<void> {
  await btn(page, /skip for now/i).click()
  await addImapAccountInSettings(page, mail)
  await goTo(page, 'inbox')
  await expect(listRow(page, 'Jonas Weber')).toBeVisible({ timeout: 30_000 })
}
