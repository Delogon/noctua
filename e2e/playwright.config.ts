import { defineConfig } from '@playwright/test'

/**
 * End-to-end task suite: drives the built app through real user actions.
 * Local only (not in CI): run it with `pnpm e2e`, see e2e/README.md.
 */
export default defineConfig({
  testDir: './specs',
  testMatch: '**/*.e2e.ts',
  outputDir: '../e2e-results',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: Number(process.env.E2E_WORKERS) || 2,
  retries: 0,
  reporter: [
    ['list'],
    ['html', { outputFolder: '../e2e-report', open: 'never' }],
    ['json', { outputFile: '../e2e-report/results.json' }],
    ['./support/summary-reporter.ts']
  ],
  use: { actionTimeout: 10_000 }
})
