import { mkdirSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter'

/**
 * Writes e2e-report/failures.md: one line per failed task with the first
 * line of the error and links to its screenshots, so a run can be read
 * without opening the HTML report.
 */
export default class SummaryReporter implements Reporter {
  private rows: Array<{ title: string; file: string; error: string; shots: string[] }> = []
  private counts = { passed: 0, failed: 0, skipped: 0 }
  private out = resolve(__dirname, '../../e2e-report')

  onTestEnd(test: TestCase, result: TestResult): void {
    if (result.status === 'skipped') this.counts.skipped++
    else if (result.status === test.expectedStatus) this.counts.passed++
    else {
      this.counts.failed++
      this.rows.push({
        title: test.titlePath().slice(2).join(' › '),
        file: `${relative(process.cwd(), test.location.file)}:${test.location.line}`,
        error: (result.error?.message ?? result.status)
          .replace(new RegExp(String.fromCharCode(27) + '\\[[0-9;]*m', 'g'), '')
          .split('\n')[0],
        shots: result.attachments
          .filter((a) => a.contentType === 'image/png' && a.path)
          .map((a) => relative(this.out, a.path as string))
      })
    }
  }

  onEnd(result: FullResult): void {
    mkdirSync(this.out, { recursive: true })
    const lines = [
      `# Noctua e2e run: ${result.status}`,
      '',
      `${this.counts.passed} passed, ${this.counts.failed} failed, ${this.counts.skipped} skipped`,
      ''
    ]
    for (const r of this.rows) {
      lines.push(`## ${r.title}`, '', `\`${r.file}\``, '', '```', r.error, '```', '')
      for (const s of r.shots) lines.push(`![${s}](${s})`, '')
    }
    writeFileSync(join(this.out, 'failures.md'), lines.join('\n'))
    console.log(
      `\nFailures with screenshots: e2e-report/failures.md · full report: pnpm e2e:report`
    )
  }
}
