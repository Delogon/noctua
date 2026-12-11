import { z } from 'zod'
import { accountSummarySchema } from '../types'

/** Sync range in days: 0 = everything, null = default (90 days list / 183 search). */
const syncDaysSchema = z.union([z.literal(0), z.number().int().min(7).max(3650)]).nullable()

export const accountsInvokeContract = {
  'accounts:add': {
    input: z.object({
      provider: z.enum(['gmail', 'imap']),
      accountName: z.string().trim().min(1).max(40),
      email: z.string().email().max(320),
      displayName: z.string().max(200).optional(),
      password: z.string().min(1).max(1000),
      imapHost: z.string().max(500).optional(),
      imapPort: z.number().int().min(1).max(65535).optional(),
      smtpHost: z.string().max(500).optional(),
      smtpPort: z.number().int().min(1).max(65535).optional(),
      syncDays: syncDaysSchema.optional()
    }),
    output: z.object({ accountId: z.number() })
  },
  'accounts:addMicrosoft': {
    input: z.object({
      accountName: z.string().trim().min(1).max(40),
      syncDays: syncDaysSchema.optional()
    }),
    output: z.object({ accountId: z.number(), email: z.string() })
  },
  'accounts:addGoogle': {
    input: z.object({
      accountName: z.string().trim().min(1).max(40),
      syncDays: syncDaysSchema.optional()
    }),
    output: z.object({ accountId: z.number(), email: z.string() })
  },
  'accounts:list': {
    input: z.void(),
    output: z.object({ accounts: z.array(accountSummarySchema) })
  },
  'accounts:update': {
    input: z.object({
      accountId: z.number().int(),
      accountName: z.string().trim().min(1).max(40).optional(),
      signature: z.string().max(5000).nullable().optional(),
      color: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .optional(),
      syncDays: syncDaysSchema.optional()
    }),
    output: z.object({ ok: z.literal(true), accountName: z.string().optional() })
  },
  // New password for a password/bridge account (needs-reauth): the login is
  // checked before the vault secret is overwritten and the syncer restarted.
  'accounts:updatePassword': {
    input: z.object({ accountId: z.number().int(), password: z.string().min(1).max(1000) }),
    output: z.object({ ok: z.literal(true) })
  },
  // Browser sign-in again for Google/Microsoft accounts (same address required).
  'accounts:reauthorize': {
    input: z.object({ accountId: z.number().int() }),
    output: z.object({ ok: z.literal(true), email: z.string() })
  },
  'accounts:remove': {
    input: z.object({ accountId: z.number() }),
    output: z.object({ ok: z.literal(true) })
  },
  // Cancels a pending browser login (design 3b: CANCEL really ends the
  // OAuth round trip — loopback server closed, invoke promise discarded).
  'accounts:cancelOAuth': {
    input: z.object({ provider: z.enum(['gmail', 'microsoft']) }),
    output: z.object({ canceled: z.boolean() })
  }
} as const
