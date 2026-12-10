import type { BrowserWindow } from 'electron'
import type Database from 'better-sqlite3-multiple-ciphers'
import type { PushChannel, PushPayload } from '@shared/ipc-contract'

type PushFn = <C extends PushChannel>(channel: C, payload: PushPayload<C>) => void

/**
 * Dev-only startup hooks (gated out of production builds via __NOCTUA_DEV_HARNESS__).
 */
export function runDevStartupHooks(
  db: Database.Database,
  getMainWindow: () => BrowserWindow | null,
  push: PushFn
): void {
  if (process.env.NOCTUA_TEST_SELF_SEND === '1') {
    void import('./self-test').then(({ runSelfSendTest }) => runSelfSendTest(db))
  }
  if (process.env.NOCTUA_TEST_DRAFT === '1') {
    void import('./self-test').then(({ runDraftTest }) => runDraftTest(db))
  }
  if (process.env.NOCTUA_TEST_SHOTS === 'demo') {
    void import('./demo-tour').then(({ runDemoTour }) => runDemoTour(getMainWindow, push))
  }
  if (process.env.NOCTUA_PERF_SMOKE === '1') {
    void import('./perf-smoke').then(({ runPerfSmoke }) => runPerfSmoke(getMainWindow, push))
  }
  if (process.env.NOCTUA_TEST_SHOTS === '1') {
    void import('./screenshot-tour').then(({ runScreenshotTour }) =>
      runScreenshotTour(getMainWindow, push)
    )
  }
  if (process.env.NOCTUA_TEST_DRAFT_NEW === '1') {
    void import('./self-test').then(({ runDraftNewTest }) => runDraftNewTest(db))
  }
  if (process.env.NOCTUA_TEST_CHAT) {
    const query = process.env.NOCTUA_TEST_CHAT
    void import('./self-test').then(({ runChatTest }) => runChatTest(db, query))
  }
  if (process.env.NOCTUA_TEST_M10 === '1') {
    void import('./self-test').then(({ runM10Test }) => runM10Test(db))
  }
}
