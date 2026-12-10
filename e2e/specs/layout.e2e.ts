import { test, expect } from '../support/app'
import {
  btn,
  editor,
  expectNoHorizontalOverflow,
  expectReachable,
  goTo,
  openSettings,
  openThread,
  type SettingsPage
} from '../support/ui'

/**
 * Window and text sizes: every primary action must stay on screen and
 * nothing may scroll sideways, from the smallest supported window up.
 * The onboarding steps have their own size matrix in onboarding.e2e.ts.
 */

const SIZES = [
  [1180, 740],
  [1280, 720],
  [1440, 900]
] as const
const TEXT_SIZES = ['default', 'larger'] as const
const SETTINGS: SettingsPage[] = [
  'accounts',
  'calendars',
  'privacy',
  'encryption',
  'appearance',
  'style',
  'signature',
  'ai',
  'tech'
]

for (const [w, h] of SIZES) {
  for (const textSize of TEXT_SIZES) {
    test.describe(`${w}x${h}, text ${textSize}`, () => {
      const opts = { width: w, height: h, settings: { 'ui.textSize': textSize } }

      test('reading and replying', async ({ launchApp }) => {
        const { page } = await launchApp(opts)
        await openThread(page, 'The Weekly Dispatch')
        await expectReachable(page, btn(page, /^reply r$/i), 'Reply')
        await expectReachable(page, btn(page, /^archive/i), 'Archive')
        await page.keyboard.press('r')
        await page.keyboard.type('Thanks!')
        await expectReachable(page, editor(page), 'reply editor')
        await expectReachable(page, btn(page, /^send reply/i), 'Send reply')
        await expectNoHorizontalOverflow(page, 'reply')
      })

      test('new email', async ({ launchApp }) => {
        const { page } = await launchApp(opts)
        await btn(page, /^new email/i).click()
        await expectReachable(page, page.getByPlaceholder(/name or address/i), 'To field')
        await expectReachable(page, btn(page, /^send email/i), 'Send email')
        await expectReachable(page, btn(page, /^attach/i), 'Attach')
        await expectNoHorizontalOverflow(page, 'new email')
      })

      test('calendar, tasks and waiting', async ({ launchApp }) => {
        const { page } = await launchApp(opts)
        await goTo(page, 'calendar')
        await expectReachable(page, btn(page, /^\+ new/i), 'New event')
        await page.keyboard.press('n')
        await expectReachable(page, btn(page, /^save/i), 'Save event')
        await page.keyboard.press('Escape')
        await expectNoHorizontalOverflow(page, 'calendar')
        await goTo(page, 'tasks')
        await expectReachable(page, btn(page, /^space — done/i), 'task Done')
        await expectNoHorizontalOverflow(page, 'tasks')
      })

      test('every settings page fits', async ({ launchApp }) => {
        const { page } = await launchApp(opts)
        for (const s of SETTINGS) {
          await openSettings(page, s)
          await expectNoHorizontalOverflow(page, `settings ${s}`)
          const clipped = await page.evaluate(() => {
            // Text cut off at the right edge of its own box (not ellipsis on purpose)
            const out: string[] = []
            for (const el of document.querySelectorAll<HTMLElement>('main button, main label')) {
              const cs = getComputedStyle(el)
              if (cs.textOverflow === 'ellipsis') continue
              if (el.scrollWidth > el.clientWidth + 2 && cs.overflow !== 'visible') {
                out.push(el.innerText.trim().slice(0, 40))
              }
            }
            return out
          })
          expect(clipped, `settings ${s}: clipped controls`).toEqual([])
        }
      })
    })
  }
}

test('no all-caps text in the main views (sentence case rule)', async ({ launchApp }) => {
  const { page } = await launchApp()
  const offenders: string[] = []
  const scan = async (where: string): Promise<void> => {
    const found = await page.evaluate(() => {
      const out: string[] = []
      for (const el of document.querySelectorAll<HTMLElement>('body *')) {
        const own = [...el.childNodes].some(
          (n) => n.nodeType === 3 && /[a-z]{3}/i.test(n.textContent ?? '')
        )
        if (!own || !el.getClientRects().length) continue
        if (getComputedStyle(el).textTransform === 'uppercase')
          out.push(el.innerText.trim().slice(0, 40))
        else {
          const t = [...el.childNodes]
            .filter((n) => n.nodeType === 3)
            .map((n) => n.textContent ?? '')
            .join('')
          if (/\b[A-Z]{4,}(\s+[A-Z]{3,}){2,}\b/.test(t)) out.push(t.trim().slice(0, 40))
        }
      }
      return out
    })
    offenders.push(...found.map((f) => `${where}: ${f}`))
  }
  await openThread(page, 'Jonas Weber')
  await scan('inbox')
  for (const s of SETTINGS) {
    await openSettings(page, s)
    await scan(`settings ${s}`)
  }
  await goTo(page, 'calendar')
  await scan('calendar')
  expect([...new Set(offenders)]).toEqual([])
})

test('no text below 12px in the inbox at default size', async ({ launchApp }) => {
  const { page } = await launchApp()
  await openThread(page, 'Jonas Weber')
  const tiny = await page.evaluate(() => {
    const out: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim())
      if (!own || !el.getClientRects().length) continue
      const r = el.getBoundingClientRect()
      if (r.bottom < 0 || r.top > innerHeight) continue
      if (parseFloat(getComputedStyle(el).fontSize) < 12) out.push(el.innerText.trim().slice(0, 30))
    }
    return out
  })
  expect([...new Set(tiny)]).toEqual([])
})
