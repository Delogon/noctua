import { describe, expect, it } from 'vitest'
import { safeBodyHtml } from '@main/smtp/sender'

describe('safeBodyHtml', () => {
  it('strips dangerous block tags including nested and unclosed tags', () => {
    const html =
      '<p>Hallo</p><scr<script>ipt>alert(1)</script><iframe src="https://evil.test">x<svg onload="alert(2)">'
    const clean = safeBodyHtml(html)
    expect(clean).toContain('<p>Hallo</p>')
    expect(clean).not.toMatch(/<(?:script|iframe|svg)/i)
  })

  it('strips event handlers and srcdoc even without whitespace separators', () => {
    const html =
      '<img/onerror=alert(1)/onload="alert(2)" src="cid:abc"><iframe srcdoc="<script>x</script>">'
    const clean = safeBodyHtml(html)
    expect(clean).not.toMatch(/on(?:error|load)/i)
    expect(clean).not.toMatch(/srcdoc/i)
    expect(clean).toContain('src="cid:abc"')
  })

  it('neutralizes entity-encoded and control-char dangerous URIs while preserving safe URIs', () => {
    const html = [
      '<a href="&#x6a;avascript:alert(1)">a</a>',
      '<a href="java\tscript:alert(2)">b</a>',
      '<a href="vbscript:msgbox(1)">c</a>',
      '<form action="data:text/html,<script>1</script>">',
      '<a href="data:text/html,hi">d</a>',
      '<a href="https://example.org">ok</a>',
      '<img src="data:image/png;base64,AAAA">'
    ].join('')
    const clean = safeBodyHtml(html)
    expect(clean).not.toMatch(/javascript:|vbscript:|data:text\/html/i)
    expect(clean).toContain('href="https://example.org"')
    expect(clean).toContain('src="data:image/png;base64,AAAA"')
  })
})
