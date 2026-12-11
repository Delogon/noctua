import { createServer } from 'node:http'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, type BrowserWindow } from 'electron'
import type { PushChannel, PushPayload } from '@shared/ipc-contract'
import { getDb } from '../db'
import { createProfile, setTaskAssignment } from '../ai/providers/registry'

type PushFn = <C extends PushChannel>(channel: C, payload: PushPayload<C>) => void

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * Dev-only (NOCTUA_TEST_SHOTS=demo, see scripts/demo-tour.sh): screenshot tour
 * over the demo data (dev/demo-seed.ts). Drives the UI via menu actions,
 * keys (sendInputEvent) and DOM clicks in the renderer; each step runs
 * individually in try/catch so a changed label does not topple the whole tour.
 * Passes (NOCTUA_DEMO_PASS): main = main views, small = 1180px width.
 */
export function runDemoTour(win: () => BrowserWindow | null, push: PushFn): void {
  const outDir = process.env.NOCTUA_SHOT_DIR || join(app.getPath('temp'), 'noctua-demo-shots')
  mkdirSync(outDir, { recursive: true })
  const pass = process.env.NOCTUA_DEMO_PASS || 'main'

  const js = async <T = unknown>(code: string): Promise<T | null> => {
    const w = win()
    if (!w) return null
    return (await w.webContents.executeJavaScript(code)) as T
  }

  const key = (keyCode: string, modifiers: Array<'meta' | 'shift' | 'control'> = []): void => {
    const w = win()
    if (!w) return
    w.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    w.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }

  const typeText = (text: string): void => {
    const w = win()
    if (!w) return
    for (const ch of text) {
      w.webContents.sendInputEvent({ type: 'keyDown', keyCode: ch })
      w.webContents.sendInputEvent({ type: 'char', keyCode: ch })
      w.webContents.sendInputEvent({ type: 'keyUp', keyCode: ch })
    }
  }

  const clickAt = (x: number, y: number): void => {
    const w = win()
    if (!w) return
    w.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
    w.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
  }

  /** Clicks (real mouse events) the center of the first element whose text matches. */
  const clickText = async (
    selector: string,
    text: string,
    nth = 0,
    exact = false
  ): Promise<boolean> => {
    const rect = await js<{ x: number; y: number } | null>(`(() => {
      const els = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .filter((e) => {
          const wants = ${JSON.stringify(text.toLowerCase().split('|'))}
          const hit = (v) => wants.some((want) => ${exact ? '(v || "").trim().toLowerCase() === want' : '(v || "").trim().toLowerCase().includes(want)'})
          return hit(e.textContent) || hit(e.getAttribute('aria-label')) || hit(e.getAttribute('title'))
        })
      const el = els[${nth}]
      if (!el) return null
      el.scrollIntoView({ block: 'nearest' })
      const r = el.getBoundingClientRect()
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
    })()`)
    if (!rect) {
      console.warn(`[tour] nicht gefunden: ${selector} "${text}"`)
      return false
    }
    clickAt(rect.x, rect.y)
    return true
  }

  const shot = async (name: string): Promise<void> => {
    const w = win()
    if (!w) return
    const image = await w.webContents.capturePage()
    writeFileSync(join(outDir, `${name}.png`), image.toPNG())
    console.log(`[shots] ${name}.png`)
  }

  const resize = async (width: number, height: number): Promise<void> => {
    const w = win()
    if (!w) return
    w.setContentSize(width, height)
    await wait(700)
  }

  const go = (action: PushPayload<'app:menuAction'>['action']): void =>
    push('app:menuAction', { action })

  const step = async (name: string, fn: () => Promise<void>): Promise<void> => {
    try {
      await fn()
    } catch (error) {
      console.error(`[tour] Schritt "${name}" fehlgeschlagen:`, error)
    }
  }

  const dump = async (label: string): Promise<void> => {
    const text = await js<string>('document.body.innerText.slice(0, 1500)')
    console.log(`[dump:${label}] ${JSON.stringify(text)}`)
  }

  /** Scrolls the widest scrollable area in the center (sheet) to y. */
  const scrollMain = async (y: number, fromEnd = false): Promise<void> => {
    await js(`(() => {
      const els = [...document.querySelectorAll('*')].filter((e) => {
        const s = getComputedStyle(e)
        const r = e.getBoundingClientRect()
        return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 20 && r.left > 380 && r.width > 450
      })
      els.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)
      if (els[0]) els[0].scrollTop = ${fromEnd} ? els[0].scrollHeight - els[0].clientHeight - ${y} : ${y}
    })()`)
    await wait(400)
  }

  /** Click on a link in the mail iframe (coordinates of the iframe + the anchor). */
  const clickMailLink = async (textPart: string): Promise<boolean> => {
    const pos = await js<{ x: number; y: number } | null>(`(() => {
      const f = document.querySelector('iframe.mail-html')
      if (!f || !f.contentDocument) return null
      const a = [...f.contentDocument.querySelectorAll('a')].find((x) => (x.textContent || '').includes(${JSON.stringify(textPart)}))
      if (!a) return null
      a.scrollIntoView({ block: 'center' })
      const fr = f.getBoundingClientRect()
      const r = a.getBoundingClientRect()
      return { x: Math.round(fr.left + r.left + Math.min(20, r.width / 2)), y: Math.round(fr.top + r.top + r.height / 2) }
    })()`)
    if (!pos) return false
    clickAt(pos.x, pos.y)
    return true
  }

  const openRow = async (text: string): Promise<void> => {
    await clickText('[data-selected]', text)
    await wait(1200)
  }

  /** Click into a calendar day column (dayIndex from visible start, hour as a decimal). */
  const clickSlot = async (dayIndex: number, hour: number): Promise<void> => {
    const pos = await js<{ x: number; y: number } | null>(`(() => {
      const sc = document.querySelector('.cal-scroll')
      const cols = [...document.querySelectorAll('.cal-col')]
      const col = cols[${dayIndex}]
      if (!sc || !col) return null
      const hourH = col.getBoundingClientRect().height / 24
      sc.scrollTop = Math.max(0, (${hour} - 3) * hourH)
      const r = col.getBoundingClientRect()
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + ${hour} * hourH) }
    })()`)
    if (!pos) return
    await wait(300)
    const fresh = await js<{ x: number; y: number }>(`(() => {
      const col = document.querySelectorAll('.cal-col')[${dayIndex}]
      const r = col.getBoundingClientRect()
      const hourH = r.height / 24
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + ${hour} * hourH) }
    })()`)
    if (fresh) clickAt(fresh.x, fresh.y)
  }

  const openSettings = async (label: string): Promise<void> => {
    go('settings')
    await wait(900)
    await clickText('[data-selected]', label)
    await wait(1200)
  }

  // From here: the actual passes
  const main = async (): Promise<void> => {
    await resize(1440, 900)
    await step('inbox', async () => {
      go('inbox')
      await wait(1500)
      await shot('01-inbox-newsletter')
      await scrollMain(700)
      await shot('01b-inbox-newsletter-scrolled')
      await scrollMain(0)
    })
    await step('invitation', async () => {
      await openRow('Marta')
      await shot('02-invitation')
    })
    await step('mismatch', async () => {
      await openRow('Harbour Savings')
      await shot('03-link-mismatch')
      if (await clickMailLink('harbour-savings.example')) {
        await wait(700)
        await shot('03b-link-mismatch-warning')
        await clickText('button', 'dismiss|schließen', 0, true)
        await wait(500)
      }
    })
    await step('remote-image', async () => {
      await openRow('ParcelHub')
      await shot('04-remote-images-blocked')
      await clickText('.anim-rise button', 'show|anzeigen', 0, true)
      await wait(1500)
      await shot('04b-remote-images-shown')
    })
    await step('attachment', async () => {
      await openRow('Jonas Weber')
      await shot('05-mail-attachment-task')
    })

    await step('calendar-week', async () => {
      go('calendar')
      await wait(1800)
      await shot('10-calendar-week')
      key('d')
      await wait(900)
      await shot('11-calendar-day')
      key('m')
      await wait(900)
      await shot('12-calendar-month')
      key('w')
      await wait(700)
    })
    await step('quick-create', async () => {
      await clickSlot(4, 16)
      await wait(700)
      await shot('13-quick-create')
      key('Escape')
      await wait(400)
    })
    await step('editor-attendees', async () => {
      await clickText('.cal-event', 'Quarterly planning')
      await wait(1200)
      await shot('14-event-editor-attendees')
      await js(
        `(() => { const e = document.querySelector('.cal-editor .overflow-y-auto'); if (e) e.scrollTop = 9999 })()`
      )
      await wait(900)
      await shot('14b-event-editor-attendees-list')
      // Autocomplete: address book/mail history
      await js(`(() => {
        const i = document.querySelector('.cal-editor input[aria-label*="ttendee" i], .cal-editor input[aria-label*="eilnehmer" i]')
        if (i) i.focus()
      })()`)
      typeText('ma')
      await wait(900)
      await shot('14c-event-editor-attendee-autocomplete')
      // Move focus away (incomplete input is discarded), not Escape: that would close the editor
      await js(`(() => { if (document.activeElement) document.activeElement.blur() })()`)
      await wait(300)
      await clickText('.cal-editor button.text-btn', 'next free slot|nächste freie zeit')
      await wait(1500)
      await js(
        `(() => { const e = document.querySelector('.cal-editor .overflow-y-auto'); if (e) e.scrollTop = 9999 })()`
      )
      await wait(400)
      await shot('14d-event-editor-next-free-slot')
      key('Escape')
      await wait(500)
    })
    await step('editor-recurring-scope', async () => {
      await clickText('.cal-event', 'Team sync')
      await wait(1200)
      await shot('15-event-editor-recurring')
      await js(`(() => {
        const i = document.querySelector('.cal-summary-input')
        if (i) { i.focus(); i.select() }
      })()`)
      typeText('Team sync (new time)')
      await wait(300)
      await clickText('button.ink-btn', 'save|speichern')
      await wait(900)
      await shot('16-scope-choice')
      key('Escape')
      await wait(400)
      key('Escape')
      await wait(400)
    })
    await step('palette', async () => {
      await clickText('button', 'colour of work|farbe von work')
      await wait(500)
      await shot('17-calendar-colour-palette')
      key('Escape')
    })

    await step('tasks', async () => {
      go('tasks')
      await wait(1500)
      await shot('20-tasks')
    })

    await step('settings-accounts', async () => {
      await openSettings('accounts|konten')
      await shot('30-settings-accounts')
      await scrollMain(0, true)
      await shot('30b-settings-accounts-end')
    })
    await step('settings-intel', async () => {
      await openSettings('intelligence|ki')
      await shot('31-settings-intelligence')
      await scrollMain(650)
      await shot('31b-settings-intelligence-models')
      await scrollMain(0, true)
      await shot('31c-settings-intelligence-end')
    })
    await step('settings-tech', async () => {
      await openSettings('under the hood|unter der haube')
      await shot('32-settings-tech')
      await scrollMain(0, true)
      await shot('32b-settings-tech-network')
      await scrollMain(700, true)
      await shot('32c-settings-tech-diagram')
    })
    if (process.env.NOCTUA_TOUR_DUMP) await dump('end')
  }

  const small = async (): Promise<void> => {
    await resize(1180, 760)
    await step('inbox', async () => {
      go('inbox')
      await wait(1200)
      await shot('40-inbox-1180')
    })
    await step('calendar', async () => {
      go('calendar')
      await wait(1500)
      await shot('41-calendar-week-1180')
      key('m')
      await wait(800)
      await shot('42-calendar-month-1180')
      key('d')
      await wait(800)
      await shot('43-calendar-day-1180')
      key('w')
      await wait(500)
      await clickText('.cal-event', 'Quarterly planning')
      await wait(1200)
      await shot('44-event-editor-1180')
      await js(
        `(() => { const e = document.querySelector('.cal-editor .overflow-y-auto'); if (e) e.scrollTop = 9999 })()`
      )
      await wait(900)
      await shot('44b-event-editor-attendees-1180')
      key('Escape')
    })
    await step('settings', async () => {
      await openSettings('accounts|konten')
      await shot('45-settings-accounts-1180')
    })
  }

  /**
   * Fake Ollama on 127.0.0.1:11434: model list, /api/tags with capabilities and a
   * plausible /v1/systemone (decision model clef-flash). withDecision=false
   * emulates an Ollama without a decision model (onboarding tip).
   */
  const startFakeOllama = async (withDecision: boolean): Promise<{ close: () => void }> => {
    const chat = [
      { name: 'qwen3:30b', capabilities: ['completion', 'tools'] },
      { name: 'llama3.2:3b', capabilities: ['completion'] },
      { name: 'nomic-embed-text:latest', capabilities: ['embedding'] }
    ]
    const tags = withDecision
      ? [...chat, { name: 'clef-flash:latest', capabilities: ['decision'] }]
      : chat
    const fake = createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json')
      if (req.url === '/v1/models') {
        res.end(JSON.stringify({ data: tags.map((t) => ({ id: t.name })) }))
      } else if (req.url === '/api/tags') {
        res.end(JSON.stringify({ models: tags }))
      } else if (req.url === '/v1/systemone' && req.method === 'POST') {
        res.end(
          JSON.stringify({
            model: 'clef-flash',
            answers: {
              invoice: { type: 'noul', noul: 0.974 },
              urgency: {
                type: 'score',
                score: 1.62,
                legend: { '0': 'Routine', '1': 'Bald', '2': 'Sofort' },
                probabilities: { '0': 0.05, '1': 0.28, '2': 0.67 },
                confidence: 0.55
              }
            },
            usage: { input_tokens: 96, output_tokens: 1 }
          })
        )
      } else {
        res.statusCode = 404
        res.end('{}')
      }
    })
    await new Promise<void>((resolve) => fake.listen(11434, '127.0.0.1', resolve))
    return { close: () => fake.close() }
  }

  /**
   * Decision models: Settings → AI (card "Entscheidungen" + test), rule with
   * AI condition and the phishing warning in the mail view.
   */
  const decision = async (): Promise<void> => {
    await resize(1440, 900)
    const lang = process.env.NOCTUA_DEMO_LANG === 'de' ? 'de-' : ''
    const fake = await startFakeOllama(true)
    const db = getDb()
    const profile = createProfile({
      name: 'Ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiStyle: 'chat',
      isLocal: true
    })
    setTaskAssignment('decision', profile.id, 'clef-flash:latest')
    db.prepare(
      `INSERT INTO rules (name, description, source_text, rule_json, needs_ai, enabled, created_at)
       VALUES ('Rechnungen markieren', 'Markiert Rechnungen mit einem Stern.', '', ?, 1, 1, ?)`
    ).run(
      JSON.stringify({
        match: { aiCondition: 'Ist das eine Rechnung?' },
        actions: { flag: true }
      }),
      Date.now()
    )
    // Phishing assessment for the Harbour Savings mail (the one with the link mismatch)
    const phish = db
      .prepare(
        `SELECT id FROM messages WHERE from_name LIKE '%Harbour Savings%' OR subject LIKE '%Harbour Savings%' LIMIT 1`
      )
      .get() as { id: number } | undefined
    if (phish) {
      db.prepare(
        `INSERT OR REPLACE INTO ai_decisions (message_id, model, category, category_confidence,
           priority_score, needs_reply, addressed_to_me, has_request, proposes_meeting, phishing,
           phishing_signals_json, created_at)
         VALUES (?, 'clef-flash', 'transactional', 0.8, 3.1, 0.1, 0.9, 0.7, 0.02, 1.78, ?, ?)`
      ).run(phish.id, JSON.stringify(['link_mismatch:1', 'reply_to_differs']), Date.now())
    }
    await step('decision-settings', async () => {
      await openSettings('intelligence|ki')
      await wait(800)
      await js(`(() => {
        const el = document.querySelector('[data-decision-profile]')
        if (el) el.scrollIntoView({ block: 'center' })
      })()`)
      await wait(500)
      await shot(`${lang}70-settings-decisions`)
      await clickText('[data-decision-test-btn]', '')
      await wait(1800)
      await shot(`${lang}71-settings-decisions-test`)
      await scrollMain(0, true)
      await shot(`${lang}72-settings-rules-ai-condition`)
    })
    await step('decision-phishing', async () => {
      go('inbox')
      await wait(1200)
      await openRow('Harbour Savings')
      await wait(900)
      await shot(`${lang}73-phishing-banner`)
    })
    fake.close()
  }

  /**
   * Onboarding: step 3. With an org build (NOCTUA_ORG_CONFIG) the org profiles,
   * otherwise the AI choice — for that a fake Ollama runs on 127.0.0.1:11434,
   * which ai:detectLocal finds.
   */
  const onboarding = async (): Promise<void> => {
    await resize(1440, 900)
    const lang = process.env.NOCTUA_DEMO_LANG === 'de' ? 'de-' : ''
    // DEMO_NO_DECISION=1: Ollama without a decision model → tip "ollama pull clef-flash"
    const noDecision = process.env.NOCTUA_DEMO_NO_DECISION === '1'
    const fake = await startFakeOllama(!noDecision)
    await step('onboarding', async () => {
      await wait(1500)
      await shot(`${lang}60-onboarding-connect`)
      await clickText('button', 'continue|weiter')
      await wait(2000)
      await shot(`${lang}62-onboarding-ai-local${noDecision ? '-decision-tip' : ''}`)
      if (noDecision) {
        fake.close()
        return
      }
      await clickText('[data-ai-option="cloud"]', '')
      await wait(900)
      await shot(`${lang}63-onboarding-ai-cloud`)
      await clickText('[data-ai-option="skip"]', '')
      await wait(900)
      await shot(`${lang}64-onboarding-ai-skip`)
    })
    fake.close()
  }

  const local = async (): Promise<void> => {
    await resize(1440, 900)
    await step('inbox', async () => {
      go('inbox')
      await wait(1500)
      await shot('50-local-only-inbox')
    })
    await step('intel', async () => {
      await openSettings('intelligence|ki')
      await shot('51-local-only-intelligence')
      await scrollMain(0, true)
      await shot('51b-local-only-intelligence-end')
    })
    await step('tech', async () => {
      await openSettings('under the hood|unter der haube')
      await scrollMain(0, true)
      await shot('52-local-only-tech-network')
    })
  }

  setTimeout(() => {
    void (async () => {
      try {
        if (pass === 'small') await small()
        else if (pass === 'local') await local()
        else if (pass === 'onboarding') await onboarding()
        else if (pass === 'decision') await decision()
        else await main()
        console.log('[shots] fertig:', outDir)
      } catch (error) {
        console.error('[shots] Tour fehlgeschlagen:', error)
      }
      if (process.env.NOCTUA_TOUR_EXIT !== '0') app.quit()
    })()
  }, 5000)
}
