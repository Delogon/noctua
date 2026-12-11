import { test, expect } from '../support/app'

test('the synced world starts with the inbox', async ({ launchApp }) => {
  const { page } = await launchApp()
  await expect(page.locator('.list-row').filter({ hasText: 'Jonas Weber' })).toBeVisible()
})
