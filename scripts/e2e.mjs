// Runs the end-to-end task suite (e2e/) against a fresh build of the app.
// Local only, not part of CI. Usage:
//   pnpm e2e                         build, then run every task
//   pnpm e2e --grep compose          only tasks whose title matches
//   pnpm e2e e2e/specs/calendar.e2e.ts
//   E2E_SKIP_BUILD=1 pnpm e2e        reuse the existing out/ build
//   E2E_WORKERS=4 pnpm e2e           more apps in parallel (default 2)
// On Linux it wraps the run in Xvfb and a throwaway D-Bus session with an
// unlocked gnome-keyring (Electron safeStorage needs one); on macOS it uses
// the branded dev app so the Keychain prompt matches `pnpm dev`.
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const run = (cmd, argv, env = process.env) => {
  const r = spawnSync(cmd, argv, { cwd: root, stdio: 'inherit', env })
  if (r.error) throw r.error
  return r.status ?? 1
}

if (!process.env.E2E_SKIP_BUILD) {
  console.log('[e2e] building the app with the dev harness (electron-vite build)…')
  // The tasks start from the dev demo seed, which only ships in dev-harness builds
  const buildEnv = { ...process.env, NOCTUA_BUILD_DEV_HARNESS: '1' }
  if (run('pnpm', ['exec', 'electron-vite', 'build'], buildEnv) !== 0) process.exit(1)
}

const env = { ...process.env }
if (process.platform === 'darwin') {
  const { prepareNoctuaDevApp } = await import('./prepare-dev-app.mjs')
  env.NOCTUA_E2E_ELECTRON = prepareNoctuaDevApp()
}

const pw = ['exec', 'playwright', 'test', '-c', 'e2e/playwright.config.ts', ...args]
let status
if (process.platform === 'linux' && !process.env.DISPLAY) {
  status = run(
    'xvfb-run',
    [
      '-a',
      '-s',
      '-screen 0 1920x1200x24',
      'dbus-run-session',
      '--',
      join(root, 'scripts/with-keyring.sh'),
      'pnpm',
      ...pw
    ],
    env
  )
} else {
  status = run('pnpm', pw, env)
}
process.exit(status)
