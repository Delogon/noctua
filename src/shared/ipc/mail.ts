import { z } from 'zod'
import {
  draftItemSchema,
  folderListItemSchema,
  messageActionSchema,
  messageDetailSchema,
  messageHeaderDetailsSchema,
  semanticSearchHitSchema,
  semanticSearchIndexSchema,
  taskItemSchema,
  threadListItemSchema
} from '../types'
import { davContactsStatusSchema } from '../contacts-types'
import {
  MAX_OUTGOING_ATTACHMENTS,
  outgoingAttachmentSchema,
  resolvedAttachmentSchema
} from '../outgoing-attachments'

export const mailInvokeContract = {
  'threads:list': {
    input: z.object({
      limit: z.number().int().min(1).max(500).default(200),
      accountId: z.number().int().optional(),
      mbox: z.enum(['inbox', 'sent', 'spam']).default('inbox'),
      // Folder view: a specific folder instead of the unified view
      folderId: z.number().int().positive().optional()
    }),
    output: z.object({ threads: z.array(threadListItemSchema) })
  },
  'folders:list': {
    input: z.void(),
    output: z.object({ folders: z.array(folderListItemSchema) })
  },
  'threads:mboxCounts': {
    input: z.object({ accountId: z.number().int().optional() }),
    output: z.object({ inbox: z.number(), sent: z.number(), spam: z.number() })
  },
  'threads:get': {
    input: z.object({ threadKey: z.string().max(512) }),
    output: z.object({ messages: z.array(messageDetailSchema) })
  },
  'messages:details': {
    input: z.object({ messageId: z.number().int().positive() }),
    output: messageHeaderDetailsSchema
  },
  'messages:action': {
    input: z.object({
      messageIds: z.array(z.number()).min(1).max(1000),
      action: messageActionSchema
    }),
    output: z.object({ ok: z.literal(true) })
  },
  'search:semantic': {
    input: z.object({
      q: z.string().trim().min(1).max(500),
      limit: z.number().int().min(1).max(100).default(20),
      accountId: z.number().int().optional()
    }),
    output: z.object({
      hits: z.array(semanticSearchHitSchema),
      index: semanticSearchIndexSchema,
      mode: z.enum(['hybrid', 'fulltext'])
    })
  },
  'sync:trigger': {
    // Without accountId: all accounts; with: just one (RETRY in error state, 3b)
    input: z.object({ accountId: z.number().int().optional() }).optional(),
    output: z.object({ ok: z.literal(true) })
  },
  'compose:send': {
    input: z.object({
      accountId: z.number(),
      to: z.array(z.string().email().max(320)).min(1).max(50),
      cc: z.array(z.string().email().max(320)).max(50).default([]),
      bcc: z.array(z.string().email().max(320)).max(50).default([]),
      subject: z.string().max(500),
      textBody: z.string().max(500_000),
      htmlBody: z.string().max(1_000_000).optional(),
      replyToMessageId: z.number().optional(),
      /** OpenPGP: omitted = automatic, true/false = composer toggle */
      encrypt: z.boolean().optional(),
      /** Added files and, for a forward, attachments carried over from the original */
      attachments: z.array(outgoingAttachmentSchema).max(MAX_OUTGOING_ATTACHMENTS).optional()
    }),
    output: z.object({ outboxId: z.number(), sendAt: z.number() })
  },
  'drafts:list': {
    input: z.void(),
    output: z.object({ drafts: z.array(draftItemSchema) })
  },
  'drafts:save': {
    input: z.object({
      threadKey: z.string().min(1).max(512),
      text: z.string().min(1).max(500_000),
      html: z.string().max(1_000_000).default('')
    }),
    output: z.object({ ok: z.literal(true) })
  },
  'drafts:delete': {
    input: z.object({ threadKey: z.string().min(1).max(512) }),
    output: z.object({ ok: z.boolean() })
  },
  'outbox:sendNow': {
    input: z.object({ outboxId: z.number() }),
    output: z.object({ ok: z.boolean() })
  },
  'outbox:cancel': {
    input: z.object({ outboxId: z.number() }),
    output: z.object({
      ok: z.boolean(),
      accountId: z.number().nullable(),
      draft: z
        .object({
          to: z.array(z.string()),
          cc: z.array(z.string()),
          bcc: z.array(z.string()),
          subject: z.string(),
          textBody: z.string(),
          htmlBody: z.string().optional(),
          replyToMessageId: z.number().optional(),
          attachments: z.array(resolvedAttachmentSchema).optional()
        })
        .nullable()
    })
  },
  'rules:draft': {
    input: z.object({ text: z.string().min(3).max(1500) }),
    output: z.object({ name: z.string(), description: z.string(), ruleJson: z.string() })
  },
  'rules:save': {
    input: z.object({
      name: z.string().max(80),
      description: z.string().max(300),
      sourceText: z.string().max(1500),
      ruleJson: z.string().max(4000)
    }),
    output: z.object({ id: z.number() })
  },
  'rules:list': {
    input: z.void(),
    output: z.object({
      rules: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          description: z.string().nullable(),
          enabled: z.boolean(),
          hits: z.number(),
          /** AI condition of the rule (decision model), otherwise null */
          aiCondition: z.string().nullable()
        })
      )
    })
  },
  'rules:toggle': {
    input: z.object({ id: z.number(), enabled: z.boolean() }),
    output: z.object({ ok: z.literal(true) })
  },
  'rules:delete': {
    input: z.object({ id: z.number() }),
    output: z.object({ ok: z.literal(true) })
  },
  'contacts:suggest': {
    input: z.object({
      q: z.string().min(1).max(200),
      limit: z.number().int().min(1).max(20).default(8)
    }),
    output: z.object({
      contacts: z.array(z.object({ addr: z.string(), name: z.string().nullable() }))
    })
  },
  // CardDAV contacts (phase 3.1, read-only) per calendar account
  'contacts:dav:status': {
    input: z.object({ accountId: z.number().int() }),
    output: davContactsStatusSchema
  },
  // "Sync contacts" on/off; on = discovery against the account's server
  'contacts:dav:setSync': {
    input: z.object({ accountId: z.number().int(), enabled: z.boolean() }),
    output: z.object({ addressBookCount: z.number() })
  },
  'contacts:dav:setAddressBook': {
    input: z.object({ addressBookId: z.number().int(), enabled: z.boolean() }),
    output: z.object({ ok: z.literal(true) })
  },
  'contacts:preferredAccount': {
    input: z.object({ addr: z.string().email().max(320) }),
    output: z.object({ accountId: z.number().int().nullable() })
  },
  'attachments:save': {
    input: z.object({ attachmentId: z.number() }),
    output: z.object({ savedPath: z.string().nullable() })
  },
  'messages:inlineImages': {
    input: z.object({ messageId: z.number() }),
    output: z.object({ images: z.record(z.string(), z.string()) })
  },
  'images:allowSender': {
    input: z.object({ addr: z.string().max(500), allow: z.boolean() }),
    output: z.object({ ok: z.literal(true) })
  },
  'tasks:list': {
    input: z.object({ status: z.enum(['open', 'done']) }),
    output: z.object({ tasks: z.array(taskItemSchema), openCount: z.number() })
  },
  'tasks:decideSuggestion': {
    input: z.object({ threadKey: z.string().max(512), accept: z.boolean() }),
    output: z.object({ ok: z.literal(true) })
  },
  'tasks:update': {
    input: z.object({ id: z.number(), status: z.enum(['open', 'done', 'dismissed']) }),
    output: z.object({ ok: z.literal(true) })
  },
  'tasks:sync:get': {
    input: z.void(),
    output: z.object({
      calendarId: z.number().nullable(),
      lists: z.array(
        z.object({
          calendarId: z.number(),
          accountId: z.number(),
          accountName: z.string(),
          name: z.string()
        })
      )
    })
  },
  'tasks:sync:set': {
    input: z.object({ calendarId: z.number().int().positive().nullable() }),
    output: z.object({ ok: z.literal(true) })
  },
  'followups:list': {
    input: z.void(),
    output: z.object({
      items: z.array(
        z.object({
          messageId: z.number(),
          threadKey: z.string(),
          accountId: z.number(),
          subject: z.string().nullable(),
          toAddrs: z.array(z.string()),
          sentAt: z.number(),
          daysWaiting: z.number(),
          nudgeDraft: z.string().nullable(),
          nudgedAt: z.number().nullable()
        })
      )
    })
  },
  'followups:markNudged': {
    input: z.object({ messageId: z.number().int() }),
    output: z.object({ ok: z.literal(true) })
  },
  'followups:saveNudge': {
    input: z.object({ messageId: z.number().int(), draft: z.string().max(10_000) }),
    output: z.object({ ok: z.literal(true) })
  },
  'followups:draftNudge': {
    // idea: edited text/dictation from the nudge composer — the owl reworks
    // the follow-up from it (⌘J) without losing the meaning.
    input: z.object({ messageId: z.number().int(), idea: z.string().max(10_000).optional() }),
    output: z.object({ draftId: z.string() })
  },
  'followups:dismiss': {
    input: z.object({ messageId: z.number() }),
    output: z.object({ ok: z.literal(true) })
  },
  // Spell checking (Hunspell DE+EN in the main process): batch check plus
  // suggestions for a single word — the renderer caches both.
  'spell:check': {
    input: z.object({ words: z.array(z.string().min(1).max(120)).max(2000) }),
    output: z.object({ misspelled: z.array(z.string().max(120)) })
  },
  'spell:suggest': {
    input: z.object({ word: z.string().min(1).max(120) }),
    output: z.object({ suggestions: z.array(z.string().max(120)).max(5) })
  }
} as const
