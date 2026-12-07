import type { BrowserWindow } from 'electron'

// Shared synthetic input driver for the isolated dev measurement harnesses
// (perf-smoke.ts and foreground-contention.ts). Every action goes through real
// Chromium input events (sendInputEvent) so the measured path is the production
// path: DOM event -> React handler -> IPC -> main getDb() -> response -> render
// -> committed paint. No synthetic shortcuts into app state.

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export interface UiDriver {
  /** executeJavaScript in the measurement window (null when the window is gone). */
  js: <T = unknown>(code: string) => Promise<T | null>
  clickAt: (x: number, y: number) => void
  /** Click the center of the index-th match of a selector; false when not clickable. */
  clickSelector: (selector: string, index: number) => Promise<boolean>
  waitFor: (label: string, check: () => Promise<boolean>, timeoutMs?: number) => Promise<void>
  sendKey: (key: string, holdMs?: number) => Promise<void>
  /** Wheel over the center of the mail list scroller (never the sticky controls). */
  wheelOverList: (deltaY: number) => Promise<boolean>
  listScrollTop: () => Promise<number>
}

export function createUiDriver(getWin: () => BrowserWindow | null): UiDriver {
  const js = async <T = unknown>(code: string): Promise<T | null> => {
    const w = getWin()
    if (!w || w.isDestroyed()) return null
    return (await w.webContents.executeJavaScript(code)) as T
  }

  const clickAt = (x: number, y: number): void => {
    const w = getWin()
    if (!w || w.isDestroyed()) return
    w.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
    w.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
  }

  const clickSelector = async (selector: string, index: number): Promise<boolean> => {
    const rect = await js<{ x: number; y: number } | null>(`(() => {
      const els = [...document.querySelectorAll(${JSON.stringify(selector)})]
      const el = els[${index}]
      if (!el) return null
      el.scrollIntoView({ block: 'nearest' })
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) return null
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
    })()`)
    if (!rect) return false
    clickAt(rect.x, rect.y)
    return true
  }

  const waitFor = async (
    label: string,
    check: () => Promise<boolean>,
    timeoutMs = 15_000
  ): Promise<void> => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (await check()) return
      await wait(50)
    }
    throw new Error(`Timed out waiting for: ${label}`)
  }

  const sendKey = async (key: string, holdMs = 45): Promise<void> => {
    const w = getWin()
    if (!w || w.isDestroyed()) return
    w.webContents.sendInputEvent({ type: 'keyDown', keyCode: key })
    w.webContents.sendInputEvent({ type: 'char', keyCode: key })
    w.webContents.sendInputEvent({ type: 'keyUp', keyCode: key })
    await wait(holdMs)
  }

  const wheelOverList = async (deltaY: number): Promise<boolean> => {
    const w = getWin()
    if (!w || w.isDestroyed()) return false
    const rect = await js<{ x: number; y: number } | null>(`(() => {
      const scroller = document.querySelector('[data-mail-list-scroll]')
      if (!scroller) return null
      // Center of the scroll container: never the sticky list controls above it.
      const r = scroller.getBoundingClientRect()
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
    })()`)
    if (!rect) return false
    w.webContents.sendInputEvent({
      type: 'mouseWheel',
      x: rect.x,
      y: rect.y,
      deltaX: 0,
      deltaY,
      wheelTicksX: 0,
      wheelTicksY: deltaY > 0 ? 1 : -1,
      canScroll: true
    })
    return true
  }

  const listScrollTop = async (): Promise<number> =>
    (await js<number>(
      'document.querySelector("[data-mail-list-scroll]")?.scrollTop ?? 0'
    )) ?? 0

  return { js, clickAt, clickSelector, waitFor, sendKey, wheelOverList, listScrollTop }
}