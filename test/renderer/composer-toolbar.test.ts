import { beforeAll, describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MailComposerSurface } from '@renderer/features/composer/MailComposerSurface'
import { loadLocale, useI18n } from '@renderer/lib/i18n'

type Props = Parameters<typeof MailComposerSurface>[0]
const noop = (): void => {}

const render = (over: Partial<Props> = {}): string =>
  renderToStaticMarkup(
    createElement(MailComposerSurface, {
      variant: 'reply',
      document: { text: '', html: '' },
      activity: 'idle',
      recordingSeconds: 0,
      processingSeconds: 0,
      audioBars: [],
      placeholder: 'Write your reply',
      voiceTag: 'Work',
      signatureConfig: null,
      signatureText: '',
      canSend: false,
      onDocumentChange: noop,
      onStartDictation: noop,
      onStopDictation: noop,
      onCancelTransient: noop,
      onGenerate: noop,
      onSend: noop,
      onErrorMessage: noop,
      ...over
    } as Props)
  )

const count = (html: string, needle: string): number => html.split(needle).length - 1

describe('composer toolbar (audit B4)', () => {
  beforeAll(async () => {
    await loadLocale('en')
    useI18n.setState({ lang: 'en' })
  })

  it('has one primary Send and the owl as a labelled button in one toolbar', () => {
    const html = render({ onAddFiles: noop })
    expect(count(html, 'composer-action--primary')).toBe(1)
    expect(html).toContain('role="toolbar"')
    expect(html).toContain('Let the owl write it')
    expect(count(html, 'composer-action--tool')).toBe(3)
    expect(html).not.toContain('mail-composer__action-grid')
  })

  it('offers Close for an empty reply and Discard once there is text', () => {
    const empty = render({ onDiscard: noop, onClose: noop })
    expect(empty).toContain('>Close<')
    expect(empty).not.toContain('Discard draft')
    const typed = render({
      onDiscard: noop,
      onClose: noop,
      document: { text: 'Thanks', html: '' }
    })
    expect(typed).toContain('Discard draft')
    expect(typed).not.toContain('>Close<')
  })

  it('keeps the encryption band above the toolbar', () => {
    const html = render({
      securityControl: createElement('div', { className: 'band' }, 'Not encrypted')
    })
    expect(html.indexOf('Not encrypted')).toBeLessThan(html.indexOf('mail-composer__actions'))
  })
})
