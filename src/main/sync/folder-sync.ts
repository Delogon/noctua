import type { FetchMessageObject, ImapFlow } from 'imapflow'
import type Database from 'better-sqlite3-multiple-ciphers'
import { mapConcurrent } from '../util/async'
import { inferSpecialUses } from '@shared/folder-roles'
import type { AccountRow } from '../auth/providers'
import { applyRules } from '../ai/rules'
import {
  ensureContactStatsSynced,
  extractSentAddresses,
  markContactStatsDirty,
  reconcileContactStatsDelta
} from '../db/repos/contacts'
import {
  storeMessageHeaderDetails,
  type FetchedMessageHeaderData
} from '../db/repos/message-headers'
import { metrics } from '../diagnostics/metrics'
import { applyFlagUpdates, deleteByUids, storeBody, upsertEnvelope } from '../mail/ingest'
import type { ParsedMail } from '../mail/parser'
import { parseSecureMail, storeMessageSecurity, type MessageSecurity } from '../mail-security'
import { resetFolderForUidValidity } from './uidvalidity'
import {
  backfillCutoff,
  ENVELOPE_FETCH_OPTIONS,
  isSearchableFolder,
  mapHeaderAddresses,
  MAX_BACKFILL_BODY_BYTES,
  MAX_BODY_ATTEMPTS,
  pendingBodiesSql,
  rawHeaderBlock,
  toEnvelopeData,
  type FolderRow,
  type SyncEvents
} from './envelope-mapper'

const ENVELOPE_CHUNK = 200
const BODY_CHUNK = 10
const BODY_PASS_LIMIT = 50
const FLAG_RESYNC_WINDOW = 500

export interface FolderSyncContext {
  db: Database.Database
  account: AccountRow
  getCmd: () => ImapFlow | null
  isStopped: () => boolean
  events: SyncEvents
  uidValidityChanged: (folderId: number, expected: number | null) => boolean
  scheduleBackfill: (folder: FolderRow, skippedIds: number[]) => void
}

export async function syncFolderList(
  db: Database.Database,
  accountId: number,
  cmd: ImapFlow
): Promise<FolderRow[]> {
  const list = await cmd.list()
  const rows: FolderRow[] = []
  db.transaction(() => {
    const prevSpecialUses = new Map(
      (
        db
          .prepare('SELECT path, special_use FROM folders WHERE account_id = ?')
          .all(accountId) as Array<{ path: string; special_use: string | null }>
      ).map((row) => [row.path, row.special_use])
    )
    let contactRelevantRoleChanged = false
    const upsert = db.prepare(
      `INSERT INTO folders (account_id, path, special_use, sync_mode, delimiter)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(account_id, path) DO UPDATE SET
         special_use = excluded.special_use, sync_mode = excluded.sync_mode,
         delimiter = excluded.delimiter
       RETURNING id, path, special_use, uidvalidity, uidnext, sync_mode,
                 envelope_backfill_since, body_backfill_since`
    )
    // Folder view on: sync own folders too (envelopes in the backfill window)
    const userFolders =
      (
        db.prepare("SELECT value FROM settings WHERE key = 'mail.showFolders'").get() as
          { value: string } | undefined
      )?.value === '1'
    // Server without SPECIAL-USE: fill in roles by name — esp. Junk
    const specialUses = inferSpecialUses(list)
    list.forEach((box, i) => {
      const specialUse = specialUses[i]
      if (prevSpecialUses.has(box.path)) {
        const prev = prevSpecialUses.get(box.path) ?? null
        if (
          prev !== specialUse &&
          (prev === '\\Inbox' ||
            prev === '\\Sent' ||
            specialUse === '\\Inbox' ||
            specialUse === '\\Sent')
        ) {
          contactRelevantRoleChanged = true
        }
      }
      let syncMode = 'off'
      // Sync Junk fully: the SPAM folder filter needs the envelopes.
      // Triage/embeddings/badge stay limited to \Inbox — spam costs nothing.
      if (
        specialUse === '\\Inbox' ||
        specialUse === '\\Sent' ||
        specialUse === '\\Archive' ||
        specialUse === '\\Junk'
      )
        syncMode = 'full'
      else if (specialUse === '\\Trash') syncMode = 'flags'
      else if (specialUse === null && userFolders && !box.flags?.has('\\Noselect'))
        syncMode = 'full'
      // Gmail "All Mail" is the duplicate trap — never sync it.
      if (specialUse === '\\All' || specialUse === '\\Flagged') syncMode = 'off'
      rows.push(
        upsert.get(accountId, box.path, specialUse, syncMode, box.delimiter ?? null) as FolderRow
      )
    })
    if (contactRelevantRoleChanged) markContactStatsDirty(db, accountId)
  })()
  return rows
}

export function ingestEnvelopeBatch(
  db: Database.Database,
  account: AccountRow,
  folder: FolderRow,
  messages: FetchMessageObject[]
): string[] {
  const threadKeys = new Set<string>()
  const selectExisting = db.prepare(
    'SELECT from_addr, from_name, to_json, date, internal_date FROM messages WHERE folder_id = ? AND uid = ?'
  )
  const inboxAddrs = new Set<string>()
  const sentAddrs = new Set<string>()
  const displayNameAddrs = new Set<string>()
  let inboxMayDecrease = false
  let sentChanged = false

  // Per-message savepoint: one poison message is skipped instead of rolling
  // back the batch — otherwise UIDNEXT never advances and the folder stalls.
  const ingestOne = db.transaction((msg: FetchMessageObject) => {
    const prev = selectExisting.get(folder.id, msg.uid) as
      | {
          from_addr: string | null
          from_name: string | null
          to_json: string | null
          date: number | null
          internal_date: number | null
        }
      | undefined
    const env = toEnvelopeData(msg)
    const result = upsertEnvelope(db, account.id, folder.id, env)
    if (!result) return null
    return { result, prev, env }
  })
  const tx = db.transaction(() => {
    for (const msg of messages) {
      try {
        const outcome = ingestOne(msg)
        if (!outcome) continue
        const { result, prev, env } = outcome
        threadKeys.add(result.threadKey)

        const nextToJson = JSON.stringify(env.to)
        const sameContactFields =
          prev !== undefined &&
          prev.from_addr === env.fromAddr &&
          prev.from_name === env.fromName &&
          prev.to_json === nextToJson &&
          prev.date === env.date &&
          prev.internal_date === env.internalDate
        if (sameContactFields) continue

        if (prev?.from_addr !== null && prev?.from_addr !== undefined) {
          displayNameAddrs.add(prev.from_addr)
        }
        if (env.fromAddr !== null) {
          displayNameAddrs.add(env.fromAddr)
        }

        if (folder.special_use === '\\Inbox') {
          if (prev?.from_addr !== null && prev?.from_addr !== undefined) {
            inboxAddrs.add(prev.from_addr)
          }
          if (env.fromAddr !== null) {
            inboxAddrs.add(env.fromAddr)
          }
          if (
            prev !== undefined &&
            (prev.from_addr !== env.fromAddr || (env.date ?? 0) < (prev.date ?? 0))
          ) {
            inboxMayDecrease = true
          }
        } else if (folder.special_use === '\\Sent') {
          sentChanged = true
          if (prev?.to_json) {
            for (const addr of extractSentAddresses(prev.to_json)) sentAddrs.add(addr)
          }
          for (const recipient of env.to) sentAddrs.add(recipient.address)
        }
      } catch (error) {
        console.warn(`[sync:${account.email}] envelope uid ${msg.uid} skipped:`, error)
        metrics.count('sync.envelopesSkipped', 1)
      }
    }

    if (inboxAddrs.size > 0 || sentAddrs.size > 0 || displayNameAddrs.size > 0 || sentChanged) {
      metrics.time('db.contacts.reconcileDelta', () =>
        reconcileContactStatsDelta(db, account.id, {
          inboxAddrs,
          sentAddrs,
          displayNameAddrs,
          inboxMayDecrease,
          drainOptimisticSent: sentChanged
        })
      )
    }
  })
  metrics.time('sync.ingestBatch', tx, { messages: messages.length })
  metrics.count('sync.envelopesIngested', messages.length)
  return [...threadKeys]
}

export function deleteVanishedMessages(
  db: Database.Database,
  accountId: number,
  folder: FolderRow,
  uids: number[]
): void {
  if (uids.length === 0) return
  const uidsJson = JSON.stringify(uids)
  db.transaction(() => {
    const rows = db
      .prepare(
        'SELECT from_addr, to_json FROM messages WHERE folder_id = ? AND uid IN (SELECT value FROM json_each(?))'
      )
      .all(folder.id, uidsJson) as Array<{ from_addr: string | null; to_json: string | null }>
    deleteByUids(db, folder.id, uids)

    const inboxAddrs = new Set<string>()
    const sentAddrs = new Set<string>()
    const displayNameAddrs = new Set<string>()
    for (const row of rows) {
      if (row.from_addr !== null) {
        displayNameAddrs.add(row.from_addr)
        if (folder.special_use === '\\Inbox') inboxAddrs.add(row.from_addr)
      }
      if (folder.special_use === '\\Sent') {
        for (const addr of extractSentAddresses(row.to_json)) sentAddrs.add(addr)
      }
    }
    if (inboxAddrs.size > 0 || sentAddrs.size > 0 || displayNameAddrs.size > 0) {
      metrics.time('db.contacts.reconcileDelta', () =>
        reconcileContactStatsDelta(db, accountId, {
          inboxAddrs,
          sentAddrs,
          displayNameAddrs,
          inboxMayDecrease: inboxAddrs.size > 0
        })
      )
    }
  })()
}

async function backfillFolder(
  ctx: FolderSyncContext,
  cmd: ImapFlow,
  folder: FolderRow
): Promise<void> {
  const cutoff = backfillCutoff(ctx.account.sync_days, isSearchableFolder(folder))
  if (
    isSearchableFolder(folder) &&
    folder.envelope_backfill_since !== null &&
    folder.envelope_backfill_since <= cutoff
  ) {
    return
  }
  const uids = await cmd.search(cutoff === 0 ? { all: true } : { since: new Date(cutoff) }, {
    uid: true
  })
  const sorted = [...(uids === false ? [] : uids)].sort((a, b) => b - a)
  const known = new Set(
    (
      ctx.db.prepare('SELECT uid FROM messages WHERE folder_id = ?').all(folder.id) as Array<{
        uid: number
      }>
    ).map((row) => row.uid)
  )
  const missing = sorted.filter((uid) => !known.has(uid))

  for (let i = 0; i < missing.length; i += ENVELOPE_CHUNK) {
    if (ctx.isStopped()) return
    const chunk = missing.slice(i, i + ENVELOPE_CHUNK)
    const endChunk = metrics.span('sync.backfill.envelopeChunk')
    const messages: FetchMessageObject[] = []
    for await (const msg of cmd.fetch(chunk.join(','), ENVELOPE_FETCH_OPTIONS, { uid: true })) {
      messages.push(msg)
    }
    const threadKeys = ingestEnvelopeBatch(ctx.db, ctx.account, folder, messages)
    endChunk({ messages: messages.length })
    ctx.events.onMessagesChanged(folder.id, threadKeys)
  }
  if (isSearchableFolder(folder)) {
    ctx.db
      .prepare('UPDATE folders SET envelope_backfill_since = ? WHERE id = ?')
      .run(cutoff, folder.id)
    folder.envelope_backfill_since = cutoff
  }
}

async function incrementalSync(
  ctx: FolderSyncContext,
  cmd: ImapFlow,
  folder: FolderRow
): Promise<void> {
  // 1) New messages from the known UIDNEXT
  const endNew = metrics.span('sync.incremental.newMessages')
  const messages: FetchMessageObject[] = []
  for await (const msg of cmd.fetch(`${folder.uidnext}:*`, ENVELOPE_FETCH_OPTIONS, { uid: true })) {
    if (msg.uid >= (folder.uidnext ?? 0)) messages.push(msg)
  }
  endNew({ messages: messages.length })
  if (messages.length > 0) {
    const threadKeys = ingestEnvelopeBatch(ctx.db, ctx.account, folder, messages)
    ctx.events.onMessagesChanged(folder.id, threadKeys)
  }

  // 2) Flags + expunge in the most recent window (CONDSTORE-independent, robust)
  const known = ctx.db
    .prepare('SELECT uid FROM messages WHERE folder_id = ? ORDER BY uid DESC LIMIT ?')
    .all(folder.id, FLAG_RESYNC_WINDOW) as Array<{ uid: number }>
  if (known.length === 0) return
  const minUid = known[known.length - 1].uid
  const endFlags = metrics.span('sync.incremental.flags')
  const serverUids = new Set<number>()
  const updates: Array<{ uid: number; flags: Set<string> }> = []
  for await (const msg of cmd.fetch(`${minUid}:*`, { uid: true, flags: true }, { uid: true })) {
    serverUids.add(msg.uid)
    updates.push({ uid: msg.uid, flags: msg.flags ?? new Set() })
  }
  // Only real changes count: an unchanged window must not refresh ~500 threads
  const changedThreads = applyFlagUpdates(ctx.db, folder.id, updates)
  const vanished = known.filter((k) => !serverUids.has(k.uid)).map((k) => k.uid)
  if (vanished.length > 0) deleteVanishedMessages(ctx.db, ctx.account.id, folder, vanished)
  endFlags({
    uids: serverUids.size,
    changedThreads: changedThreads.length,
    vanished: vanished.length
  })
  if (vanished.length > 0 || changedThreads.length > 0) {
    ctx.events.onMessagesChanged(folder.id, changedThreads)
  }
}

export async function syncFolderOnCmd(ctx: FolderSyncContext, folder: FolderRow): Promise<void> {
  const cmd = ctx.getCmd()
  if (!cmd) return
  const endSpan = metrics.span('sync.folder')
  let uidValidityReset = false
  const lock = await cmd.getMailboxLock(folder.path)
  try {
    const mailbox = cmd.mailbox
    if (!mailbox || typeof mailbox === 'boolean') return
    const uidValidity = Number(mailbox.uidValidity ?? 0)

    if (folder.uidvalidity !== null && folder.uidvalidity !== uidValidity) {
      console.warn(`[sync:${ctx.account.email}] UIDVALIDITY changed for ${folder.path} — reset`)
      // Atomic (REL-3): delete + new UIDVALIDITY + cursor reset in one transaction
      resetFolderForUidValidity(ctx.db, folder.id, uidValidity)
      uidValidityReset = true
      folder.uidvalidity = uidValidity
      folder.uidnext = null
      folder.envelope_backfill_since = null
      folder.body_backfill_since = null
    }

    if (folder.uidvalidity === null) {
      // Stamp before the first backfill: ops on messages ingested now carry it
      ctx.db.prepare('UPDATE folders SET uidvalidity = ? WHERE id = ?').run(uidValidity, folder.id)
      folder.uidvalidity = uidValidity
    }

    if (folder.uidnext === null) {
      await backfillFolder(ctx, cmd, folder)
    } else {
      await incrementalSync(ctx, cmd, folder)
      // M13: existing accounts already had uidnext, but only 90 days.
      // The cursor catches up on the missing history exactly once.
      if (isSearchableFolder(folder)) await backfillFolder(ctx, cmd, folder)
    }

    ctx.db
      .prepare('UPDATE folders SET uidvalidity = ?, uidnext = ?, last_synced_at = ? WHERE id = ?')
      .run(uidValidity, mailbox.uidNext ?? folder.uidnext, Date.now(), folder.id)
    folder.uidvalidity = uidValidity
    folder.uidnext = mailbox.uidNext ?? folder.uidnext
  } finally {
    lock.release()
    endSpan()
  }
  if (uidValidityReset) {
    await metrics.timeAsync('db.contacts.ensureSynced', () =>
      ensureContactStatsSynced(ctx.db, ctx.account.id)
    )
  }
}

/** Body, attachments, search index and header details of a fetched message. */
function storeFetchedBody(
  db: Database.Database,
  messageId: number,
  source: Buffer,
  parsed: ParsedMail,
  security: MessageSecurity | null
): void {
  storeBody(db, messageId, parsed)
  storeMessageSecurity(db, messageId, security)
  storeMessageHeaderDetails(db, messageId, {
    from: parsed.from ? [parsed.from] : [],
    sender: parsed.sender ? [parsed.sender] : [],
    to: parsed.to,
    cc: parsed.cc,
    bcc: parsed.bcc ?? [],
    replyTo: parsed.replyTo,
    rawHeaders: rawHeaderBlock(source)
  })
}

function applyIngestRules(db: Database.Database, messageId: number): void {
  try {
    applyRules(db, messageId, 'ingest')
  } catch (error) {
    console.warn('[rules]', error)
  }
}

/** Assumes the message's mailbox is already locked/selected. */
async function fetchBodyInSelectedMailbox(
  db: Database.Database,
  cmd: ImapFlow,
  messageId: number
): Promise<string | null> {
  const row = db.prepare('SELECT uid, thread_key FROM messages WHERE id = ?').get(messageId) as
    { uid: number; thread_key: string } | undefined
  if (!row) return null
  const msg = await metrics.timeAsync('sync.bodies.fetchOne', () =>
    cmd.fetchOne(String(row.uid), { source: true }, { uid: true })
  )
  if (!msg || !msg.source) return null
  metrics.count('sync.bodies.bytes', msg.source.length)
  const { parsed, security } = await metrics.timeAsync(
    'mail.parse',
    () => parseSecureMail(db, msg.source!),
    { kb: Math.round(msg.source.length / 1024) }
  )
  metrics.time('sync.bodies.store', () =>
    db.transaction(() => storeFetchedBody(db, messageId, msg.source!, parsed, security))()
  )
  applyIngestRules(db, messageId)
  return row.thread_key
}

export async function backfillFolderBodies(
  ctx: FolderSyncContext,
  folder: FolderRow,
  skippedIds: number[] = []
): Promise<void> {
  if (!isSearchableFolder(folder)) return
  if (!ctx.getCmd()) return
  const endPass = metrics.span('sync.bodies.pass')
  const cutoff = backfillCutoff(ctx.account.sync_days, true)
  const excluded = [...new Set(skippedIds)]
  const pending = ctx.db
    .prepare(pendingBodiesSql(excluded.length))
    .all(folder.id, MAX_BODY_ATTEMPTS, cutoff, ...excluded, BODY_PASS_LIMIT) as Array<{
    id: number
    uid: number
    thread_key: string
  }>

  const failedIds: number[] = []
  for (let i = 0; i < pending.length; i += BODY_CHUNK) {
    if (ctx.isStopped()) return
    const cmd = ctx.getCmd()
    if (!cmd) return
    const batch = pending.slice(i, i + BODY_CHUNK)
    // One FETCH per batch instead of one round trip per message. The lock
    // guarantees the right selected mailbox.
    const sources = new Map<number, Buffer>()
    const lock = await cmd.getMailboxLock(folder.path)
    try {
      if (ctx.uidValidityChanged(folder.id, folder.uidvalidity)) return
      await metrics.timeAsync(
        'sync.bodies.fetchChunk',
        async () => {
          for await (const msg of cmd.fetch(
            batch.map((row) => row.uid).join(','),
            { source: true },
            { uid: true }
          )) {
            if (msg.source) sources.set(msg.uid, msg.source)
          }
        },
        { messages: batch.length }
      )
    } finally {
      lock.release()
    }

    const parsedRows = await mapConcurrent(batch, 4, async (row) => {
      const source = sources.get(row.uid)
      if (!source) return { row, stored: null }
      metrics.count('sync.bodies.bytes', source.length)
      try {
        const { parsed, security } = await metrics.timeAsync(
          'mail.parse',
          () => parseSecureMail(ctx.db, source),
          { kb: Math.round(source.length / 1024) }
        )
        return {
          row,
          stored: { id: row.id, threadKey: row.thread_key, source, parsed, security }
        }
      } catch (error) {
        console.warn(`[sync:${ctx.account.email}] parse failed:`, error)
        return { row, stored: null }
      }
    })
    const stored: Array<{
      id: number
      threadKey: string
      source: Buffer
      parsed: ParsedMail
      security: MessageSecurity | null
    }> = []
    for (const entry of parsedRows) {
      if (entry.stored) stored.push(entry.stored)
      else failedIds.push(entry.row.id)
    }
    const batchFailed = batch.filter((row) => !stored.some((s) => s.id === row.id))
    metrics.time(
      'sync.bodies.store',
      () =>
        ctx.db.transaction(() => {
          for (const s of stored) storeFetchedBody(ctx.db, s.id, s.source, s.parsed, s.security)
          const countAttempt = ctx.db.prepare(
            'UPDATE messages SET body_attempts = body_attempts + 1 WHERE id = ?'
          )
          for (const row of batchFailed) countAttempt.run(row.id)
        })(),
      { messages: stored.length }
    )
    for (const s of stored) applyIngestRules(ctx.db, s.id)
    // A batch where every fetch failed changed nothing: no refresh
    if (stored.length > 0) {
      ctx.events.onMessagesChanged(folder.id, [...new Set(stored.map((s) => s.threadKey))])
    }
  }
  endPass({ pending: pending.length, failed: failedIds.length })

  const remaining = ctx.db
    .prepare(
      `SELECT count(*) AS count FROM messages
       WHERE folder_id = ? AND body_state = 'none' AND body_attempts < ?
         AND (coalesce(date, internal_date) IS NULL OR coalesce(date, internal_date) >= ?)
         AND coalesce(size, 0) <= ${MAX_BACKFILL_BODY_BYTES}`
    )
    .get(folder.id, MAX_BODY_ATTEMPTS, cutoff) as { count: number }
  if (remaining.count === 0) {
    ctx.db.prepare('UPDATE folders SET body_backfill_since = ? WHERE id = ?').run(cutoff, folder.id)
    folder.body_backfill_since = cutoff
  } else if (!ctx.isStopped()) {
    const nextExcluded = [...excluded, ...failedIds]
    const nextExclusionSql =
      nextExcluded.length > 0 ? `AND id NOT IN (${nextExcluded.map(() => '?').join(',')})` : ''
    const untried = ctx.db
      .prepare(
        `SELECT count(*) AS count FROM messages
         WHERE folder_id = ? AND body_state = 'none' AND body_attempts < ?
           AND (coalesce(date, internal_date) IS NULL OR coalesce(date, internal_date) >= ?)
           AND coalesce(size, 0) <= ${MAX_BACKFILL_BODY_BYTES}
           ${nextExclusionSql}`
      )
      .get(folder.id, MAX_BODY_ATTEMPTS, cutoff, ...nextExcluded) as { count: number }
    if (untried.count === 0) return
    ctx.scheduleBackfill(folder, nextExcluded)
  }
}

export async function fetchRawSourceOnCmd(
  ctx: Pick<FolderSyncContext, 'db' | 'getCmd' | 'uidValidityChanged'>,
  messageId: number
): Promise<Buffer | null> {
  const cmd = ctx.getCmd()
  const row = ctx.db
    .prepare(
      `SELECT m.uid, f.id folder_id, f.path, f.uidvalidity
       FROM messages m JOIN folders f ON m.folder_id = f.id WHERE m.id = ?`
    )
    .get(messageId) as
    { uid: number; folder_id: number; path: string; uidvalidity: number | null } | undefined
  if (!row || !cmd) return null
  const lock = await cmd.getMailboxLock(row.path)
  try {
    if (ctx.uidValidityChanged(row.folder_id, row.uidvalidity)) return null
    const msg = await cmd.fetchOne(String(row.uid), { source: true }, { uid: true })
    return msg && msg.source ? msg.source : null
  } finally {
    lock.release()
  }
}

export async function fetchMessageHeadersOnCmd(
  ctx: Pick<FolderSyncContext, 'db' | 'getCmd' | 'uidValidityChanged'>,
  messageId: number
): Promise<FetchedMessageHeaderData | null> {
  const cmd = ctx.getCmd()
  const row = ctx.db
    .prepare(
      `SELECT m.uid, f.id folder_id, f.path, f.uidvalidity
       FROM messages m JOIN folders f ON m.folder_id = f.id WHERE m.id = ?`
    )
    .get(messageId) as
    { uid: number; folder_id: number; path: string; uidvalidity: number | null } | undefined
  if (!row || !cmd) return null
  const lock = await cmd.getMailboxLock(row.path)
  try {
    if (ctx.uidValidityChanged(row.folder_id, row.uidvalidity)) return null
    const msg = await cmd.fetchOne(
      String(row.uid),
      { headers: true, envelope: true },
      { uid: true }
    )
    if (!msg || !msg.headers) return null
    const envelope = msg.envelope
    return {
      from: mapHeaderAddresses(envelope?.from),
      sender: mapHeaderAddresses(envelope?.sender),
      to: mapHeaderAddresses(envelope?.to),
      cc: mapHeaderAddresses(envelope?.cc),
      bcc: mapHeaderAddresses(envelope?.bcc),
      replyTo: mapHeaderAddresses(envelope?.replyTo),
      rawHeaders: msg.headers
    }
  } finally {
    lock.release()
  }
}

export async function fetchBodyOnCmd(
  ctx: Pick<FolderSyncContext, 'db' | 'getCmd' | 'uidValidityChanged'>,
  messageId: number
): Promise<string | null> {
  const cmd = ctx.getCmd()
  const row = ctx.db
    .prepare(
      `SELECT f.id folder_id, f.path, f.uidvalidity
       FROM messages m JOIN folders f ON m.folder_id = f.id WHERE m.id = ?`
    )
    .get(messageId) as { folder_id: number; path: string; uidvalidity: number | null } | undefined
  if (!row || !cmd) return null
  const lock = await cmd.getMailboxLock(row.path)
  try {
    if (ctx.uidValidityChanged(row.folder_id, row.uidvalidity)) return null
    return await fetchBodyInSelectedMailbox(ctx.db, cmd, messageId)
  } finally {
    lock.release()
  }
}
