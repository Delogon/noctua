/**
 * Minimal raw-MIME helpers for OpenPGP (RFC 3156). Signature checks need the
 * exact bytes of the signed part, which a full parser (postal-mime) no longer
 * exposes — so the few splits needed here work on the raw buffer. Pure, no I/O.
 */

export interface MimeEntity {
  /** Raw header block (without the blank separator line) */
  headers: Buffer
  /** Raw body after the blank line */
  body: Buffer
}

export interface HeaderField {
  name: string
  value: string
}

const CRLF = Buffer.from('\r\n')

/** Splits an entity at the first empty line (CRLF CRLF or LF LF). */
export function splitEntity(raw: Buffer): MimeEntity {
  const crlf = raw.indexOf('\r\n\r\n')
  const lf = raw.indexOf('\n\n')
  if (crlf >= 0 && (lf < 0 || crlf <= lf + 1)) {
    return { headers: raw.subarray(0, crlf), body: raw.subarray(crlf + 4) }
  }
  if (lf >= 0) return { headers: raw.subarray(0, lf), body: raw.subarray(lf + 2) }
  // A header-only entity (or a body without headers) — treat it as headers
  return { headers: raw, body: Buffer.alloc(0) }
}

/** Unfolds and splits a header block; names keep their case, values are trimmed. */
export function parseHeaders(headers: Buffer): HeaderField[] {
  const fields: HeaderField[] = []
  for (const line of headers.toString('latin1').split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && fields.length > 0) {
      fields[fields.length - 1].value += ` ${line.trim()}`
      continue
    }
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    fields.push({ name: line.slice(0, colon).trim(), value: line.slice(colon + 1).trim() })
  }
  return fields
}

export function headerValue(fields: HeaderField[], name: string): string | null {
  const lower = name.toLowerCase()
  return fields.find((f) => f.name.toLowerCase() === lower)?.value ?? null
}

export interface ContentType {
  type: string
  params: Record<string, string>
}

/** "multipart/signed; protocol=\"application/pgp-signature\"; boundary=..." */
export function parseContentType(value: string | null): ContentType {
  if (!value) return { type: 'text/plain', params: {} }
  const [type, ...rest] = splitParams(value)
  const params: Record<string, string> = {}
  for (const part of rest) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const key = part.slice(0, eq).trim().toLowerCase()
    let val = part.slice(eq + 1).trim()
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      val = val.slice(1, -1).replace(/\\(.)/g, '$1')
    }
    params[key] = val
  }
  return { type: type.trim().toLowerCase(), params }
}

/** Splits at ';' outside of quoted strings. */
function splitParams(value: string): string[] {
  const parts: string[] = []
  let current = ''
  let quoted = false
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '\\' && quoted && i + 1 < value.length) {
      current += ch + value[++i]
      continue
    }
    if (ch === '"') quoted = !quoted
    if (ch === ';' && !quoted) {
      parts.push(current)
      current = ''
    } else current += ch
  }
  parts.push(current)
  return parts
}

/**
 * The parts of a multipart body as exact raw byte ranges. Per RFC 2046 the
 * CRLF before a delimiter belongs to the delimiter, not to the part — that is
 * what a detached signature over the first part of multipart/signed covers.
 */
export function splitMultipart(body: Buffer, boundary: string): Buffer[] {
  const delimiter = Buffer.from(`--${boundary}`)
  const parts: Buffer[] = []
  let start = -1
  let pos = 0
  while (pos <= body.length) {
    const found = body.indexOf(delimiter, pos)
    if (found < 0) break
    // A delimiter must start a line
    const atLineStart = found === 0 || body[found - 1] === 0x0a
    if (!atLineStart) {
      pos = found + delimiter.length
      continue
    }
    if (start >= 0) {
      let end = found
      if (end > 0 && body[end - 1] === 0x0a) end--
      if (end > 0 && body[end - 1] === 0x0d) end--
      parts.push(body.subarray(start, end))
    }
    const after = found + delimiter.length
    // Close delimiter "--boundary--"
    if (body[after] === 0x2d && body[after + 1] === 0x2d) return parts
    const lineEnd = body.indexOf(0x0a, after)
    if (lineEnd < 0) break
    start = lineEnd + 1
    pos = start
  }
  return parts
}

/** Normalises bare LF to CRLF — the canonical form signatures are made over. */
export function toCrlf(data: Buffer): Buffer {
  const text = data.toString('latin1').replace(/\r?\n/g, '\r\n')
  return Buffer.from(text, 'latin1')
}

/** Header names that describe the body; they come from the decrypted entity. */
const CONTENT_HEADERS = /^(content-|mime-version$)/i

/**
 * Builds a complete message from the outer (encrypted) message's headers and
 * the decrypted MIME entity: routing headers (From, To, Date, …) stay, the
 * body description comes from the inner entity. With protected headers
 * (`protected-headers="v1"`) the inner Subject replaces the outer placeholder.
 */
export function buildDecryptedMessage(
  outerHeaders: Buffer,
  inner: Buffer
): { source: Buffer; protectedSubject: string | null } {
  const innerEntity = splitEntity(inner)
  const innerFields = parseHeaders(innerEntity.headers)
  const innerType = parseContentType(headerValue(innerFields, 'content-type'))
  const protectedSubject =
    innerType.params['protected-headers'] === 'v1' ? headerValue(innerFields, 'subject') : null

  const outerLines = unfoldedLines(outerHeaders).filter((line) => {
    const name = line.slice(0, line.indexOf(':')).trim()
    if (CONTENT_HEADERS.test(name)) return false
    if (protectedSubject !== null && /^subject$/i.test(name)) return false
    return true
  })
  const innerLines = unfoldedLines(innerEntity.headers).filter((line) => {
    const name = line.slice(0, line.indexOf(':')).trim()
    // Only body description (+ the protected subject) from the inner entity;
    // inner From/To would let a forwarded part pose as the outer sender.
    return CONTENT_HEADERS.test(name) || (protectedSubject !== null && /^subject$/i.test(name))
  })
  const headerBlock = Buffer.from(
    ['MIME-Version: 1.0', ...outerLines, ...innerLines].join('\r\n'),
    'latin1'
  )
  return {
    source: Buffer.concat([headerBlock, CRLF, CRLF, innerEntity.body]),
    protectedSubject: protectedSubject ? decodeMimeWords(protectedSubject) : null
  }
}

/** Header lines with their folded continuations kept together (raw, not unfolded). */
function unfoldedLines(headers: Buffer): string[] {
  const lines: string[] = []
  for (const line of headers.toString('latin1').split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && lines.length > 0) lines[lines.length - 1] += `\r\n${line}`
    else if (line.includes(':')) lines.push(line)
  }
  return lines
}

function hasCodePointAboveLatin1(segment: string): boolean {
  for (let i = 0; i < segment.length; i++) {
    if (segment.charCodeAt(i) > 0xff) return true
  }
  return false
}

function decodeRawUtf8Segment(segment: string): string {
  if (!/[\u0080-\u00ff]/.test(segment) || hasCodePointAboveLatin1(segment)) return segment
  const asUtf8 = Buffer.from(segment, 'latin1').toString('utf8')
  return asUtf8.includes('\uFFFD') ? segment : asUtf8
}

/** RFC 2047 encoded words (=?utf-8?B?…?= / Q) → text; enough for a subject. */
export function decodeMimeWords(value: string): string {
  // Whitespace between two adjacent encoded words is not part of the text
  const normalized = value.replace(/(=\?[^?]+\?[bqBQ]\?[^?]*\?=)\s+(?==\?)/g, '$1')
  const wordRe = /=\?([^?]+)\?([bqBQ])\?([^?]*)\?=/g
  let out = ''
  let lastIndex = 0
  for (const match of normalized.matchAll(wordRe)) {
    const start = match.index ?? 0
    if (start > lastIndex) {
      out += decodeRawUtf8Segment(normalized.slice(lastIndex, start))
    }
    const [, charset, enc, text] = match
    const bytes =
      enc.toLowerCase() === 'b'
        ? Buffer.from(text, 'base64')
        : Buffer.from(
            text
              .replace(/_/g, ' ')
              .replace(/=([0-9a-f]{2})/gi, (_x, hex: string) =>
                String.fromCharCode(parseInt(hex, 16))
              ),
            'latin1'
          )
    try {
      out += new TextDecoder(charset.toLowerCase()).decode(bytes)
    } catch {
      out += bytes.toString('latin1')
    }
    lastIndex = start + match[0].length
  }
  if (lastIndex < normalized.length) {
    out += decodeRawUtf8Segment(normalized.slice(lastIndex))
  }
  return out
}

/** Content-Transfer-Encoding decoding for the armored payload part. */
export function decodeTransferEncoding(body: Buffer, encoding: string | null): Buffer {
  const enc = (encoding ?? '7bit').toLowerCase().trim()
  if (enc === 'base64') return Buffer.from(body.toString('latin1').replace(/\s+/g, ''), 'base64')
  if (enc === 'quoted-printable') {
    const text = body
      .toString('latin1')
      .replace(/=\r?\n/g, '')
      .replace(/=([0-9a-f]{2})/gi, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    return Buffer.from(text, 'latin1')
  }
  return body
}

export interface AutocryptHeader {
  addr: string
  preferEncrypt: 'mutual' | 'nopreference'
  keydata: Uint8Array
}

/**
 * Autocrypt header (Autocrypt Level 1): `addr=…; [prefer-encrypt=mutual;] keydata=…`.
 * Unknown critical attributes (no leading underscore) make the header invalid.
 */
export function parseAutocryptHeader(value: string): AutocryptHeader | null {
  const attrs: Record<string, string> = {}
  for (const part of value.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    attrs[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim()
  }
  const known = new Set(['addr', 'prefer-encrypt', 'keydata', 'type'])
  for (const key of Object.keys(attrs)) {
    if (!known.has(key) && !key.startsWith('_')) return null
  }
  if (attrs.type && attrs.type !== '1') return null
  const addr = attrs.addr?.toLowerCase()
  const keydata = attrs.keydata?.replace(/\s+/g, '')
  if (!addr || !keydata) return null
  const bytes = Buffer.from(keydata, 'base64')
  if (bytes.length === 0) return null
  return {
    addr,
    preferEncrypt: attrs['prefer-encrypt'] === 'mutual' ? 'mutual' : 'nopreference',
    keydata: new Uint8Array(bytes)
  }
}
