import { describe, expect, it } from 'vitest'
import {
  forwardBody,
  forwardSubject,
  htmlToPlainText,
  mentionsAttachment
} from '@renderer/lib/forward'

const message = {
  subject: 'Q4 budget draft',
  fromName: 'Jonas Weber',
  fromAddr: 'jonas@example.test',
  to: [{ name: 'Nora Brandt', address: 'nora@example.test' }],
  cc: [],
  date: Date.UTC(2026, 11, 9, 8, 9),
  bodyText: 'Hi Nora,\n\nsee the draft.',
  bodyHtml: null
}

describe('forwardSubject', () => {
  it('prefixes Fwd: once', () => {
    expect(forwardSubject('Q4 budget')).toBe('Fwd: Q4 budget')
  })

  it('folds existing Re:/AW:/Fwd:/WG: prefixes', () => {
    expect(forwardSubject('Re: AW: Q4')).toBe('Fwd: Q4')
    expect(forwardSubject('Fwd: Q4')).toBe('Fwd: Q4')
    expect(forwardSubject('WG: Q4')).toBe('Fwd: Q4')
  })

  it('handles a missing subject', () => {
    expect(forwardSubject(null)).toBe('Fwd:')
  })
})

describe('forwardBody', () => {
  it('quotes header and text below empty lines for the user', () => {
    const body = forwardBody(message, 'en')
    expect(body.startsWith('\n\n---------- Forwarded message ----------\n')).toBe(true)
    expect(body).toContain('From: Jonas Weber <jonas@example.test>')
    expect(body).toContain('Subject: Q4 budget draft')
    expect(body).toContain('To: Nora Brandt <nora@example.test>')
    expect(body).not.toContain('CC:')
    expect(body.endsWith('Hi Nora,\n\nsee the draft.')).toBe(true)
  })

  it('speaks German in the German UI', () => {
    const body = forwardBody(message, 'de')
    expect(body).toContain('Weitergeleitete Nachricht')
    expect(body).toContain('Von: Jonas Weber')
  })

  it('falls back to the HTML part', () => {
    const body = forwardBody(
      {
        ...message,
        bodyText: null,
        bodyHtml: '<p>Hello&nbsp;<b>there</b></p><script>x()</script>'
      },
      'en'
    )
    expect(body.endsWith('Hello there')).toBe(true)
  })
})

describe('htmlToPlainText', () => {
  it('keeps line breaks and decodes entities', () => {
    expect(htmlToPlainText('a<br>b<div>c &amp; d</div>')).toBe('a\nb\nc & d')
  })
})

describe('mentionsAttachment', () => {
  it('finds English and German attachment words', () => {
    expect(mentionsAttachment('Please find the report attached.')).toBe(true)
    expect(mentionsAttachment('Anbei die Rechnung.')).toBe(true)
    expect(mentionsAttachment('Siehe im Anhang.')).toBe(true)
  })

  it('ignores ordinary text', () => {
    expect(mentionsAttachment('See you on Friday.')).toBe(false)
  })

  it('ignores quoted and forwarded history', () => {
    expect(mentionsAttachment('Thanks!\n\n> attached is the file\n> regards')).toBe(false)
    expect(
      mentionsAttachment('FYI\n\n---------- Forwarded message ----------\nattached is the file')
    ).toBe(false)
    expect(mentionsAttachment('Ok\n\nOn Mon, Jonas wrote:\nsee attachment')).toBe(false)
  })
})
