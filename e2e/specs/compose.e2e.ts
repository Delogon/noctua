import { test, expect } from '../support/app'
import {
  btn,
  editor,
  listRow,
  menuShortcut,
  newEmail,
  openThread,
  setUpSyncedAccount
} from '../support/ui'

/**
 * Writing and sending: every mail goes through the undo window and then to
 * the SMTP stub, where the test reads what actually left the app.
 */

const JONAS = 'jonas.weber@acme-corp.example'

test.describe('new email', () => {
  test('sends to, subject and body as typed', async ({ launchApp }) => {
    const { page, world } = await launchApp()
    const mail = world.mail
    await newEmail(page, { to: [JONAS], subject: 'E2E lunch', body: 'Lunch on Friday at 12?' })
    await btn(page, /^send email/i).click()
    await btn(page, /^send now/i).click()
    const sent = await mail.waitForSent((m) => m.parsed.subject === 'E2E lunch')
    expect(sent.envelope.to).toEqual([JONAS])
    expect(sent.envelope.from).toBe('nora.brandt@acme-corp.example')
    expect(sent.parsed.text).toContain('Lunch on Friday at 12?')
  })

  test('undo brings the mail back and nothing is sent', async ({ launchApp }) => {
    const { page, world } = await launchApp()
    const mail = world.mail
    await newEmail(page, { to: [JONAS], subject: 'E2E undo me', body: 'Second thoughts' })
    await btn(page, /^send email/i).click()
    await btn(page, /^undo/i).click()
    await expect(page.getByPlaceholder(/what is it about/i)).toHaveValue('E2E undo me')
    await expect(editor(page)).toContainText('Second thoughts')
    await page.waitForTimeout(2000)
    expect(mail.sent).toHaveLength(0)
  })

  test('keyboard only: ⌘N, Tab to subject and body, ⌘↵ sends', async ({ launchApp }) => {
    const { app, page, world } = await launchApp()
    const mail = world.mail
    await menuShortcut(app, 'Cmd+N')
    await expect(page.getByPlaceholder(/name or address/i)).toBeFocused()
    await page.keyboard.type(JONAS)
    await page.keyboard.press('Enter')
    let tabs = 0
    while (
      tabs < 6 &&
      !(await page
        .getByPlaceholder(/what is it about/i)
        .evaluate((e) => e === document.activeElement))
    ) {
      await page.keyboard.press('Tab')
      tabs++
    }
    expect(tabs, 'Tab presses from recipient to subject').toBeLessThanOrEqual(2)
    await page.keyboard.type('E2E keyboard')
    await page.keyboard.press('Tab')
    await expect(editor(page)).toBeFocused()
    await page.keyboard.type('Typed without a mouse')
    await page.keyboard.press('ControlOrMeta+Enter')
    await btn(page, /^send now/i).click()
    const sent = await mail.waitForSent((m) => m.parsed.subject === 'E2E keyboard')
    expect(sent.parsed.text).toContain('Typed without a mouse')
  })

  test('CC and BCC reach the envelope, BCC stays out of the headers', async ({ launchApp }) => {
    const { page, world } = await launchApp()
    const mail = world.mail
    await newEmail(page, { to: [JONAS] })
    await btn(page, /^(\+ ?cc|add cc)/i).click()
    // The CC field takes focus when it opens
    await page.keyboard.type('lena.fischer@acme-corp.example')
    await page.keyboard.press('Enter')
    await btn(page, /^(\+ ?bcc|add bcc)/i).click()
    await page.keyboard.type('boss@acme-corp.example')
    await page.keyboard.press('Enter')
    await page.getByPlaceholder(/what is it about/i).fill('E2E copies')
    await editor(page).click()
    await page.keyboard.type('With copies')
    await btn(page, /^send email/i).click()
    await btn(page, /^send now/i).click()
    const sent = await mail.waitForSent((m) => m.parsed.subject === 'E2E copies')
    expect(sent.envelope.to.sort()).toEqual(
      [JONAS, 'boss@acme-corp.example', 'lena.fischer@acme-corp.example'].sort()
    )
    expect(sent.parsed.cc?.map((a) => a.address)).toEqual(['lena.fischer@acme-corp.example'])
    expect(sent.raw).not.toMatch(/^bcc:/im)
  })

  test('attached file arrives as an attachment', async ({ launchApp }) => {
    const { page, world } = await launchApp()
    const mail = world.mail
    await newEmail(page, { to: [JONAS], subject: 'E2E attachment', body: 'See attached' })
    await page.locator('.mail-composer input[type=file]').setInputFiles({
      name: 'agenda.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('1. budget\n2. offsite\n')
    })
    await expect(page.locator('.mail-composer')).toContainText('agenda.txt')
    await btn(page, /^send email/i).click()
    await btn(page, /^send now/i).click()
    const sent = await mail.waitForSent((m) => m.parsed.subject === 'E2E attachment')
    const att = sent.parsed.attachments.find((a) => a.filename === 'agenda.txt')
    expect(att, 'agenda.txt attached').toBeTruthy()
    expect(Buffer.from(att!.content as ArrayBuffer).toString()).toContain('2. offsite')
  })

  test('removing an attachment before sending drops it', async ({ launchApp }) => {
    const { page, world } = await launchApp()
    const mail = world.mail
    await newEmail(page, { to: [JONAS], subject: 'E2E no attachment', body: 'Plain note' })
    await page.locator('.mail-composer input[type=file]').setInputFiles({
      name: 'drop-me.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('x')
    })
    await btn(page, 'Remove drop-me.txt').click()
    await expect(page.locator('.mail-composer')).not.toContainText('drop-me.txt')
    await btn(page, /^send email/i).click()
    await btn(page, /^send now/i).click()
    const sent = await mail.waitForSent((m) => m.parsed.subject === 'E2E no attachment')
    expect(sent.parsed.attachments).toHaveLength(0)
  })

  test('mentioning an attachment without one asks before sending', async ({ launchApp }) => {
    const { page, world } = await launchApp()
    const mail = world.mail
    await newEmail(page, {
      to: [JONAS],
      subject: 'E2E forgot',
      body: 'Please find the report attached.'
    })
    await btn(page, /^send email/i).click()
    await expect(page.getByRole('alert')).toContainText(/mentions an attachment/i)
    await btn(page, /^send anyway/i).click()
    await btn(page, /^send now/i).click()
    await mail.waitForSent((m) => m.parsed.subject === 'E2E forgot')
  })

  test('an invalid recipient is flagged before sending', async ({ launchApp }) => {
    const { page, world } = await launchApp()
    const mail = world.mail
    await newEmail(page, { to: ['not-an-address'], subject: 'E2E invalid', body: 'x' })
    const send = btn(page, /^send email/i)
    await expect(send).toBeDisabled()
    // A disabled Send needs a reason a person can see
    await expect(page.locator('.mail-composer').first()).toContainText(
      /not a valid|invalid|check the address|valid (email )?address/i
    )
    expect(mail.sent).toHaveLength(0)
  })

  test('the formatting toolbar sends bold text as HTML', async ({ launchApp }) => {
    const { page, world } = await launchApp()
    const mail = world.mail
    await newEmail(page, { to: [JONAS], subject: 'E2E bold' })
    await editor(page).click()
    await page.keyboard.type('plain and important')
    for (let i = 0; i < 'important'.length; i++) await page.keyboard.press('Shift+ArrowLeft')
    await btn(page, /^format$/i).click()
    await btn(page, /^bold$/i).click()
    await expect(editor(page).locator('b, strong')).toHaveText('important')
    await btn(page, /^send email/i).click()
    await btn(page, /^send now/i).click()
    const sent = await mail.waitForSent((m) => m.parsed.subject === 'E2E bold')
    expect(sent.parsed.html ?? '').toMatch(/<(b|strong)>important<\/(b|strong)>/)
    expect(sent.parsed.text).toContain('plain and important')
  })

  test('closing a new email keeps it as a draft', async ({ launchApp }) => {
    const { page } = await launchApp()
    await newEmail(page, { to: [JONAS], subject: 'E2E draft kept', body: 'Half written' })
    await page.waitForTimeout(1500)
    await page.keyboard.press('Escape')
    await page.keyboard.press('ControlOrMeta+1')
    await btn(page, /^new email/i).click()
    await expect(page.getByPlaceholder(/what is it about/i)).toHaveValue('E2E draft kept')
  })
})

test.describe('reply and forward', () => {
  test('reply goes to the sender with Re: and threading headers', async ({ launchApp }) => {
    const { page, world } = await launchApp()
    const mail = world.mail
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('r')
    await expect(editor(page)).toBeFocused()
    await page.keyboard.type('Thanks, I will review it by Thursday.')
    await page.keyboard.press('ControlOrMeta+Enter')
    await btn(page, /^send now/i).click()
    const sent = await mail.waitForSent((m) => /^Re: /i.test(m.parsed.subject ?? ''))
    expect(sent.envelope.to).toEqual([JONAS])
    expect(sent.parsed.inReplyTo).toBeTruthy()
    expect(sent.parsed.text).toContain('review it by Thursday')
  })

  test('reply all keeps everyone except me', async ({ launchApp }) => {
    const { page, world } = await launchApp()
    const mail = world.mail
    await openThread(page, 'Nora Brandt')
    const others = await page.evaluate(() => {
      const text = document.querySelector('.sheet-card')?.textContent ?? ''
      return [...new Set(text.match(/[\w.+-]+@[\w.-]+\.\w+/g) ?? [])]
    })
    await page.keyboard.press('a')
    await page.keyboard.type('Works for me.')
    await page.keyboard.press('ControlOrMeta+Enter')
    await btn(page, /^send now/i).click()
    const sent = await mail.waitForSent((m) => /^Re: /i.test(m.parsed.subject ?? ''))
    expect(sent.envelope.to).not.toContain('nora.brandt@acme-corp.example')
    expect(sent.envelope.to.length).toBeGreaterThan(1)
    for (const a of sent.envelope.to) expect(others).toContain(a)
  })

  test('reply subject can be changed', async ({ launchApp }) => {
    const { page, world } = await launchApp()
    const mail = world.mail
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('r')
    await page.keyboard.type('New topic')
    await page
      .getByText(/^Re: Q4 budget draft/)
      .first()
      .click()
    const subject = page.getByRole('textbox', { name: 'Subject' })
    await subject.fill('E2E different subject')
    await btn(page, /^send reply/i).click()
    await btn(page, /^send now/i).click()
    const sent = await mail.waitForSent()
    expect(sent.parsed.subject).toBe('E2E different subject')
  })

  test('forward keeps the attachment and quotes the original', async ({ launchApp, mail }) => {
    // Forwarding re-reads the original from the server, so this runs on a synced account
    const { page } = await launchApp({ profile: 'fresh' })
    await setUpSyncedAccount(page, mail)
    await listRow(page, 'Lena Fischer').click()
    await expect(page.getByText('offsite.txt').first()).toBeVisible()
    await btn(page, /^forward/i).click()
    const to = page.getByPlaceholder(/name or address/i)
    await expect(to).toBeVisible()
    await to.fill('jonas@stub.test')
    await to.press('Enter')
    await expect(page.getByPlaceholder(/what is it about/i)).toHaveValue(/^(Fwd|Fw|WG):/i)
    await expect(page.locator('.mail-composer')).toContainText('offsite.txt')
    await btn(page, /^send email/i).click()
    await btn(page, /^send now/i).click()
    const sent = await mail.waitForSent((m) => /^(Fwd|Fw|WG):/i.test(m.parsed.subject ?? ''))
    expect(sent.envelope.to).toEqual(['jonas@stub.test'])
    expect(sent.parsed.attachments.map((a) => a.filename)).toContain('offsite.txt')
    expect(sent.parsed.text ?? '').toContain('photos from the offsite')
  })

  test('forward keeps the PDF of the original', async ({ launchApp }) => {
    const { page, world } = await launchApp()
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('f')
    const to = page.getByPlaceholder(/name or address/i)
    await to.fill('lena.fischer@acme-corp.example')
    await to.press('Enter')
    await btn(page, /^send email/i).click()
    await btn(page, /^send now/i).click()
    const sent = await world.mail.waitForSent((m) => /^(Fwd|Fw|WG):/i.test(m.parsed.subject ?? ''))
    expect(sent.parsed.attachments.map((a) => a.filename)).toContain('Q4-budget-draft.pdf')
  })

  test('forward while the mail server is unreachable says why, in English', async ({
    launchApp
  }) => {
    const { page, world } = await launchApp()
    await openThread(page, 'Jonas Weber')
    await world.mail.stopImap()
    await page.keyboard.press('f')
    const to = page.getByPlaceholder(/name or address/i)
    await to.fill('lena.fischer@acme-corp.example')
    await to.press('Enter')
    await btn(page, /^send email/i).click()
    const composer = page.locator('.mail-composer, .toast-host')
    await expect(composer).toContainText(/offline|unreachable|could not|can't|cannot/i, {
      timeout: 30_000
    })
    await expect(composer).not.toContainText(/nicht|abrufbar|Konto/)
  })

  test('discarding a reply closes the composer', async ({ launchApp }) => {
    const { page } = await launchApp()
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('r')
    await page.keyboard.type('never mind')
    await btn(page, /^discard|^close/i).click()
    await expect(page.locator('.mail-composer')).toHaveCount(0)
  })

  test('Esc leaves the reply editor without losing the text', async ({ launchApp }) => {
    const { page } = await launchApp()
    await openThread(page, 'Jonas Weber')
    await page.keyboard.press('r')
    await page.keyboard.type('keep this')
    await page.keyboard.press('Escape')
    await expect(editor(page)).not.toBeFocused()
    await page.keyboard.press('r')
    await expect(editor(page)).toContainText('keep this')
  })
})
