import type { Page } from '@playwright/test'
import { test, expect } from '../support/app'
import { btn, listRow, openSettings } from '../support/ui'

const PASSWORD = 'e2e-lock-pass'

async function turnOnLock(page: Page, password = PASSWORD, repeat = password): Promise<void> {
  await openSettings(page, 'privacy')
  await btn(page, /lock with a password/i).click()
  await page.getByPlaceholder('Unlock password').fill(password)
  await page.getByPlaceholder('Repeat password').fill(repeat)
  await btn(page, /^turn on$/i).click()
  // Saving hashes the password asynchronously; wait until the settings show the lock as on
  if (password === repeat && password.length >= 6) {
    await expect(page.getByText(/change password/i)).toBeVisible()
  }
}

const lockScreen = (page: Page): ReturnType<Page['getByText']> => page.getByText('Noctua is locked')

test.describe('app lock', () => {
  test('locks at the next start and opens with the password', async ({ launchApp }) => {
    const first = await launchApp()
    await turnOnLock(first.page)
    await expect(first.page.locator('main')).not.toContainText(/at least 6/i)
    await first.app.close()

    const { page } = await launchApp({ userDataDir: first.userDataDir, noWait: true })
    await expect(lockScreen(page)).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('body')).not.toContainText('Jonas Weber')
    await page.locator('#app-lock-password').fill(PASSWORD)
    await btn(page, /^unlock$/i).click()
    await expect(listRow(page, 'Jonas Weber')).toBeVisible({ timeout: 30_000 })
  })

  test('a wrong password keeps it locked', async ({ launchApp }) => {
    const first = await launchApp()
    await turnOnLock(first.page)
    await first.app.close()
    const { page } = await launchApp({ userDataDir: first.userDataDir, noWait: true })
    await page.locator('#app-lock-password').fill('not-the-password')
    await btn(page, /^unlock$/i).click()
    await expect(page.getByText(/wrong password/i)).toBeVisible()
    await expect(lockScreen(page)).toBeVisible()
  })

  test('locks when the computer locks', async ({ launchApp }) => {
    const { app, page } = await launchApp()
    await turnOnLock(page)
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('lock-screen'))
    await expect(lockScreen(page)).toBeVisible()
    await expect(page.locator('body')).not.toContainText('Q4 budget')
  })

  test('mismatched passwords are refused', async ({ launchApp }) => {
    const { page } = await launchApp()
    await turnOnLock(page, PASSWORD, 'something-else')
    await expect(page.getByRole('alert')).toContainText(/differ|match/i)
  })

  test('a too short password is refused', async ({ launchApp }) => {
    const { page } = await launchApp()
    await turnOnLock(page, 'abc')
    await expect(page.getByRole('alert')).toContainText(/6 characters|too short/i)
  })
})
