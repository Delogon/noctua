import type Database from 'better-sqlite3-multiple-ciphers'
import type { PushChannel, PushPayload } from '@shared/ipc-contract'
import type { MessageAction } from '@shared/types'
import { getSecret } from '../auth/secrets'
import { accountSecretKey, type AccountRow, type MailCredentials } from '../auth/providers'
import { msAccessToken } from '../auth/msal'
import { googleAccessToken } from '../auth/google'
import { AccountSyncer, type QueuedOp, type SyncState } from './account-syncer'
import { enqueueOp, processOpQueue } from './op-queue'
import type { FetchedMessageHeaderData } from '../db/repos/message-headers'
import { extractSentAddresses, reconcileContactStatsDelta } from '../db/repos/contacts'

type PushFn = <C extends PushChannel>(channel: C, payload: PushPayload<C>) => void

interface MessageRef {
  id: number
  account_id: number
  folder_id: number
  uid: number
  thread_key: string
}

/**
 * Since when an account has been stuck in the error state (design 3b: "… — since 11:42").
 * The backoff loop alternates error → connecting → error; the first
 * error time is kept and only cleared by a successful
 * sync (idle) or by stopping the account.
 */
export function nextErrorSince(prev: number | null, state: SyncState, now: number): number | null {
  if (state === 'idle' || state === 'off') return null
  if (state === 'error' || state === 'needs-reauth') return prev ?? now
  return prev
}

/** Manages one AccountSyncer per account and the offline-capable op queue. */
class SyncEngine {
  private db: Database.Database | null = null
  private syncers = new Map<number, AccountSyncer>()
  private states = new Map<number, { state: SyncState; detail: string | null }>()
  private errorSince = new Map<number, number>()
  private push: PushFn = () => {}

  init(db: Database.Database, push: PushFn): void {
    this.db = db
    this.push = push
  }

  startAll(): void {
    const accounts = this.db!.prepare('SELECT * FROM accounts').all() as AccountRow[]
    for (const account of accounts) this.startAccount(account)
  }

  startAccount(account: AccountRow): void {
    if (this.syncers.has(account.id)) return

    let getCredentials: () => Promise<MailCredentials>
    if (account.credential_type === 'oauth-ms') {
      // Access tokens live ~1 h — fetch fresh on every (re)connect
      getCredentials = async () => ({
        user: account.email,
        accessToken: await msAccessToken(account.email)
      })
    } else if (account.credential_type === 'oauth-google') {
      getCredentials = async () => ({
        user: account.email,
        accessToken: await googleAccessToken(account.email)
      })
    } else {
      const password = getSecret(accountSecretKey(account.id))
      if (!password) {
        this.states.set(account.id, { state: 'error', detail: 'Kein Passwort im Tresor' })
        // This error gets its timestamp too (design 3b: "since 11:42")
        if (!this.errorSince.has(account.id)) this.errorSince.set(account.id, Date.now())
        return
      }
      getCredentials = async () => ({ user: account.email, pass: password })
    }

    const syncer = new AccountSyncer(this.db!, account, getCredentials, {
      onState: (state, detail) => {
        this.states.set(account.id, { state, detail })
        const since = nextErrorSince(this.errorSince.get(account.id) ?? null, state, Date.now())
        if (since === null) this.errorSince.delete(account.id)
        else this.errorSince.set(account.id, since)
        this.push('sync:state', { accountId: account.id, state, detail })
        if (state === 'idle') void this.processQueue(account.id)
      },
      onMessagesChanged: (folderId, threadKeys) => {
        this.push('messages:changed', { accountId: account.id, folderId, threadKeys })
      }
    })
    this.syncers.set(account.id, syncer)
    syncer.start()
  }

  async stopAccount(accountId: number): Promise<void> {
    await this.syncers.get(accountId)?.stop()
    this.syncers.delete(accountId)
    this.states.delete(accountId)
    this.errorSince.delete(accountId)
  }

  async stopAll(): Promise<void> {
    await Promise.allSettled([...this.syncers.values()].map((s) => s.stop()))
    this.syncers.clear()
  }

  getState(accountId: number): {
    state: SyncState
    detail: string | null
    errorSince: number | null
  } {
    const known = this.states.get(accountId)
    return {
      state: known?.state ?? 'off',
      detail: known?.detail ?? null,
      errorSince: this.errorSince.get(accountId) ?? null
    }
  }

  /**
   * Read-only: is any account currently connecting or syncing? Used only as the
   * activity source for the performance budgets (idle vs AI-and-sync active).
   */
  hasActiveWork(): boolean {
    for (const { state } of this.states.values()) {
      if (state !== 'idle' && state !== 'off') return true
    }
    return false
  }

  wakeAll(): void {
    for (const syncer of this.syncers.values()) syncer.wake()
  }

  /**
   * Manual refresh from the UI: reconcile all accounts right away — or with
   * accountId only one (RETRY in the error state, design 3b). refreshNow also
   * wakes backoff waits, so a failed account reconnects immediately.
   */
  syncNow(accountId?: number): void {
    if (accountId !== undefined) {
      this.syncers.get(accountId)?.refreshNow()
      return
    }
    for (const syncer of this.syncers.values()) syncer.refreshNow()
  }

  /** Catch up the Sent folder promptly after a send. */
  resyncSent(accountId: number): void {
    void this.syncers
      .get(accountId)
      ?.resyncSpecialUse('\\Sent')
      .catch((error) => console.warn(`[sync] Sent-Resync (Konto ${accountId}):`, error))
  }

  /**
   * An account's credentials changed (password in the vault): restart the
   * syncer so it reads the new secret and leaves needs-reauth.
   */
  async credentialsChanged(secretKey: string): Promise<void> {
    const accounts = this.db!.prepare('SELECT * FROM accounts').all() as AccountRow[]
    const account = accounts.find((a) => accountSecretKey(a.id) === secretKey)
    if (!account || !this.syncers.has(account.id)) return
    await this.stopAccount(account.id)
    this.startAccount(account)
  }

  async fetchRawSource(messageId: number): Promise<Buffer | null> {
    const row = this.db!.prepare('SELECT account_id FROM messages WHERE id = ?').get(messageId) as
      { account_id: number } | undefined
    if (!row) return null
    const syncer = this.syncers.get(row.account_id)
    if (!syncer) return null
    return syncer.fetchRawSource(messageId)
  }

  async fetchMessageHeaders(messageId: number): Promise<FetchedMessageHeaderData | null> {
    const row = this.db!.prepare('SELECT account_id FROM messages WHERE id = ?').get(messageId) as
      { account_id: number } | undefined
    if (!row) return null
    const syncer = this.syncers.get(row.account_id)
    if (!syncer) return null
    // Headers are small and only cached once per message. Artificially
    // "timing out" the underlying IMAP command would not abort it,
    // but merely lose a later successful result.
    return syncer.fetchMessageHeaders(messageId)
  }

  async fetchBody(messageId: number): Promise<void> {
    const row = this.db!.prepare('SELECT account_id FROM messages WHERE id = ?').get(messageId) as
      { account_id: number } | undefined
    if (!row) return
    const syncer = this.syncers.get(row.account_id)
    if (!syncer) return
    await Promise.race([
      syncer.fetchBody(messageId),
      new Promise((resolve) => setTimeout(resolve, 15_000))
    ])
  }

  /**
   * Optimistic action: DB and UI immediately, IMAP via the op queue.
   * j/k/e must never feel like network latency.
   */
  applyAction(messageIds: number[], action: MessageAction): void {
    const db = this.db!
    const placeholders = messageIds.map(() => '?').join(',')
    const refs = db
      .prepare(
        `SELECT id, account_id, folder_id, uid, thread_key FROM messages WHERE id IN (${placeholders})`
      )
      .all(...messageIds) as MessageRef[]
    if (refs.length === 0) return

    const groups = new Map<string, MessageRef[]>()
    for (const ref of refs) {
      const key = `${ref.account_id}:${ref.folder_id}`
      groups.set(key, [...(groups.get(key) ?? []), ref])
    }

    const touchedAccounts = new Set<number>()

    const tx = db.transaction(() => {
      for (const [, group] of groups) {
        const { account_id, folder_id } = group[0]
        const ids = group.map((r) => r.id)
        const uids = group.map((r) => r.uid)
        const idPlaceholders = ids.map(() => '?').join(',')
        const provider = (
          db.prepare('SELECT provider FROM accounts WHERE id = ?').get(account_id) as {
            provider: string
          }
        ).provider

        const deleteWithContactStats = (): void => {
          const folderRow = db
            .prepare('SELECT special_use FROM folders WHERE id = ?')
            .get(folder_id) as { special_use: string | null } | undefined
          const specialUse = folderRow?.special_use ?? null
          const deletedRows = db
            .prepare(`SELECT from_addr, to_json FROM messages WHERE id IN (${idPlaceholders})`)
            .all(...ids) as Array<{ from_addr: string | null; to_json: string | null }>
          db.prepare(`DELETE FROM messages WHERE id IN (${idPlaceholders})`).run(...ids)

          const inboxAddrs: string[] = []
          const sentAddrs: string[] = []
          const displayNameAddrs: string[] = []
          for (const row of deletedRows) {
            if (row.from_addr !== null) {
              displayNameAddrs.push(row.from_addr)
              if (specialUse === '\\Inbox') inboxAddrs.push(row.from_addr)
            }
            if (specialUse === '\\Sent') {
              for (const addr of extractSentAddresses(row.to_json)) sentAddrs.push(addr)
            }
          }
          if (inboxAddrs.length > 0 || sentAddrs.length > 0 || displayNameAddrs.length > 0) {
            reconcileContactStatsDelta(db, account_id, {
              inboxAddrs,
              sentAddrs,
              displayNameAddrs,
              inboxMayDecrease: inboxAddrs.length > 0
            })
          }
        }

        let op: { kind: QueuedOp['kind']; payload: QueuedOp['payload'] } | null = null
        if (action === 'markRead' || action === 'markUnread') {
          db.prepare(`UPDATE messages SET seen = ? WHERE id IN (${idPlaceholders})`).run(
            action === 'markRead' ? 1 : 0,
            ...ids
          )
          op = {
            kind: 'setFlags',
            payload:
              action === 'markRead'
                ? { folderId: folder_id, uids, add: ['\\Seen'] }
                : { folderId: folder_id, uids, remove: ['\\Seen'] }
          }
        } else if (action === 'flag' || action === 'unflag') {
          db.prepare(`UPDATE messages SET flagged = ? WHERE id IN (${idPlaceholders})`).run(
            action === 'flag' ? 1 : 0,
            ...ids
          )
          op = {
            kind: 'setFlags',
            payload:
              action === 'flag'
                ? { folderId: folder_id, uids, add: ['\\Flagged'] }
                : { folderId: folder_id, uids, remove: ['\\Flagged'] }
          }
        } else if (action === 'archive') {
          deleteWithContactStats()
          op =
            provider === 'gmail'
              ? { kind: 'delete', payload: { folderId: folder_id, uids } }
              : {
                  kind: 'move',
                  payload: { folderId: folder_id, uids, targetSpecialUse: '\\Archive' }
                }
        } else if (action === 'notSpam') {
          deleteWithContactStats()
          op = {
            kind: 'move',
            payload: { folderId: folder_id, uids, targetSpecialUse: '\\Inbox' }
          }
        } else if (action === 'spam') {
          deleteWithContactStats()
          op = {
            kind: 'move',
            payload: { folderId: folder_id, uids, targetSpecialUse: '\\Junk' }
          }
        } else if (action === 'delete') {
          deleteWithContactStats()
          op = {
            kind: 'move',
            payload: { folderId: folder_id, uids, targetSpecialUse: '\\Trash' }
          }
        }
        if (op) {
          enqueueOp(db, account_id, op.kind, op.payload)
          touchedAccounts.add(account_id)
        }
      }
    })
    tx()

    for (const [, group] of groups) {
      this.push('messages:changed', {
        accountId: group[0].account_id,
        folderId: group[0].folder_id,
        threadKeys: [...new Set(group.map((r) => r.thread_key))]
      })
    }
    for (const accountId of touchedAccounts) void this.processQueue(accountId)
  }

  private processing = new Set<number>()
  private reprocess = new Set<number>()

  private async processQueue(accountId: number): Promise<void> {
    if (this.processing.has(accountId)) {
      // Don't leave ops enqueued during the run lying around until the next idle
      this.reprocess.add(accountId)
      return
    }
    const syncer = this.syncers.get(accountId)
    if (!syncer) return
    this.processing.add(accountId)
    try {
      await processOpQueue(this.db!, accountId, syncer, this.push)
    } catch (error) {
      console.warn(`[ops] Queue-Lauf (Konto ${accountId}) abgebrochen:`, error)
    } finally {
      this.processing.delete(accountId)
    }
    if (this.reprocess.delete(accountId)) void this.processQueue(accountId)
  }
}

export const syncEngine = new SyncEngine()
