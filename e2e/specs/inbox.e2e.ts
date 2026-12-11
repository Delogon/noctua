import { mkdtempSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '../support/app'
import { btn, goTo, listRow, openThread, setUpSyncedAccount } from '../support/ui'

/** Reading and organising mail. The world profile, with checks on the server where it matters. */

test.describe('reading', () => {
  test('j and k move through the list', async ({ launchApp }) => {
    const { page } = await launchApp()
    const selected = page.locator('.list-row[data-selected="true"]')
    const sender = async (): Promise<string> =>
      (await selected.innerText()).split('\n').find((l) => l.trim().length > 2) ?? ''
    const first = await sender()
    await page.keyboard.press('j')
    await expect.poll(sender).not.toBe(first)
    await page.keyboard.press('k')
    await expect.poll(sender).toBe(first)
  })

  test('remote images stay blocked until allowed', async ({ launchApp }) => {
    const { page } = await launchApp()
    await openThread(page, 'The Weekly Dispatch')
    await expect(page.getByText(/1 remote image blocked/i)).toBeVisible()
    await btn(page, /^show$/i).click()
    await expect(page.getByText(/remote image blocked/i)).toHaveCount(0)
  })

  test('a phishing-looking mail carries a warning', async ({ launchApp }) => {
    const { page } = await launchApp()
    await openThread(page, 'Harbour Savings Service')
    await expect(page.locator('.sheet-card')).toContainText(
      /link|does not match|careful|phishing|suspicious/i
    )
  })

  test('details show the full headers', async ({ launchApp }) => {
    const { page } = await launchApp()
    await openThread(page, 'Jonas Weber')
    await page.locator('.sheet-card').getByText('Details', { exact: true }).first().click()
    await expect(page.locator('.sheet-card')).toContainText(/to|cc|date/i)
    await expect(page.locator('.sheet-card')).toContainText('nora.brandt@acme-corp.example')
  })

  test('an attachment can be saved', async ({ launchApp, mail }) => {
    // Saving downloads the part from the server, so this runs on a synced account
    const { app, page } = await launchApp({ profile: 'fresh' })
    await setUpSyncedAccount(page, mail)
    const out = join(mkdtempSync(join(tmpdir(), 'noctua-e2e-att-')), 'offsite.txt')
    await app.evaluate(({ dialog }, p) => {
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: p
      })) as typeof dialog.showSaveDialog
    }, out)
    await openThread(page, 'Lena Fischer')
    await btn(page, /save attachment offsite\.txt/i).click()
    await expect
      .poll(() => existsSync(out) && readFileSync(out, 'utf8'), { timeout: 10_000 })
      .toBe('pretend photo')
  })

  test('accepting an invitation answers it', async ({ launchApp }) => {
    const { page } = await launchApp()
    await openThread(page, 'Marta Lindqvist')
    await btn(page, /^(accept|yes)/i).click()
    await expect(page.locator('.sheet-card')).toContainText(/accepted|you.re going|going/i)
  })

  test('Sent and Spam folders open', async ({ launchApp }) => {
    const { page } = await launchApp()
    await page.getByRole('button', { name: /^Sent \d+$/ }).click()
    await expect(listRow(page, 'Jonas Weber')).toHaveCount(0)
    await expect(page.locator('.list-row').first()).toBeVisible()
    await page.getByRole('button', { name: /^Spam \d+$/ }).click()
    await expect(page.locator('.list-row')).toHaveCount(0)
    await page.getByRole('button', { name: /^Inbox \d+$/ }).click()
    await expect(listRow(page, 'Jonas Weber')).toBeVisible()
  })
})

test.describe('organising', () => {
  test('archive with e, undo with z', async ({ launchApp }) => {
    const { page } = await launchApp()
    await openThread(page, 'ParcelHub')
    await page.keyboard.press('e')
    await expect(listRow(page, 'ParcelHub')).toHaveCount(0)
    await page.keyboard.press('z')
    await expect(listRow(page, 'ParcelHub')).toBeVisible()
  })

  test('delete with Backspace removes the thread', async ({ launchApp }) => {
    const { page } = await launchApp()
    await openThread(page, 'ParcelHub')
    await page.keyboard.press('Backspace')
    await expect(listRow(page, 'ParcelHub')).toHaveCount(0)
  })

  test('Delete button works as well as the key', async ({ launchApp }) => {
    const { page } = await launchApp()
    await openThread(page, 'CodeForge')
    await btn(page, /^delete/i).click()
    await expect(listRow(page, 'CodeForge')).toHaveCount(0)
  })

  test('u toggles read, s toggles the flag', async ({ launchApp }) => {
    const { page } = await launchApp()
    await openThread(page, 'Jonas Weber')
    await expect(btn(page, /^mark unread/i)).toBeVisible()
    await page.keyboard.press('u')
    await expect(btn(page, /^mark read/i)).toBeVisible()
    const flagged = await btn(page, /^unflag/i).isVisible()
    await page.keyboard.press('s')
    await expect(btn(page, flagged ? /^flag/i : /^unflag/i)).toBeVisible()
  })
})

test.describe('on the server (synced account)', () => {
  test('new mail on the server shows up after "check now"', async ({ launchApp, mail }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await setUpSyncedAccount(page, mail)
    mail.deliver({
      from: 'Priya <priya@stub.test>',
      subject: 'Stub: fresh arrival',
      text: 'Just arrived.'
    })
    await btn(page, /check for new email now/i).click()
    await expect(listRow(page, 'Priya')).toBeVisible({ timeout: 30_000 })
  })

  test('archiving moves the message on the server', async ({ launchApp, mail }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await setUpSyncedAccount(page, mail)
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('e')
    await expect
      .poll(() => mail.mailbox('Archive').map((m) => m.subject), { timeout: 30_000 })
      .toContain('Stub: contract review')
    expect(mail.mailbox('INBOX').map((m) => m.subject)).not.toContain('Stub: contract review')
  })

  test('deleting moves the message to Trash on the server', async ({ launchApp, mail }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await setUpSyncedAccount(page, mail)
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('Backspace')
    await expect
      .poll(() => mail.mailbox('Trash').map((m) => m.subject), { timeout: 30_000 })
      .toContain('Stub: contract review')
  })

  test('opening a mail marks it read on the server', async ({ launchApp, mail }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await setUpSyncedAccount(page, mail)
    await openThread(page, 'Jonas Weber')
    await expect
      .poll(
        () => mail.mailbox('INBOX').find((m) => m.subject === 'Stub: contract review')?.flags ?? [],
        { timeout: 30_000 }
      )
      .toContain('\\Seen')
  })

  test('flagging sets \\Flagged on the server', async ({ launchApp, mail }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await setUpSyncedAccount(page, mail)
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('s')
    await expect
      .poll(
        () => mail.mailbox('INBOX').find((m) => m.subject === 'Stub: contract review')?.flags ?? [],
        { timeout: 30_000 }
      )
      .toContain('\\Flagged')
  })

  test('report junk moves the message to Junk on the server', async ({ launchApp, mail }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await setUpSyncedAccount(page, mail)
    await openThread(page, 'Jonas Weber')
    await btn(page, /^(report )?junk/i).click()
    await expect(listRow(page, 'Jonas Weber')).toHaveCount(0)
    await expect
      .poll(() => mail.mailbox('Junk').map((m) => m.subject), { timeout: 30_000 })
      .toContain('Stub: contract review')
  })

  test('a sent mail lands in the server Sent folder', async ({ launchApp, mail }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await setUpSyncedAccount(page, mail)
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('r')
    await page.keyboard.type('Done, see my comments.')
    await page.keyboard.press('ControlOrMeta+Enter')
    await btn(page, /^send now/i).click()
    await mail.waitForSent()
    await expect
      .poll(() => mail.mailbox('Sent').map((m) => m.subject), { timeout: 30_000 })
      .toContain('Re: Stub: contract review')
  })
})

test.describe('tasks and waiting', () => {
  test('Space marks a task done and the Done filter shows it', async ({ launchApp }) => {
    const { page } = await launchApp()
    await goTo(page, 'tasks')
    const first = page.locator('.list-row').first()
    const title = (await first.innerText()).split('\n')[0]
    await first.click()
    await page.keyboard.press(' ')
    await expect(page.locator('.list-row').filter({ hasText: title })).toHaveCount(0)
    await btn(page, /filter tasks by status/i).click()
    await page.getByRole('checkbox', { name: /^completed/i }).check()
    await expect(page.locator('.list-row').filter({ hasText: title })).toBeVisible()
  })

  test('o opens the mail a task came from', async ({ launchApp }) => {
    const { page } = await launchApp()
    await goTo(page, 'tasks')
    await listRow(page, 'Review Q4 budget draft').click()
    await page.keyboard.press('o')
    await expect(page.locator('.sheet-card')).toContainText(
      'Q4 budget draft: please review by Friday'
    )
  })

  test('waiting view explains itself when empty', async ({ launchApp }) => {
    const { page } = await launchApp()
    await goTo(page, 'waiting')
    await expect(page.locator('main')).toContainText(/nobody owes you a reply/i)
  })
})
