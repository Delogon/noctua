import { describe, expect, it } from 'vitest'
import { linkHostMismatch, linkRisks, stripTrackingParams } from '@shared/link-check'

describe('linkRisks', () => {
  it('ignores ordinary links', () => {
    expect(linkRisks('https://www.example.org/path?q=1')).toBeNull()
    expect(linkRisks('mailto:a@example.org')).toBeNull()
    expect(linkRisks('not a url')).toBeNull()
  })

  it('flags look-alike (punycode) domains, also when written in Unicode', () => {
    expect(linkRisks('https://xn--pypal-4ve.com/login')).toEqual({
      host: 'xn--pypal-4ve.com',
      risks: ['punycode']
    })
    // Cyrillic "а" in "pаypal" is normalised to punycode by the URL parser
    expect(linkRisks('https://pаypal.com/')?.risks).toEqual(['punycode'])
  })

  it('flags bare IP addresses', () => {
    expect(linkRisks('http://192.168.10.4/invoice')?.risks).toEqual(['ipAddress'])
    expect(linkRisks('https://[2001:db8::1]/')?.risks).toEqual(['ipAddress'])
  })

  it('flags user-info that hides the real host', () => {
    expect(linkRisks('https://bank.example@evil.example/login')).toEqual({
      host: 'evil.example',
      risks: ['credentials']
    })
  })
})

describe('stripTrackingParams', () => {
  it('removes campaign and click-ID parameters, keeps the rest', () => {
    expect(
      stripTrackingParams(
        'https://shop.example/item?id=42&utm_source=mail&utm_campaign=x&fbclid=abc#top'
      )
    ).toBe('https://shop.example/item?id=42#top')
    expect(stripTrackingParams('https://shop.example/?gclid=1&mc_eid=2')).toBe(
      'https://shop.example/'
    )
  })

  it('leaves links without tracking and non-web links untouched', () => {
    const plain = 'https://example.org/a?b=c&utmx=1'
    expect(stripTrackingParams(plain)).toBe(plain)
    expect(stripTrackingParams('mailto:a@example.org?subject=utm_source')).toBe(
      'mailto:a@example.org?subject=utm_source'
    )
    expect(stripTrackingParams('::')).toBe('::')
  })
})

describe('linkHostMismatch (unchanged)', () => {
  it('still flags link text pointing elsewhere', () => {
    expect(linkHostMismatch('paypal.com', 'https://evil.example/')).toEqual({
      shown: 'paypal.com',
      actual: 'evil.example'
    })
  })
})
