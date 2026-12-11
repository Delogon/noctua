import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as openpgp from 'openpgp'
import type { ElectronApplication } from '@playwright/test'
import { test, expect } from '../support/app'
import { btn, editor, newEmail, openSettings, openThread } from '../support/ui'

/**
 * OpenPGP and S/MIME. The contact's key pair is made here with openpgp.js,
 * so a task can import the public half into the app and decrypt what the
 * app sent with the private half.
 */

const MARTA = 'marta.lindqvist@acme-corp.example'

async function contactKey(email = MARTA): Promise<{ publicKey: string; privateKey: string }> {
  const { publicKey, privateKey } = await openpgp.generateKey({
    type: 'curve25519',
    userIDs: [{ name: 'Marta Lindqvist', email }],
    format: 'armored'
  })
  return { publicKey, privateKey }
}

async function importContactKey(
  page: import('@playwright/test').Page,
  armored: string
): Promise<void> {
  await openSettings(page, 'encryption')
  await btn(page, /import a contact.s key/i).click()
  await page.getByRole('textbox', { name: 'Key' }).fill(armored)
  await btn(page, /^import$/i).click()
  await expect(btn(page, /keys of contacts \(1\)/i)).toBeVisible()
}

/** Replaces the native save dialog with a fixed path for the next save. */
async function stubSaveDialog(app: ElectronApplication, path: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = (async () => ({
      canceled: false,
      filePath: p
    })) as typeof dialog.showSaveDialog
  }, path)
}

test.describe('OpenPGP', () => {
  test('create my key, then export the public part', async ({ launchApp }) => {
    const { app, page } = await launchApp()
    await openSettings(page, 'encryption')
    await btn(page, /^create key$/i).click()
    await expect(page.getByText(/your key/i).first()).toBeVisible()
    await expect(page.locator('main')).toContainText(/[0-9A-F]{4} [0-9A-F]{4} [0-9A-F]{4}/)
    const out = join(mkdtempSync(join(tmpdir(), 'noctua-e2e-key-')), 'nora.asc')
    await stubSaveDialog(app, out)
    await btn(page, /^export public key$/i).click()
    await expect
      .poll(() => readFileSync(out, 'utf8').length, { timeout: 10_000 })
      .toBeGreaterThan(0)
    const key = await openpgp.readKey({ armoredKey: readFileSync(out, 'utf8') })
    expect(key.isPrivate()).toBe(false)
    expect(key.users.map((u) => u.userID?.email)).toContain('nora.brandt@acme-corp.example')
  })

  test('a backup is the private key', async ({ launchApp }) => {
    const { app, page } = await launchApp()
    await openSettings(page, 'encryption')
    await btn(page, /^create key$/i).click()
    const out = join(mkdtempSync(join(tmpdir(), 'noctua-e2e-key-')), 'backup.asc')
    await stubSaveDialog(app, out)
    await btn(page, /^save backup$/i).click()
    await expect
      .poll(() => readFileSync(out, 'utf8').length, { timeout: 10_000 })
      .toBeGreaterThan(0)
    expect(readFileSync(out, 'utf8')).toContain('PRIVATE KEY BLOCK')
    await expect(page.locator('main')).not.toContainText(/no backup yet/i)
  })

  test('the composer says when a mail goes out unencrypted', async ({ launchApp }) => {
    const { page } = await launchApp()
    await newEmail(page, { to: ['jonas.weber@acme-corp.example'], body: 'Secret' })
    const band = page.getByRole('status').filter({ hasText: /not encrypted/i })
    await expect(band).toContainText('no key for jonas.weber@acme-corp.example')
    await btn(band, /add their key/i).click()
    await expect(page.getByRole('textbox', { name: 'Key' })).toBeVisible()
  })

  test('importing a contact key encrypts mail to them end to end', async ({ launchApp }) => {
    const marta = await contactKey()
    const { page, world } = await launchApp()
    const mail = world.mail
    await importContactKey(page, marta.publicKey)
    await newEmail(page, {
      to: [MARTA],
      subject: 'E2E secret',
      body: 'The launch date is March 3.'
    })
    await expect(
      page
        .getByRole('status')
        .filter({ hasText: /^.*encrypted/i })
        .first()
    ).not.toContainText(/not encrypted/i)
    await btn(page, /^send email/i).click()
    await btn(page, /^send now/i).click()
    const sent = await mail.waitForSent((m) => m.envelope.to.includes(MARTA))
    expect(sent.raw).toMatch(/multipart\/encrypted/i)
    expect(sent.raw).not.toContain('The launch date is March 3.')
    const armored = sent.raw.match(/-----BEGIN PGP MESSAGE-----[\s\S]+?-----END PGP MESSAGE-----/)
    expect(armored, 'PGP message in the mail').toBeTruthy()
    const { data } = await openpgp.decrypt({
      message: await openpgp.readMessage({ armoredMessage: armored![0] }),
      decryptionKeys: await openpgp.readPrivateKey({ armoredKey: marta.privateKey })
    })
    expect(String(data)).toContain('The launch date is March 3.')
    // The real subject is protected inside; the outer one is a placeholder
    expect(sent.parsed.subject).not.toBe('E2E secret')
  })

  test('switching encryption off for one mail sends it in the clear', async ({ launchApp }) => {
    const marta = await contactKey()
    const { page, world } = await launchApp()
    const mail = world.mail
    await importContactKey(page, marta.publicKey)
    await newEmail(page, { to: [MARTA], subject: 'E2E plain', body: 'Nothing secret.' })
    await btn(page, /^send unencrypted$/i).click()
    await expect(page.getByText(/not encrypted/i).first()).toBeVisible()
    await btn(page, /^send email/i).click()
    await btn(page, /^send now/i).click()
    const sent = await mail.waitForSent((m) => m.parsed.subject === 'E2E plain')
    expect(sent.raw).not.toMatch(/multipart\/encrypted/i)
    expect(sent.parsed.text).toContain('Nothing secret.')
  })

  test('Autocrypt: my public key travels with outgoing mail', async ({ launchApp }) => {
    const { page, world } = await launchApp()
    const mail = world.mail
    await openSettings(page, 'encryption')
    await btn(page, /^create key$/i).click()
    await newEmail(page, {
      to: ['jonas.weber@acme-corp.example'],
      subject: 'E2E autocrypt',
      body: 'Hi'
    })
    await btn(page, /^send email/i).click()
    await btn(page, /^send now/i).click()
    const sent = await mail.waitForSent((m) => m.parsed.subject === 'E2E autocrypt')
    expect(sent.raw).toMatch(/^Autocrypt: addr=nora\.brandt@acme-corp\.example;/m)
  })

  test('Autocrypt off: no key header', async ({ launchApp }) => {
    const { page, world } = await launchApp()
    const mail = world.mail
    await openSettings(page, 'encryption')
    await btn(page, /^create key$/i).click()
    await page.getByRole('radio', { name: 'off' }).first().click()
    await newEmail(page, {
      to: ['jonas.weber@acme-corp.example'],
      subject: 'E2E no autocrypt',
      body: 'Hi'
    })
    await btn(page, /^send email/i).click()
    await btn(page, /^send now/i).click()
    const sent = await mail.waitForSent((m) => m.parsed.subject === 'E2E no autocrypt')
    expect(sent.raw).not.toMatch(/^Autocrypt:/m)
  })

  test('a reply to a contact with a key is encrypted too', async ({ launchApp }) => {
    // Marta writes from her partner-company address in the world's inbox
    const marta = await contactKey('marta.lindqvist@acme-partners.example')
    const { page } = await launchApp()
    await importContactKey(page, marta.publicKey)
    await page.keyboard.press('ControlOrMeta+1')
    await openThread(page, 'Marta Lindqvist')
    await page.keyboard.press('r')
    await page.keyboard.type('Secret plans')
    await expect(page.locator('.mail-composer')).not.toContainText(/not encrypted/i)
    await expect(page.locator('.mail-composer')).toContainText(/encrypted/i)
    await expect(editor(page)).toContainText('Secret plans')
  })

  test('a broken key paste is refused with a reason', async ({ launchApp }) => {
    const { page } = await launchApp()
    await openSettings(page, 'encryption')
    await btn(page, /import a contact.s key/i).click()
    await page
      .getByRole('textbox', { name: 'Key' })
      .fill('-----BEGIN PGP PUBLIC KEY BLOCK-----\nnope\n')
    await btn(page, /^import$/i).click()
    await expect(page.locator('main, .toast-host')).toContainText(
      /not a valid|could not|invalid|unreadable|misformed/i
    )
    await expect(btn(page, /keys of contacts \(0\)/i)).toBeVisible()
  })
})

test.describe('S/MIME', () => {
  test('importing a .p12 lists the certificate', async ({ launchApp }) => {
    let p12: Buffer
    const dir = mkdtempSync(join(tmpdir(), 'noctua-e2e-smime-'))
    try {
      execFileSync(
        'openssl',
        [
          'req',
          '-x509',
          '-newkey',
          'rsa:2048',
          '-nodes',
          '-days',
          '30',
          '-subj',
          '/CN=Nora Brandt/emailAddress=nora.brandt@acme-corp.example',
          '-addext',
          'subjectAltName=email:nora.brandt@acme-corp.example',
          '-keyout',
          join(dir, 'k.pem'),
          '-out',
          join(dir, 'c.pem')
        ],
        { stdio: 'ignore' }
      )
      execFileSync(
        'openssl',
        [
          'pkcs12',
          '-export',
          '-inkey',
          join(dir, 'k.pem'),
          '-in',
          join(dir, 'c.pem'),
          '-out',
          join(dir, 'nora.p12'),
          '-passout',
          'pass:e2e-pass'
        ],
        { stdio: 'ignore' }
      )
      p12 = readFileSync(join(dir, 'nora.p12'))
    } catch {
      test.skip(true, 'openssl is not available to make a test certificate')
      return
    }
    const { page } = await launchApp()
    await openSettings(page, 'encryption')
    await btn(page, /^import \.p12$/i).click()
    await page.locator('main input[type=file]').last().setInputFiles({
      name: 'nora.p12',
      mimeType: 'application/x-pkcs12',
      buffer: p12
    })
    const pass = page.getByPlaceholder(/password|passphrase/i).last()
    if (await pass.isVisible().catch(() => false)) {
      await pass.fill('e2e-pass')
      await btn(page, /^import$/i).click()
    }
    await expect(page.locator('main')).toContainText('nora.brandt@acme-corp.example')
    await expect(page.locator('main')).not.toContainText(/none yet: S\/MIME/i)
  })
})
