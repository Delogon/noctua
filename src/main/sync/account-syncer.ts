import { ImapFlow, type FetchMessageObject } from 'imapflow'
import type Database from 'better-sqlite3-multiple-ciphers'
import { imapConnectOptions, type AccountRow, type MailCredentials } from '../auth/providers'
import { ensureContactStatsSynced, markContactStatsCleanIfEmpty } from '../db/repos/contacts'
import type { FetchedMessageHeaderData } from '../db/repos/message-headers'
import { metrics } from '../diagnostics/metrics'
import {
  backfillCutoff,
  isAuthFailure,
  isSearchableFolder,
  MAX_BACKFILL_BODY_BYTES,
  MAX_BODY_ATTEMPTS,
  pendingBodiesSql,
  SEARCH_BACKFILL_DAYS,
  structureHasAttachments,
  type FolderRow,
  type SyncEvents,
  type SyncState
} from './envelope-mapper'
import {
  backfillFolderBodies,
  deleteVanishedMessages,
  fetchBodyOnCmd,
  fetchMessageHeadersOnCmd,
  fetchRawSourceOnCmd,
  ingestEnvelopeBatch,
  syncFolderList,
  syncFolderOnCmd,
  type FolderSyncContext
} from './folder-sync'
import { executeQueuedOp, type QueuedOp } from './op-executor'

const BACKOFF_BASE_MS = 5_000
const BACKOFF_MAX_MS = 5 * 60_000
// In case IDLE dies silently: additionally poll INBOX regularly
const INBOX_WATCHDOG_MS = 5 * 60_000

export {
  backfillCutoff,
  isAuthFailure,
  MAX_BACKFILL_BODY_BYTES,
  MAX_BODY_ATTEMPTS,
  pendingBodiesSql,
  SEARCH_BACKFILL_DAYS,
  structureHasAttachments,
  type QueuedOp,
  type SyncEvents,
  type SyncState
}

/**
 * Syncs an account: command connection (backfill, fetches, ops) plus
 * a dedicated IDLE connection on INBOX. Reconnect with exponential backoff.
 */
export class AccountSyncer {
  private cmd: ImapFlow | null = null
  private idleConn: ImapFlow | null = null
  private stopped = false
  private backoffAttempt = 0
  private chain: Promise<unknown> = Promise.resolve()
  private idleDebounce: NodeJS.Timeout | null = null
  private wakeReconnect: (() => void) | null = null
  private pollTimer: NodeJS.Timeout | null = null
  private watchdogTimer: NodeJS.Timeout | null = null
  private needsReauth = false
  // Folder syncs not yet started — identical requests share one run
  private pendingFolderSyncs = new Map<number, Promise<void>>()
  private folders: FolderRow[] = []

  constructor(
    private readonly db: Database.Database,
    readonly account: AccountRow,
    private readonly getCredentials: () => Promise<MailCredentials>,
    private readonly events: SyncEvents
  ) {}

  start(): void {
    void this.runLoop()
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.wakeReconnect?.()
    await this.teardownConnection()
    this.events.onState('off', null)
  }

  private async teardownConnection(): Promise<void> {
    if (this.idleDebounce) {
      clearTimeout(this.idleDebounce)
      this.idleDebounce = null
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer)
      this.watchdogTimer = null
    }
    const cmd = this.cmd
    const idleConn = this.idleConn
    this.cmd = null
    this.idleConn = null
    await Promise.allSettled([cmd?.logout(), idleConn?.logout()])
  }

  /**
   * Aborts a running backoff wait (e.g. after system wakeup). Deliberately
   * ineffective in the needs-reauth state: repeated wrong logins
   * can get the account locked at the provider.
   */
  wake(): void {
    if (this.needsReauth) return
    this.wakeReconnect?.()
  }

  /** User action (RETRY, new credentials): also ends needs-reauth. */
  retryNow(): void {
    this.needsReauth = false
    this.wakeReconnect?.()
  }

  isConnected(): boolean {
    return !!this.cmd?.usable
  }

  /** Serializes work on the command connection. */
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn)
    this.chain = next.catch(() => undefined)
    return next
  }

  private async runLoop(): Promise<void> {
    while (!this.stopped) {
      try {
        this.events.onState('connecting', null)
        await this.connectAndSync()
        this.backoffAttempt = 0
        this.events.onState('idle', null)
        await this.waitForDisconnect()
      } catch (error) {
        if (this.stopped) break
        const message = error instanceof Error ? error.message : String(error)
        console.warn(`[sync:${this.account.email}] error: ${message}`)
        if (isAuthFailure(error)) {
          // No backoff loop against wrong credentials: wait until the user
          // presses RETRY or changes the credentials (retryNow / restart).
          this.needsReauth = true
          this.backoffAttempt = 0
          this.events.onState('needs-reauth', message)
        } else {
          this.events.onState('error', message)
        }
      }
      await this.teardownConnection()
      if (this.stopped) break

      if (this.needsReauth) {
        await new Promise<void>((resolve) => {
          this.wakeReconnect = resolve
        })
        this.needsReauth = false
        continue
      }
      const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** this.backoffAttempt)
      const jittered = delay * (0.7 + Math.random() * 0.6)
      this.backoffAttempt += 1
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, jittered)
        this.wakeReconnect = () => {
          clearTimeout(timer)
          resolve()
        }
      })
    }
  }

  private async connectAndSync(): Promise<void> {
    const options = await imapConnectOptions(this.account, await this.getCredentials())
    this.cmd = new ImapFlow(options)
    this.cmd.on('error', (err) => console.warn(`[sync:${this.account.email}] cmd:`, err.message))
    await this.cmd.connect()

    this.events.onState('syncing', null)
    const folders = await syncFolderList(this.db, this.account.id, this.cmd)
    this.folders = folders
    markContactStatsCleanIfEmpty(this.db, this.account.id)
    for (const folder of folders) {
      if (folder.sync_mode !== 'full') continue
      await this.enqueue(() => this.syncFolder(folder))
    }
    await metrics.timeAsync('db.contacts.ensureSynced', () =>
      ensureContactStatsSynced(this.db, this.account.id)
    )
    const inbox = folders.find((f) => f.special_use === '\\Inbox')
    // Start IDLE first; the progressive body backfill must not block new mails
    // for minutes.
    if (inbox) await this.startIdle(inbox)

    for (const folder of folders.filter(isSearchableFolder)) {
      void this.enqueue(() => this.backfillBodies(folder)).catch((error) =>
        console.warn(`[sync:${this.account.email}] Body-Backfill ${folder.path}:`, error)
      )
    }
    // Non-INBOX folders have no IDLE — catch up incrementally every 10 minutes.
    if (this.pollTimer) clearInterval(this.pollTimer)
    this.pollTimer = setInterval(() => {
      for (const folder of this.folders) {
        if (folder.sync_mode === 'full' && folder.special_use !== '\\Inbox') {
          void this.enqueueFolderSync(folder).catch((error) =>
            console.warn(`[sync:${this.account.email}] Poll ${folder.path}:`, error)
          )
        }
      }
    }, 10 * 60_000)
    // Watchdog: IDLE can die without a close event — then the INBOX would never
    // sync again. If the poll fails, the normal reconnect kicks in.
    if (this.watchdogTimer) clearInterval(this.watchdogTimer)
    this.watchdogTimer = null
    if (inbox) {
      this.watchdogTimer = setInterval(() => {
        void this.enqueueFolderSync(inbox).catch((error) =>
          console.warn(`[sync:${this.account.email}] INBOX-Watchdog:`, error)
        )
      }, INBOX_WATCHDOG_MS)
    }
  }

  /**
   * Manual refresh (refresh button/⌘K): catch up all full-sync folders
   * incrementally right away instead of waiting for IDLE or the 10-minute
   * poll — the only fast path for folders without IDLE (esp. spam).
   */
  refreshNow(): void {
    // Disconnected/backoff: waking up is enough — the reconnect syncs everything anyway.
    this.retryNow()
    if (!this.cmd) return
    // Re-read the folder list: new folders and a toggled folder sync
    // (mail.showFolders) take effect without a reconnect.
    void this.enqueue(async () => {
      if (!this.cmd) return
      this.folders = await syncFolderList(this.db, this.account.id, this.cmd)
    })
      .catch((error) => console.warn(`[sync:${this.account.email}] Ordnerliste:`, error))
      .then(() => {
        for (const folder of this.folders) {
          if (folder.sync_mode !== 'full') continue
          void this.enqueueFolderSync(folder).catch((error) =>
            console.warn(`[sync:${this.account.email}] Refresh ${folder.path}:`, error)
          )
        }
      })
  }

  /** Targeted resync of a folder (e.g. Sent right after sending). */
  resyncSpecialUse(specialUse: string): Promise<void> {
    const folder = this.folders.find((f) => f.special_use === specialUse)
    if (!folder || !this.cmd) return Promise.resolve()
    return this.enqueueFolderSync(folder)
  }

  /**
   * Enqueues a folder sync (+ body backfill). If one is already queued for the
   * folder and not yet running, both requests share
   * that run — IDLE bursts, poll and refresh no longer pile up.
   */
  private enqueueFolderSync(folder: FolderRow): Promise<void> {
    const pending = this.pendingFolderSyncs.get(folder.id)
    if (pending) return pending
    const run = this.enqueue(async () => {
      this.pendingFolderSyncs.delete(folder.id) // from now on a new request counts again
      await this.syncFolder(folder)
      if (isSearchableFolder(folder)) await this.backfillBodies(folder)
    })
    this.pendingFolderSyncs.set(folder.id, run)
    // If the run fails before it started, the entry must not get stuck
    void run.catch(() => {
      if (this.pendingFolderSyncs.get(folder.id) === run) this.pendingFolderSyncs.delete(folder.id)
    })
    return run
  }

  /**
   * Stored UIDs are only valid for the UIDVALIDITY they were synced under. If
   * the locked mailbox reports another one, a UID fetch would return a different
   * message — skip it and let the folder sync run the reset.
   */
  private uidValidityChanged(folderId: number, expected: number | null): boolean {
    const mailbox = this.cmd?.mailbox
    const live = mailbox && typeof mailbox !== 'boolean' ? Number(mailbox.uidValidity) : null
    if (expected === null || live === null || live === expected) return false
    console.warn(`[sync:${this.account.email}] UIDVALIDITY ${expected} → ${live}, fetch skipped`)
    const folder = this.folders.find((f) => f.id === folderId)
    if (folder) {
      void this.enqueueFolderSync(folder).catch((error) =>
        console.warn(`[sync:${this.account.email}] Resync ${folder.path}:`, error)
      )
    }
    return true
  }

  /** Have the folder re-reconciled after a discarded op (full backfill dedupes). */
  invalidateFolder(folderId: number): void {
    const folder = this.folders.find((f) => f.id === folderId)
    this.db
      .prepare('UPDATE folders SET uidnext = NULL, envelope_backfill_since = NULL WHERE id = ?')
      .run(folderId)
    if (!folder) return
    folder.uidnext = null
    folder.envelope_backfill_since = null
    if (this.cmd && folder.sync_mode === 'full') {
      void this.enqueueFolderSync(folder).catch((error) =>
        console.warn(`[sync:${this.account.email}] Resync ${folder.path}:`, error)
      )
    }
  }

  private async waitForDisconnect(): Promise<void> {
    await new Promise<void>((resolve) => {
      const onClose = (): void => resolve()
      this.cmd?.once('close', onClose)
      this.idleConn?.once('close', onClose)
      if (this.stopped) resolve()
    })
    if (!this.stopped) throw new Error('connection closed')
  }

  private folderSyncContext(): FolderSyncContext {
    return {
      db: this.db,
      account: this.account,
      getCmd: () => this.cmd,
      isStopped: () => this.stopped,
      events: this.events,
      uidValidityChanged: (folderId, expected) => this.uidValidityChanged(folderId, expected),
      scheduleBackfill: (folder, skippedIds) => {
        // Queue the next small pass at the back so backfill reaches >500 bodies
        // without blocking sending or archiving for minutes.
        void this.enqueue(() => this.backfillBodies(folder, skippedIds)).catch((error) =>
          console.warn(`[sync:${this.account.email}] Body-Backfill ${folder.path}:`, error)
        )
      }
    }
  }

  private syncFolder(folder: FolderRow): Promise<void> {
    return syncFolderOnCmd(this.folderSyncContext(), folder)
  }

  /** @internal Exposed for white-box sync tests. */
  ingestBatch(folder: FolderRow, messages: FetchMessageObject[]): string[] {
    return ingestEnvelopeBatch(this.db, this.account, folder, messages)
  }

  /** @internal Exposed for white-box sync tests. */
  deleteVanishedMessages(folder: FolderRow, uids: number[]): void {
    deleteVanishedMessages(this.db, this.account.id, folder, uids)
  }

  private backfillBodies(folder: FolderRow, skippedIds: number[] = []): Promise<void> {
    return backfillFolderBodies(this.folderSyncContext(), folder, skippedIds)
  }

  /** Raw RFC822 source of a message (attachment extraction). */
  fetchRawSource(messageId: number): Promise<Buffer | null> {
    return this.enqueue(() => fetchRawSourceOnCmd(this.folderSyncContext(), messageId))
  }

  /** Only envelope + full headers; doesn't load often large bodies/attachments. */
  fetchMessageHeaders(messageId: number): Promise<FetchedMessageHeaderData | null> {
    return this.enqueue(() => fetchMessageHeadersOnCmd(this.folderSyncContext(), messageId))
  }

  /** On-demand body fetch (reader opens a mail without cached content). */
  fetchBody(messageId: number): Promise<string | null> {
    return this.enqueue(() => fetchBodyOnCmd(this.folderSyncContext(), messageId))
  }

  private async startIdle(inbox: FolderRow): Promise<void> {
    const options = await imapConnectOptions(this.account, await this.getCredentials())
    this.idleConn = new ImapFlow(options)
    this.idleConn.on('error', (err) => console.warn(`[idle:${this.account.email}]`, err.message))
    await this.idleConn.connect()
    await this.idleConn.mailboxOpen(inbox.path)

    const trigger = (): void => {
      if (this.idleDebounce) clearTimeout(this.idleDebounce)
      this.idleDebounce = setTimeout(() => {
        void this.enqueueFolderSync(inbox).catch((error) =>
          console.warn(`[idle:${this.account.email}] Sync:`, error)
        )
      }, 500)
    }
    this.idleConn.on('exists', trigger)
    this.idleConn.on('expunge', trigger)
    this.idleConn.on('flags', trigger)
  }

  /** Runs a queue operation on the command connection. */
  executeOp(op: QueuedOp): Promise<void> {
    return this.enqueue(() => executeQueuedOp(this.db, this.account, this.cmd, op))
  }
}
