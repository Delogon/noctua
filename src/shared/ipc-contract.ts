import { z } from 'zod'
import { calendarAccountStateSchema } from './calendar-types'
import { accountsInvokeContract } from './ipc/accounts'
import { aiInvokeContract, aiProfileSchema, aiTaskSchema } from './ipc/ai'
import { calendarInvokeContract } from './ipc/calendar'
import {
  INVOKE_CHANNEL_NAMES,
  PUSH_CHANNEL_NAMES,
  type InvokeChannelName,
  type PushChannelName
} from './ipc/channels'
import { mailInvokeContract } from './ipc/mail'
import { securityInvokeContract } from './ipc/security'
import { systemInvokeContract } from './ipc/system'

/**
 * The central IPC contract between main and renderer.
 *
 * - `invokeContract`: request/response (renderer → main via ipcRenderer.invoke).
 *   Input AND output are validated with zod on the main side — the renderer is
 *   considered less trustworthy, and the main process should never return
 *   unchecked shapes.
 * - `pushContract`: events (main → renderer via webContents.send).
 *
 * Domain invoke schemas live under `src/shared/ipc/`; add new channels there
 * and compose them here so the preload whitelist, main registrar and renderer
 * types derive automatically.
 */

export { aiProfileSchema, aiTaskSchema }

export const invokeContract = {
  ...systemInvokeContract,
  ...accountsInvokeContract,
  ...calendarInvokeContract,
  ...mailInvokeContract,
  ...aiInvokeContract,
  ...securityInvokeContract
} as const

export const pushContract = {
  'messages:changed': z.object({
    accountId: z.number(),
    folderId: z.number().nullable(),
    threadKeys: z.array(z.string())
  }),
  'ai:annotated': z.object({ messageIds: z.array(z.number()) }),
  'ai:draftChunk': z.object({
    draftId: z.string(),
    chunk: z.string(),
    done: z.boolean(),
    error: z.string().nullable().default(null),
    // Subject suggestion for new mails (SUBJECT protocol in drafts.ts)
    subject: z.string().nullable().default(null),
    compositionMode: z.enum(['dictation', 'idea']).nullable().optional(),
    // Local model is thinking before the answer arrives (ai.localThinking);
    // the composer shows progress instead of looking frozen.
    thinking: z.boolean().optional()
  }),
  'sync:state': z.object({
    accountId: z.number(),
    state: z.enum(['idle', 'connecting', 'syncing', 'error', 'needs-reauth', 'off']),
    detail: z.string().nullable()
  }),
  // Op queue: IMAP actions that permanently could not be executed
  // (dead letter) — the renderer shows a toast instead of silent loss.
  'sync:opsDead': z.object({
    accountId: z.number(),
    count: z.number(),
    reason: z.enum(['attempts', 'uidvalidity', 'no-target-folder', 'no-trash', 'folder-gone'])
  }),
  // Calendar: data has changed (calendarIds empty = calendar list/visibility)
  'calendar:changed': z.object({ accountId: z.number(), calendarIds: z.array(z.number()) }),
  'calendar:accountState': z.object({
    accountId: z.number(),
    state: calendarAccountStateSchema,
    detail: z.string().nullable()
  }),
  // Local change was not applied (conflict: server version wins, never silent overwrite)
  'calendar:conflict': z.object({
    accountId: z.number(),
    calendarId: z.number(),
    uid: z.string(),
    summary: z.string().nullable(),
    kind: z.enum(['create', 'update', 'delete']),
    reason: z.enum(['conflict', 'deleted-on-server', 'forbidden', 'attempts'])
  }),
  // CardDAV contacts (phase 3.1): an account's address books/cards were synced
  'contacts:changed': z.object({ accountId: z.number() }),
  // Click on a reminder
  'calendar:openEvent': z.object({
    objectId: z.number(),
    recurrenceId: z.string().nullable()
  }),
  'app:openThread': z.object({ threadKey: z.string() }),
  'updates:available': z.object({ latest: z.string(), url: z.string() }),
  // Downloaded and verified; installs on quit or via updates:install
  'updates:ready': z.object({ version: z.string() }),
  'app:menuAction': z.object({
    action: z.enum([
      'settings',
      'compose',
      'shortcuts',
      'addAccount',
      'search',
      'chat',
      'inbox',
      'tasks',
      'calendar',
      'waiting',
      'checkUpdates',
      // Message menu: routed to the open mail like the single-key shortcuts
      'reply',
      'replyAll',
      'forward',
      'archive',
      'delete',
      'toggleRead',
      'toggleFlag'
    ])
  }),
  'followups:changed': z.object({}),
  'tasks:changed': z.object({}),
  'diagnostics:request': z.object({ action: z.enum(['collect', 'reset']) }),
  'appLock:changed': z.object({ locked: z.boolean() }),
  'outbox:changed': z.object({
    outboxId: z.number(),
    state: z.enum(['pending', 'sending', 'sent', 'canceled', 'error', 'unknown'])
  }),
  'ai:chatChunk': z.object({
    chatId: z.string(),
    chunk: z.string(),
    done: z.boolean(),
    error: z.string().nullable().default(null),
    sources: z
      .array(z.object({ index: z.number(), threadKey: z.string(), subject: z.string().nullable() }))
      .nullable()
      .default(null)
  })
} as const

export type InvokeChannel = keyof typeof invokeContract
export type InvokeInput<C extends InvokeChannel> = z.infer<(typeof invokeContract)[C]['input']>
export type InvokeOutput<C extends InvokeChannel> = z.infer<(typeof invokeContract)[C]['output']>

export type PushChannel = keyof typeof pushContract
export type PushPayload<C extends PushChannel> = z.infer<(typeof pushContract)[C]>
export type PushFn = <C extends PushChannel>(channel: C, payload: PushPayload<C>) => void

export type IpcHandlers = {
  [C in InvokeChannel]: (input: InvokeInput<C>) => InvokeOutput<C> | Promise<InvokeOutput<C>>
}

type AssertExact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
const _assertInvokeChannels: AssertExact<InvokeChannel, InvokeChannelName> = true
const _assertPushChannels: AssertExact<PushChannel, PushChannelName> = true
void _assertInvokeChannels
void _assertPushChannels

export const INVOKE_CHANNELS: InvokeChannel[] = [...INVOKE_CHANNEL_NAMES]
export const PUSH_CHANNELS: PushChannel[] = [...PUSH_CHANNEL_NAMES]

/** Public API that the preload exposes under window.noctua. */
export interface NoctuaApi {
  invoke<C extends InvokeChannel>(channel: C, input: InvokeInput<C>): Promise<InvokeOutput<C>>
  /** Subscribes to a push event; the return value is the unsubscribe function. */
  on<C extends PushChannel>(channel: C, callback: (payload: PushPayload<C>) => void): () => void
}
