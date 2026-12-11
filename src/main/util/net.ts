/**
 * Canonical loopback host check shared across mail TLS pinning and WebDAV transport.
 * Accepts localhost, IPv6 ::1 (with or without brackets), and 127.0.0.0/8 IPv4 literals.
 */
export function isLoopbackHost(host: string): boolean {
  let normalized = host.trim().toLowerCase()
  if (normalized.startsWith('[') && normalized.endsWith(']')) {
    normalized = normalized.slice(1, -1)
  }
  if (normalized === 'localhost' || normalized === '::1') return true
  const match = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(normalized)
  if (!match) return false
  return Number(match[1]) <= 255 && Number(match[2]) <= 255 && Number(match[3]) <= 255
}
