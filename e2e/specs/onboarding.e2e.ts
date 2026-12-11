import { test, expect } from '../support/app'
import type { Locator, Page } from '@playwright/test'
import { btn, connectImapInOnboarding, expectReachable, listRow } from '../support/ui'

/** Step 3's primary action: "Train my voice" with a model, "Continue" when skipping. */
const step3Action = (page: Page): Locator => btn(page, /^(train my voice|continue)/i)

/**
 * Onboarding from an empty profile against the IMAP and model stubs:
 * welcome → connect → AI → training → inbox.
 */

test.describe('onboarding', () => {
  test('welcome offers connect and skip', async ({ launchApp }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await expect(page.getByText(/with an owl on your shoulder/i)).toBeVisible()
    await expectReachable(page, btn(page, /connect an email account/i), 'connect button')
    await expectReachable(page, btn(page, /skip for now/i), 'skip link')
  })

  test('Enter on the welcome step moves to step 2', async ({ launchApp }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await page.keyboard.press('Enter')
    await expect(page.getByText(/step 2 of 4/i)).toBeVisible()
  })

  test('IMAP form without an account name asks for one', async ({ launchApp, mail }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await btn(page, /connect an email account/i).click()
    await connectImapInOnboarding(page, mail, '')
    await expect(page.locator('.toast-host')).toContainText(/name/i)
    await expect(btn(page, /^connected$/i)).toHaveCount(0)
  })

  test('wrong IMAP password shows an error and connects nothing', async ({ launchApp, mail }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await btn(page, /connect an email account/i).click()
    await connectImapInOnboarding(page, mail, 'Stub', 'wrong-password')
    // A person needs to learn that the password is wrong, not a protocol error
    await expect(page.locator('.toast-host')).toContainText(/password|log.?in|sign.?in/i, {
      timeout: 20_000
    })
    await expect(btn(page, /^connected$/i)).toHaveCount(0)
  })

  test('IMAP account connects and counts its mail', async ({ launchApp, mail }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await btn(page, /connect an email account/i).click()
    await connectImapInOnboarding(page, mail)
    await expect(btn(page, /^connected$/i)).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(/2 emails/)).toBeVisible({ timeout: 30_000 })
  })

  test('continue without an account is refused', async ({ launchApp }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await btn(page, /connect an email account/i).click()
    await btn(page, /^continue/i).click()
    await expect(page.getByText(/connect at least one address/i)).toBeVisible()
    await expect(page.getByText(/step 2 of 4/i)).toBeVisible()
  })

  test('full run with a local model ends in the synced inbox', async ({ launchApp, mail, llm }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await btn(page, /connect an email account/i).click()
    await connectImapInOnboarding(page, mail)
    await expect(btn(page, /^connected$/i)).toBeVisible({ timeout: 30_000 })
    await btn(page, /^continue/i).click()

    await expect(page.getByText(/where should the ai run/i)).toBeVisible()
    await page.getByPlaceholder(/11434/).fill(llm.baseUrl)
    await btn(page, /^test$/i).click()
    await expect(page.getByText(/connected — 2 models/)).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('combobox').last()).toHaveValue('stub-chat:8b')
    await expectReachable(page, step3Action(page), 'step 3 action')
    await step3Action(page).click()

    await expect(page.getByText(/step 4 of 4/i)).toBeVisible()
    const finish = page.getByRole('button', { name: /continue|finish|open|start|inbox/i }).last()
    await expectReachable(page, finish, 'step 4 action')
    await finish.click()

    await expect(listRow(page, 'Jonas Weber')).toBeVisible({ timeout: 30_000 })
    await expect(listRow(page, 'Lena Fischer')).toBeVisible()
  })

  test('skipping AI still finishes onboarding', async ({ launchApp, mail }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await btn(page, /connect an email account/i).click()
    await connectImapInOnboarding(page, mail)
    await expect(btn(page, /^connected$/i)).toBeVisible({ timeout: 30_000 })
    await btn(page, /^continue/i).click()
    await page.getByRole('radio', { name: /^skip/i }).click()
    await step3Action(page).click()
    await expect(page.getByText(/step 4 of 4/i)).toBeVisible()
    await page
      .getByRole('button', { name: /continue|finish|open|start|inbox/i })
      .last()
      .click()
    await expect(listRow(page, 'Jonas Weber')).toBeVisible({ timeout: 30_000 })
  })

  test('cloud choice without a key cannot continue silently', async ({ launchApp, mail }) => {
    const { page } = await launchApp({ profile: 'fresh' })
    await btn(page, /connect an email account/i).click()
    await connectImapInOnboarding(page, mail)
    await expect(btn(page, /^connected$/i)).toBeVisible({ timeout: 30_000 })
    await btn(page, /^continue/i).click()
    await page.getByRole('radio', { name: /^cloud provider/i }).click()
    await step3Action(page).click({ force: true })
    await expect(page.getByText(/step 3 of 4/i)).toBeVisible()
    await expect(page.getByText(/step 4 of 4/i)).toHaveCount(0)
  })
})

for (const [w, h] of [
  [1280, 720],
  [1180, 740],
  [1440, 900]
] as const) {
  for (const textSize of ['default', 'larger'] as const) {
    test(`onboarding actions stay reachable at ${w}x${h}, text ${textSize}`, async ({
      launchApp,
      mail,
      llm
    }) => {
      const { page } = await launchApp({
        profile: 'fresh',
        width: w,
        height: h,
        settings: { 'ui.textSize': textSize }
      })
      await expectReachable(page, btn(page, /connect an email account/i), 'step 1 action')
      await btn(page, /connect an email account/i).click()
      await connectImapInOnboarding(page, mail)
      await expect(btn(page, /^connected$/i)).toBeVisible({ timeout: 30_000 })
      await expectReachable(page, btn(page, /^continue/i), 'step 2 continue')
      await btn(page, /^continue/i).click()
      // Step 3 grows once a server is found and tested: this is where the button used to fall off
      await page.getByPlaceholder(/11434/).fill(llm.baseUrl)
      await btn(page, /^test$/i).click()
      await expect(page.getByText(/connected — 2 models/)).toBeVisible({ timeout: 15_000 })
      await expectReachable(page, step3Action(page), 'step 3 action')
      await step3Action(page).click()
      await expect(page.getByText(/step 4 of 4/i)).toBeVisible()
      await expectReachable(
        page,
        page.getByRole('button', { name: /continue|finish|open|start|inbox/i }).last(),
        'step 4 action'
      )
    })
  }
}
