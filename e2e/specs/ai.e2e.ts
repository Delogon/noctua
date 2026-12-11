import { test, expect } from '../support/app'
import { btn, editor, newEmail, openSettings, openThread } from '../support/ui'
import { STUB_TEXT } from '../stubs/llm'

/**
 * AI features under each provider setup. The model is the LLM stub, so a
 * task can check both what the app shows and which provider it asked.
 */

const OPENROUTER_KEY_HINT = /openrouter/i

test.describe('style relearning', () => {
  test('with Ollama for writing it learns from Ollama', async ({ launchApp, llm }) => {
    const { page } = await launchApp({ ai: 'ollama', aiUrl: llm.baseUrl })
    await openSettings(page, 'style')
    await btn(page, /^retrain$/i).click()
    await expect.poll(() => llm.chats().length, { timeout: 20_000 }).toBeGreaterThan(0)
    expect(llm.chats()[0].model).toBe('stub-chat:8b')
    await page.waitForTimeout(1500)
    await expect(page.locator('main')).not.toContainText(OPENROUTER_KEY_HINT)
  })

  test('with Ollama failing it does not blame a missing OpenRouter key', async ({
    launchApp,
    llm
  }) => {
    llm.failWith = 500
    const { page } = await launchApp({ ai: 'ollama', aiUrl: llm.baseUrl })
    await openSettings(page, 'style')
    await btn(page, /^retrain$/i).click()
    await page.waitForTimeout(4000)
    await expect(page.locator('main')).not.toContainText(OPENROUTER_KEY_HINT)
  })

  test('with OpenRouter and no key it says the key is missing', async ({ launchApp }) => {
    const { page } = await launchApp({ ai: 'openrouter-nokey' })
    await openSettings(page, 'style')
    await btn(page, /^retrain$/i).click()
    await expect(page.locator('main')).toContainText(/openrouter.*no key|no key.*openrouter/i)
  })

  test('without any AI it explains what to set up', async ({ launchApp }) => {
    const { page } = await launchApp({ ai: 'none' })
    await openSettings(page, 'style')
    await btn(page, /^retrain$/i).click()
    await expect(page.locator('main')).toContainText(/settings → ai|pick|choose|set up/i)
  })
})

test.describe('writing with the owl', () => {
  test('reply: the owl turns notes into a reply with the writing model', async ({
    launchApp,
    llm
  }) => {
    const { page } = await launchApp({ ai: 'ollama', aiUrl: llm.baseUrl })
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('r')
    await page.keyboard.type('yes, thursday')
    await btn(page, /^let the owl write it/i).click()
    await expect(editor(page)).toContainText(STUB_TEXT, { timeout: 20_000 })
    const req = llm.chats().find((r) => r.messages.some((m) => m.content.includes('yes, thursday')))
    expect(req, 'a drafting request carried the notes').toBeTruthy()
    expect(req!.model).toBe('stub-chat:8b')
  })

  test('new email: ⌘J drafts from notes', async ({ launchApp, llm }) => {
    const { page } = await launchApp({ ai: 'ollama', aiUrl: llm.baseUrl })
    await newEmail(page, { to: ['jonas.weber@acme-corp.example'], subject: 'Lunch' })
    await editor(page).click()
    await page.keyboard.type('ask jonas for lunch friday')
    await page.keyboard.press('ControlOrMeta+j')
    await expect(editor(page)).toContainText(STUB_TEXT, { timeout: 20_000 })
  })

  test('a failing model leaves the notes in place and says so', async ({ launchApp, llm }) => {
    llm.failWith = 500
    const { page } = await launchApp({ ai: 'ollama', aiUrl: llm.baseUrl })
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('r')
    await page.keyboard.type('my notes stay')
    await btn(page, /^let the owl write it/i).click()
    await expect(page.locator('.toast-host, .mail-composer')).toContainText(
      /couldn.t|fail|error|not reachable|try again/i,
      { timeout: 20_000 }
    )
    await expect(editor(page)).toContainText('my notes stay')
  })

  test('OpenRouter without a key: writing explains instead of failing silently', async ({
    launchApp
  }) => {
    const { page } = await launchApp({ ai: 'openrouter-nokey' })
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('r')
    await page.keyboard.type('notes')
    const write = btn(page, /let the owl write it|owl/i)
    if (await write.isEnabled()) await write.click()
    await expect(page.locator('.toast-host, .mail-composer')).toContainText(/openrouter|no key/i)
  })

  test('Local only blocks an external writing provider and says why', async ({
    launchApp,
    llm
  }) => {
    const { page } = await launchApp({ ai: 'custom', aiUrl: llm.baseUrl, localOnly: true })
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('r')
    await page.keyboard.type('notes')
    const write = btn(page, /let the owl write it/i)
    if (await write.isEnabled()) await write.click()
    await expect(page.locator('.toast-host, .mail-composer')).toContainText(/local only/i, {
      timeout: 15_000
    })
    expect(llm.chats(), 'no request may leave the machine under Local only').toHaveLength(0)
  })

  test('a custom cloud provider sends its API key', async ({ launchApp, llm }) => {
    const { page } = await launchApp({ ai: 'custom', aiUrl: llm.baseUrl })
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('r')
    await page.keyboard.type('ok')
    await btn(page, /^let the owl write it/i).click()
    await expect(editor(page)).toContainText(STUB_TEXT, { timeout: 20_000 })
    expect(llm.chats().at(-1)!.auth).toBe('Bearer stub-cloud-key')
  })
})

test.describe('asking the owl', () => {
  test('search finds a mail by word', async ({ launchApp }) => {
    const { page } = await launchApp()
    await page.keyboard.press('/')
    await page.keyboard.type('budget')
    await expect(btn(page, /Q4 budget draft/)).toBeVisible()
    await btn(page, /Q4 budget draft/).click()
    await expect(page.locator('.sheet-card')).toContainText('Q4 budget')
  })

  test('a question gets an answer from the model', async ({ launchApp, llm }) => {
    llm.reply = (r) => (r.json ? '{}' : 'The budget is due Friday noon.')
    const { page } = await launchApp({ ai: 'ollama', aiUrl: llm.baseUrl })
    await page.keyboard.press('/')
    await page.keyboard.type('when is the budget due?')
    await page.keyboard.press('Enter')
    await expect(page.locator('main')).toContainText('The budget is due Friday noon.', {
      timeout: 30_000
    })
  })

  test("summarize thread (S) shows the owl's gist", async ({ launchApp }) => {
    const { page } = await launchApp()
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('Shift+S')
    await expect(page.locator('.toast-host')).toContainText(
      'Jonas needs your review of the Q4 budget draft by Friday noon.'
    )
  })
})

test.describe('AI settings', () => {
  test('adding an OpenAI-compatible provider lists its models', async ({ launchApp, llm }) => {
    const { page } = await launchApp({ ai: 'none' })
    await openSettings(page, 'ai')
    await btn(page, /add provider/i).click()
    await page.getByPlaceholder('Ollama').fill('Stub server')
    await page.getByPlaceholder('http://localhost:11434/v1').fill(llm.baseUrl)
    await btn(page, /^test connection$/i).click()
    await expect(page.locator('main')).toContainText(/2 models|stub-chat:8b/, { timeout: 15_000 })
    await btn(page, /^save$/i).click()
    await expect(
      page.getByRole('combobox').filter({ hasText: 'Stub server' }).first()
    ).toBeAttached()
  })

  test('the AI page summary names the configured models', async ({ launchApp, llm }) => {
    const { page } = await launchApp({ ai: 'ollama', aiUrl: llm.baseUrl })
    await openSettings(page, 'ai')
    await expect(page.locator('.list-row').filter({ hasText: /^AI/ })).toContainText('stub-chat:8b')
  })
})
