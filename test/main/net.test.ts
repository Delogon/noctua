import { describe, expect, it } from 'vitest'
import { isLoopbackHost } from '@main/util/net'

describe('isLoopbackHost', () => {
  it('accepts localhost, ::1, bracketed [::1], and valid 127.0.0.0/8 IPv4 hosts', () => {
    expect(isLoopbackHost('localhost')).toBe(true)
    expect(isLoopbackHost('LOCALHOST ')).toBe(true)
    expect(isLoopbackHost('::1')).toBe(true)
    expect(isLoopbackHost('[::1]')).toBe(true)
    expect(isLoopbackHost('127.0.0.1')).toBe(true)
    expect(isLoopbackHost('127.255.255.254')).toBe(true)
  })

  it('rejects out-of-range octets, suffixes, remote hosts, and empty strings', () => {
    expect(isLoopbackHost('127.256.0.1')).toBe(false)
    expect(isLoopbackHost('127.0.0.1.evil.com')).toBe(false)
    expect(isLoopbackHost('localhost.evil.com')).toBe(false)
    expect(isLoopbackHost('example.com')).toBe(false)
    expect(isLoopbackHost('')).toBe(false)
  })
})
