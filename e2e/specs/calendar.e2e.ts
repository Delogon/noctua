import type { Page } from '@playwright/test'
import { test, expect } from '../support/app'
import { btn, goTo, openSettings } from '../support/ui'
import { DAV_PASS, DAV_USER, type CalDavStub } from '../stubs/caldav'

/** Settings → Calendars → Add calendar, filled in for the CalDAV stub. */
async function addStubCalendar(page: Page, caldav: CalDavStub, password = DAV_PASS): Promise<void> {
  await openSettings(page, 'calendars')
  await btn(page, /add calendar/i).click()
  await page.getByPlaceholder(/name, e.g/i).fill('Stub DAV')
  await page.getByPlaceholder(/server url/i).fill(caldav.davUrl)
  await page.getByPlaceholder(/^username/i).fill(DAV_USER)
  await page.getByPlaceholder(/^password/i).fill(password)
  await btn(page, /^connect$/i).click()
}

test.describe('calendar setup', () => {
  test('mail account template does not use the email address as server', async ({ launchApp }) => {
    const { page } = await launchApp()
    await openSettings(page, 'calendars')
    await btn(page, /add calendar/i).click()
    await page.getByRole('combobox').first().selectOption({ index: 1 })
    // The world's mail server is on 127.0.0.1, so there may be nothing to prefill;
    // what must never happen is the email address landing in the server field
    const server = page.getByPlaceholder(/server url/i)
    await expect(server).not.toHaveValue(/@/)
    await expect(page.getByPlaceholder(/^username/i)).toHaveValue('nora.brandt@acme-corp.example')
  })

  test('connects to a CalDAV server and lists its calendars', async ({ launchApp, caldav }) => {
    const { page } = await launchApp()
    await addStubCalendar(page, caldav)
    await expect(btn(page, /stub work: visible/i)).toBeVisible({ timeout: 20_000 })
    await expect(btn(page, /stub tasks: visible/i)).toBeVisible()
    expect(caldav.requests.some((r) => r.method === 'REPORT')).toBe(true)
    await goTo(page, 'calendar')
    await expect(page.getByRole('checkbox', { name: /stub work — visible/i })).toBeVisible()
  })

  test('wrong CalDAV password is reported and nothing is added', async ({ launchApp, caldav }) => {
    const { page } = await launchApp()
    await addStubCalendar(page, caldav, 'wrong')
    const form = page.locator('form').first()
    await expect(form).toContainText(/401|password|sign.?in|log.?in|credentials/i, {
      timeout: 20_000
    })
    // The app runs in English: the error must not come through in German
    await expect(form).not.toContainText(/fehlgeschlagen|Anmeldung|Passwort/)
    await expect(btn(page, /stub work: visible/i)).toHaveCount(0)
  })

  test('Test checks the connection without adding the account', async ({ launchApp, caldav }) => {
    const { page } = await launchApp()
    await openSettings(page, 'calendars')
    await btn(page, /add calendar/i).click()
    await page.getByPlaceholder(/name, e.g/i).fill('Stub DAV')
    await page.getByPlaceholder(/server url/i).fill(caldav.davUrl)
    await page.getByPlaceholder(/^username/i).fill(DAV_USER)
    await page.getByPlaceholder(/^password/i).fill(DAV_PASS)
    await btn(page, /^test$/i).click()
    await expect.poll(() => caldav.requests.length, { timeout: 15_000 }).toBeGreaterThan(0)
    await expect(btn(page, /stub work: visible/i)).toHaveCount(0)
  })

  test('disconnecting a calendar account removes its calendars', async ({ launchApp, caldav }) => {
    const { page } = await launchApp()
    await addStubCalendar(page, caldav)
    await expect(btn(page, /stub work: visible/i)).toBeVisible({ timeout: 20_000 })
    // Two-step button: the first click arms it, the second disconnects
    await page
      .getByRole('button', { name: /^disconnect$/i })
      .last()
      .click()
    await btn(page, /^yes, disconnect$/i).click()
    await expect(btn(page, /stub work: visible/i)).toHaveCount(0, { timeout: 10_000 })
  })
})

test.describe('calendar view', () => {
  test('d, w and m switch the view; t returns to today', async ({ launchApp }) => {
    const { page } = await launchApp()
    await goTo(page, 'calendar')
    await page.keyboard.press('m')
    await expect(btn(page, /^month/i)).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('d')
    await expect(btn(page, /^day/i)).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('w')
    await expect(btn(page, /^week/i)).toHaveAttribute('aria-pressed', 'true')
    const heading = page.getByText(/\d+ – \d+ \w+ \d{4}/).first()
    const thisWeek = await heading.textContent()
    await btn(page, /^next$/i).click()
    await expect(heading).not.toHaveText(thisWeek ?? '')
    await page.keyboard.press('t')
    await expect(heading).toHaveText(thisWeek ?? '')
  })

  test('hiding a calendar hides its events', async ({ launchApp }) => {
    const { page } = await launchApp()
    await goTo(page, 'calendar')
    await expect(btn(page, /^dentist/i)).toBeVisible()
    await page.getByRole('checkbox', { name: /^personal — visible/i }).click()
    await expect(btn(page, /^dentist/i)).toHaveCount(0)
    await page.getByRole('checkbox', { name: /^personal/i }).click()
    await expect(btn(page, /^dentist/i)).toBeVisible()
  })

  test('opening an event shows its details', async ({ launchApp }) => {
    const { page } = await launchApp()
    await goTo(page, 'calendar')
    await btn(page, /^design review/i).click()
    await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Design review')
    await expect(page.getByRole('textbox', { name: 'Location' })).toHaveValue(/room 2\.04/i)
  })

  test('new event is saved to the CalDAV server', async ({ launchApp, caldav }) => {
    const { page } = await launchApp()
    await addStubCalendar(page, caldav)
    await expect(btn(page, /stub work: visible/i)).toBeVisible({ timeout: 20_000 })
    await goTo(page, 'calendar')
    await page.keyboard.press('n')
    await page.getByPlaceholder('Title').fill('E2E planning session')
    await page.getByRole('combobox', { name: 'Calendar' }).selectOption({ label: 'Stub work' })
    await page.getByRole('textbox', { name: 'Location' }).fill('Room E2E')
    await btn(page, /^save/i).click()
    await expect(btn(page, /^E2E planning session/)).toBeVisible()
    await expect
      .poll(
        () =>
          [...(caldav.fake.calendars.get('work')?.objects.values() ?? [])]
            .map((o) => o.ics)
            .join('\n'),
        {
          timeout: 20_000
        }
      )
      .toContain('SUMMARY:E2E planning session')
  })

  test('editing and deleting an event reaches the server', async ({ launchApp, caldav }) => {
    const { page } = await launchApp()
    await addStubCalendar(page, caldav)
    await expect(btn(page, /stub work: visible/i)).toBeVisible({ timeout: 20_000 })
    await goTo(page, 'calendar')
    await page.keyboard.press('n')
    await page.getByPlaceholder('Title').fill('E2E to change')
    await page.getByRole('combobox', { name: 'Calendar' }).selectOption({ label: 'Stub work' })
    await btn(page, /^save/i).click()
    const work = (): string =>
      [...(caldav.fake.calendars.get('work')?.objects.values() ?? [])].map((o) => o.ics).join('\n')
    await expect.poll(work, { timeout: 20_000 }).toContain('SUMMARY:E2E to change')

    await btn(page, /^E2E to change/).click()
    const title = page.getByPlaceholder('Title')
    if (!(await title.isVisible().catch(() => false))) await btn(page, /^edit/i).click()
    await title.fill('E2E changed')
    await btn(page, /^save/i).click()
    await expect.poll(work, { timeout: 20_000 }).toContain('SUMMARY:E2E changed')

    await btn(page, /^E2E changed/).click()
    await page.keyboard.press('Backspace')
    const confirm = page.getByRole('button', { name: /^delete/i }).last()
    if (await confirm.isVisible().catch(() => false)) await confirm.click()
    await expect(btn(page, /^E2E changed/)).toHaveCount(0)
    await expect.poll(work, { timeout: 20_000 }).not.toContain('E2E changed')
  })

  test('an event created on the server shows up after sync', async ({ launchApp, caldav }) => {
    const { page } = await launchApp()
    await addStubCalendar(page, caldav)
    await expect(btn(page, /stub work: visible/i)).toBeVisible({ timeout: 20_000 })
    const d = new Date()
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
    caldav.fake.put(
      'work',
      'server-made.ics',
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//stub//EN',
        'BEGIN:VEVENT',
        'UID:server-made-1',
        `DTSTAMP:${ymd}T080000Z`,
        `DTSTART:${ymd}T090000Z`,
        `DTEND:${ymd}T093000Z`,
        'SUMMARY:Made on the server',
        'END:VEVENT',
        'END:VCALENDAR',
        ''
      ].join('\r\n')
    )
    await goTo(page, 'calendar')
    await btn(page, /sync now/i).click()
    await expect(btn(page, /^Made on the server/)).toBeVisible({ timeout: 20_000 })
  })
})
