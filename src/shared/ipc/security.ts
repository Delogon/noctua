import { z } from 'zod'

const threatLevelSchema = z.enum(['none', 'suspicious', 'high'])
const threatVerdictSchema = z.object({
  level: threatLevelSchema,
  /** Model score 0 (inconspicuous) … 2, null without a decision model */
  ai: z.number().nullable(),
  /** Sum of the local signal weights */
  heuristic: z.number()
})
const mailSecuritySchema = z.object({
  phishing: threatVerdictSchema,
  spam: threatVerdictSchema,
  /** local signals, e.g. "reply_to_differs", "link_mismatch:2", "homoglyph_sender" */
  signals: z.array(z.string().max(60)).max(30),
  model: z.string().max(200).nullable(),
  canCheck: z.boolean(),
  inJunk: z.boolean()
})

export const securityInvokeContract = {
  // Spam/phishing assessment of a mail: local rules (always) + decision model (if present)
  'security:get': {
    input: z.object({ messageId: z.number().int() }),
    output: z.object({ security: mailSecuritySchema.nullable() })
  },
  // Standalone check with the decision model (local only, decision model only)
  'security:check': {
    input: z.object({ messageId: z.number().int() }),
    output: z.object({ security: mailSecuritySchema.nullable() })
  },
  'appLock:status': {
    input: z.void(),
    output: z.object({
      enabled: z.boolean(),
      available: z.boolean(),
      /** an unlock password is set (the fallback when Touch ID is not there) */
      hasPassword: z.boolean(),
      locked: z.boolean(),
      minutes: z.number()
    })
  },
  'appLock:unlock': {
    /** no password = Touch ID */
    input: z.object({ password: z.string().max(1024).optional() }).optional(),
    output: z.object({
      ok: z.boolean(),
      error: z.enum(['unavailable', 'failed', 'wait']).optional(),
      retryAfter: z.number().optional()
    })
  },
  'appLock:configure': {
    input: z.object({
      enabled: z.boolean().optional(),
      minutes: z.number().int().optional(),
      password: z.string().max(1024).optional()
    }),
    output: z.object({ ok: z.boolean(), error: z.string().optional() })
  },
  'appLock:lockNow': {
    input: z.void(),
    output: z.object({ ok: z.literal(true) })
  },
  // ── OpenPGP keys (private key material never crosses IPC outward) ──
  'pgp:keys': {
    input: z.void(),
    output: z.object({
      own: z.array(
        z.object({
          fingerprint: z.string(),
          accountId: z.number().nullable(),
          userIds: z.array(z.string()),
          createdAt: z.number(),
          backedUpAt: z.number().nullable(),
          /** ms epoch; null = never expires */
          expiresAt: z.number().nullable(),
          /** has the ML-KEM-768+X25519 (RFC 9980) encryption subkey */
          postQuantum: z.boolean(),
          origin: z.enum(['generated', 'imported', 'unknown'])
        })
      ),
      peers: z.array(
        z.object({
          address: z.string(),
          fingerprint: z.string(),
          source: z.enum(['autocrypt', 'manual', 'wkd', 'keyserver', 'carddav']),
          preferEncrypt: z.enum(['mutual', 'nopreference']),
          firstSeen: z.number(),
          lastSeen: z.number(),
          verified: z.boolean()
        })
      )
    })
  },
  /** Composer: which recipients have a key, would the mail go out encrypted. */
  'pgp:recipients': {
    input: z.object({
      accountId: z.number(),
      recipients: z.array(z.string().email().max(320)).max(150),
      encrypt: z.boolean().optional(),
      /** false = only keys already on this device (no network) */
      lookup: z.boolean().default(true)
    }),
    output: z.object({
      possible: z.boolean(),
      encrypt: z.boolean(),
      missingOwnKey: z.boolean(),
      /** encrypted, and every key used is post-quantum (RFC 9980) */
      postQuantum: z.boolean(),
      recipients: z.array(
        z.object({
          address: z.string(),
          state: z.enum(['key', 'missing']),
          /** the key replaced an earlier one within 30 days (ms epoch) */
          keyChangedAt: z.number().nullable()
        })
      ),
      /** The organization requires encryption: sending unencrypted is not offered */
      required: z.boolean().default(false),
      /** OpenPGP, or S/MIME when everyone has a certificate instead */
      method: z.enum(['pgp', 'smime']).nullable()
    })
  },
  'pgp:generate': {
    input: z.object({ accountId: z.number() }),
    output: z.object({ fingerprint: z.string() })
  },
  'pgp:importOwn': {
    input: z.object({
      accountId: z.number().nullable(),
      armored: z.string().max(1_000_000),
      passphrase: z.string().max(1000).optional()
    }),
    output: z.object({ fingerprint: z.string(), expiresAt: z.number().nullable() })
  },
  'pgp:extend': {
    input: z.object({ fingerprint: z.string().regex(/^[0-9A-F]{40,64}$/) }),
    output: z.object({ fingerprint: z.string(), expiresAt: z.number().nullable() })
  },
  /** Adds the post-quantum encryption subkey to an own key (same fingerprint). */
  'pgp:addPostQuantum': {
    input: z.object({ fingerprint: z.string().regex(/^[0-9A-F]{40,64}$/) }),
    output: z.object({ fingerprint: z.string() })
  },
  'pgp:importPeer': {
    input: z.object({ armored: z.string().max(1_000_000) }),
    output: z.object({ addresses: z.array(z.string()) })
  },
  // S/MIME: own certificates (imported from .p12/.pfx); private keys stay in main
  'smime:certs': {
    input: z.void(),
    output: z.object({
      certs: z.array(
        z.object({
          fingerprint: z.string(),
          accountId: z.number().nullable(),
          addresses: z.array(z.string()),
          subject: z.string(),
          issuer: z.string(),
          notAfter: z.number()
        })
      )
    })
  },
  'smime:importP12': {
    // base64 of the file; .p12 files are a few KB
    input: z.object({ data: z.string().max(2_000_000), password: z.string().max(500) }),
    output: z.object({ fingerprint: z.string(), addresses: z.array(z.string()) })
  },
  'smime:delete': {
    input: z.object({ fingerprint: z.string().regex(/^[0-9A-F]{64}$/) }),
    output: z.object({ ok: z.literal(true) })
  },
  'pgp:deleteOwn': {
    input: z.object({ fingerprint: z.string().regex(/^[0-9A-F]{40,64}$/) }),
    output: z.object({ ok: z.literal(true) })
  },
  'pgp:exportPublic': {
    input: z.object({ fingerprint: z.string().regex(/^[0-9A-F]{40,64}$/) }),
    output: z.object({ savedPath: z.string().nullable() })
  },
  'pgp:exportBackup': {
    input: z.object({ fingerprint: z.string().regex(/^[0-9A-F]{40,64}$/) }),
    output: z.object({ savedPath: z.string().nullable(), recoveryCode: z.string().nullable() })
  }
} as const
