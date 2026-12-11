import { UserError } from '@shared/errors'
import type { IpcHandlers, PushFn } from '@shared/ipc-contract'
import type { mailInvokeContract } from '@shared/ipc/mail'
import { startDraftNudge } from '../../ai/drafts'
import { followupRadar } from '../../ai/followups'
import { noteForegroundActivity } from '../../ai/local-resource-gate'
import { draftRule } from '../../ai/rules'
import { contactsStatus, setAddressBookEnabled, setContactsSync } from '../../contacts/accounts'
import { deleteSetting, getDb, setSetting } from '../../db'
import { preferredAccountForContact, suggestContacts } from '../../db/repos/contacts'
import { deleteDraft, listDrafts, saveDraft } from '../../db/repos/drafts'
import { getMessageHeaderDetails, storeMessageHeaderDetails } from '../../db/repos/message-headers'
import { deleteRule, listRules, saveRule, toggleRule } from '../../db/repos/rules'
import { countOpenTasks, decideSuggestion, listTasks, updateTaskStatus } from '../../db/repos/tasks'
import {
  getThreadMessages,
  imagesAllowKey,
  listFolders,
  listThreads,
  mboxCounts
} from '../../db/repos/threads'
import { getInlineImages, resolveOutgoingAttachments, saveAttachment } from '../../mail/attachments'
import { encryptionRequired } from '../../org-policy'
import { EncryptionUnavailableError, planEncryption } from '../../mail-security'
import { searchSemantic } from '../../search'
import { outboxWorker } from '../../smtp/outbox'
import { getSpellEngine } from '../../spell'
import { ensureStartupStage } from '../../startup/stages'
import { syncEngine } from '../../sync/engine'
import { listTaskLists, setTasksSyncCalendar, targetCalendar } from '../../tasks/caldav-sync'

export type MailHandlers = Pick<IpcHandlers, keyof typeof mailInvokeContract>

export function createMailHandlers(getPush: () => PushFn): MailHandlers {
  return {
    'threads:list': ({ limit, accountId, mbox, folderId }) => ({
      threads: listThreads(getDb(), limit, accountId, mbox, folderId)
    }),

    'folders:list': () => ({ folders: listFolders(getDb()) }),

    'threads:mboxCounts': ({ accountId }) => mboxCounts(getDb(), accountId),

    'threads:get': async ({ threadKey }) => {
      noteForegroundActivity()
      const db = getDb()
      let messages = getThreadMessages(db, threadKey)
      const missing = messages.filter((m) => m.bodyState === 'none')
      if (missing.length > 0) {
        // Opening a thread with uncached bodies is user-invoked: the IMAP stage
        // must run now, never after an inbox signal that already happened.
        ensureStartupStage('network')
        await Promise.allSettled(missing.map((m) => syncEngine.fetchBody(m.id)))
        messages = getThreadMessages(db, threadKey)
      }
      return { messages }
    },

    'messages:details': async ({ messageId }) => {
      const db = getDb()
      let details = getMessageHeaderDetails(db, messageId)
      if (!details) throw new UserError('Nachricht nicht gefunden')
      if (!details.technicalAvailable) {
        try {
          const fetched = await syncEngine.fetchMessageHeaders(messageId)
          if (fetched) {
            storeMessageHeaderDetails(db, messageId, fetched)
            details = getMessageHeaderDetails(db, messageId) ?? details
          }
        } catch (error) {
          console.warn(
            `[headers] Details für Nachricht ${messageId} derzeit nicht verfügbar:`,
            error instanceof Error ? error.message : String(error)
          )
        }
      }
      return details
    },

    'messages:action': ({ messageIds, action }) => {
      // User-invoked: the local action applies anyway (ops are persisted), but the
      // staged IMAP stage is started now so the op leaves immediately.
      ensureStartupStage('network')
      syncEngine.applyAction(messageIds, action)
      return { ok: true }
    },

    'search:semantic': ({ q, limit, accountId }) =>
      searchSemantic(getDb(), { q, limit, accountId }),

    'sync:trigger': (input) => {
      // User-invoked: never wait for the startup inbox signal.
      ensureStartupStage('network')
      // Wakes disconnected connections AND immediately syncs connected accounts —
      // important for folders without IDLE (esp. spam), which otherwise wait for
      // the 10-minute poll. With accountId only one account (RETRY on error state, Design 3b).
      syncEngine.syncNow(input?.accountId)
      return { ok: true }
    },

    'compose:send': async ({
      accountId,
      to,
      cc,
      bcc,
      subject,
      textBody,
      htmlBody,
      replyToMessageId,
      encrypt,
      attachments
    }) => {
      // Encryption switched on explicitly: refuse right away (composer shows it)
      // instead of failing in the outbox after the undo window.
      if (encrypt === true || encryptionRequired()) {
        const plan = await planEncryption(getDb(), {
          accountId,
          recipients: [...to, ...cc, ...bcc],
          encrypt,
          lookup: false
        })
        if (!plan.encrypt) {
          throw new EncryptionUnavailableError(
            plan.recipients.filter((r) => r.state === 'missing').map((r) => r.address),
            plan.missingOwnKey
          )
        }
      }
      // Resolve before queuing: a missing or oversized attachment fails here,
      // visibly in the composer, not in the outbox after the undo window.
      const resolved =
        attachments && attachments.length > 0
          ? await resolveOutgoingAttachments(getDb(), attachments)
          : []
      return outboxWorker.enqueue(accountId, {
        to,
        cc,
        bcc,
        subject,
        textBody,
        htmlBody,
        replyToMessageId,
        ...(encrypt !== undefined ? { encrypt } : {}),
        ...(resolved.length > 0 ? { attachments: resolved } : {})
      })
    },

    'outbox:cancel': ({ outboxId }) => outboxWorker.cancel(outboxId),
    'outbox:sendNow': ({ outboxId }) => outboxWorker.sendNow(outboxId),

    'rules:draft': async ({ text }) => {
      const draft = await draftRule(getDb(), text)
      return {
        name: draft.name,
        description: draft.description,
        ruleJson: JSON.stringify(draft.rule)
      }
    },

    'rules:save': (input) => saveRule(getDb(), input),

    'rules:list': () => ({ rules: listRules(getDb()) }),

    'rules:toggle': ({ id, enabled }) => {
      toggleRule(getDb(), id, enabled)
      return { ok: true }
    },

    'rules:delete': ({ id }) => {
      deleteRule(getDb(), id)
      return { ok: true }
    },

    'contacts:suggest': ({ q, limit }) => ({ contacts: suggestContacts(getDb(), q, limit) }),

    'contacts:dav:status': ({ accountId }) => contactsStatus(getDb(), accountId),

    'contacts:dav:setSync': ({ accountId, enabled }) =>
      setContactsSync(getDb(), accountId, enabled),

    'contacts:dav:setAddressBook': ({ addressBookId, enabled }) => {
      setAddressBookEnabled(getDb(), addressBookId, enabled)
      return { ok: true }
    },

    'contacts:preferredAccount': ({ addr }) => ({
      accountId: preferredAccountForContact(getDb(), addr)
    }),

    'attachments:save': async ({ attachmentId }) => ({
      savedPath: await saveAttachment(getDb(), attachmentId)
    }),

    'messages:inlineImages': async ({ messageId }) => ({
      images: await getInlineImages(getDb(), messageId)
    }),

    'images:allowSender': ({ addr, allow }) => {
      if (allow) setSetting(imagesAllowKey(addr), '1')
      else deleteSetting(imagesAllowKey(addr), getDb())
      return { ok: true }
    },

    'tasks:list': ({ status }) => {
      const db = getDb()
      return { tasks: listTasks(db, status), openCount: countOpenTasks(db) }
    },

    'tasks:decideSuggestion': ({ threadKey, accept }) => {
      decideSuggestion(getDb(), threadKey, accept)
      getPush()('tasks:changed', {})
      return { ok: true as const }
    },

    'tasks:update': ({ id, status }) => {
      updateTaskStatus(getDb(), id, status)
      getPush()('tasks:changed', {})
      return { ok: true }
    },

    'tasks:sync:get': () => {
      const db = getDb()
      return { calendarId: targetCalendar(db)?.id ?? null, lists: listTaskLists(db) }
    },

    'tasks:sync:set': ({ calendarId }) => {
      setTasksSyncCalendar(getDb(), calendarId)
      getPush()('tasks:changed', {})
      return { ok: true as const }
    },

    'drafts:list': () => ({ drafts: listDrafts(getDb()) }),

    'drafts:save': ({ threadKey, text, html }) => {
      saveDraft(getDb(), threadKey, text, html)
      return { ok: true as const }
    },

    'drafts:delete': ({ threadKey }) => ({ ok: deleteDraft(getDb(), threadKey) }),

    'followups:list': () => ({ items: followupRadar.list() }),

    'followups:markNudged': ({ messageId }) => {
      followupRadar.markNudged(messageId)
      return { ok: true as const }
    },

    'followups:saveNudge': ({ messageId, draft }) => {
      followupRadar.saveNudge(messageId, draft)
      return { ok: true }
    },

    'followups:draftNudge': ({ messageId, idea }) =>
      startDraftNudge(getDb(), getPush(), { messageId, idea }),

    'followups:dismiss': ({ messageId }) => {
      followupRadar.dismiss(messageId)
      return { ok: true }
    },

    'spell:check': async ({ words }) => {
      const engine = await getSpellEngine()
      return { misspelled: engine.check(words) }
    },

    'spell:suggest': async ({ word }) => {
      const engine = await getSpellEngine()
      return { suggestions: engine.suggest(word) }
    }
  }
}
