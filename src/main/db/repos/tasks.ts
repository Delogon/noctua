import type Database from 'better-sqlite3-multiple-ciphers'
import type { TaskItem } from '@shared/types'
import { getSetting, setSetting } from '../index'
import { htmlToText } from '../../mail/parser'
import { isForwardedSubject, isForwardWithoutRequest } from '../../mail/forwarded'
import { taskAddresseeVerdict } from '../../ai/addressee'
import { afterLocalTaskChange, loadTaskSyncStates } from '../../tasks/caldav-sync'
import { fieldsHash } from '../../tasks/todo'

export interface ExtractedActionItem {
  title: string
  due: string | null
}

function autoCreateEnabled(db: Database.Database): boolean {
  return (getSetting('tasks.autoCreate', db) ?? '1') === '1'
}

/**
 * Login/security notifications never create tasks (triage v4 forbids
 * it to the model; this guard catches outliers and old annotations).
 */
export function isSecurityNotification(subject: string | null | undefined): boolean {
  if (!subject) return false
  return /(anmeldung|login|sign.?in|verifizier|verification|passwort|password|sicherheits|security alert|2fa|einmal.?code|one.?time.?code)/i.test(
    subject
  )
}

/**
 * A message comes from the user themselves if it is in the Sent folder
 * or its sender matches any connected address. The latter
 * covers copies sent from account A to account B, which is also connected.
 */
export function isUserAuthoredMail(
  db: Database.Database,
  fromAddr: string | null | undefined,
  folderSpecialUse?: string | null
): boolean {
  if (folderSpecialUse === '\\Sent') return true
  if (!fromAddr) return false
  return !!db
    .prepare('SELECT 1 FROM accounts WHERE lower(email) = lower(?) LIMIT 1')
    .get(fromAddr.trim())
}

function taskCategories(db: Database.Database): Set<string> {
  return new Set(
    (getSetting('tasks.categories', db) ?? 'personal,work,transactional')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  )
}

/**
 * Creates tasks from a triage annotation. Rules: globally toggleable,
 * configured categories only; needs_reply creates an "Antworten" task.
 * Dedupe via UNIQUE(source_kind, source_id, title).
 */
export function createTasksFromTriage(
  db: Database.Database,
  params: {
    sourceKind: 'mail'
    sourceId: number
    accountId: number | null
    category: string
    needsReply: boolean
    subject: string | null
    actionItems: ExtractedActionItem[]
    accountEmail?: string | null
    ownerDisplayName?: string | null
    ownerAccountName?: string | null
    toJson?: string | null
    ccJson?: string | null
    /** Own mail text (without forwarded block) for the salutation analysis. */
    bodyText?: string | null
    /** addressed_to_me from the triage; missing = true (old annotations). */
    addressedToMe?: boolean | null
    fromAddr?: string | null
    folderSpecialUse?: string | null
    forwardWithoutRequest?: boolean
  }
): number {
  if (!autoCreateEnabled(db)) return 0
  if (!taskCategories(db).has(params.category)) return 0
  if (isSecurityNotification(params.subject)) return 0
  // Addressee gate: only 'create' may create automatically; 'suggest' is left
  // to the suggestion strip, 'none' suppresses both.
  const verdict = taskAddresseeVerdict({
    accountEmail: params.accountEmail,
    displayName: params.ownerDisplayName,
    accountName: params.ownerAccountName,
    toJson: params.toJson,
    ccJson: params.ccJson,
    bodyText: params.bodyText,
    addressedToMe: params.addressedToMe
  })
  if (verdict !== 'create') return 0
  if (isUserAuthoredMail(db, params.fromAddr, params.folderSpecialUse)) return 0
  if (params.forwardWithoutRequest) return 0

  const insert = db.prepare(
    `INSERT OR IGNORE INTO tasks
       (source_kind, source_id, account_id, title, notes, due_date, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`
  )
  const now = Date.now()
  const replyTasksEnabled = params.needsReply && (getSetting('tasks.replyTasks', db) ?? '1') === '1'

  const created = db.transaction(() => {
    let count = 0
    for (const item of params.actionItems.slice(0, 5)) {
      const title = item.title.trim().slice(0, 200)
      if (!title) continue
      const result = insert.run(
        params.sourceKind,
        params.sourceId,
        params.accountId,
        title,
        params.subject ? `Aus: ${params.subject}` : null,
        item.due,
        now
      )
      count += result.changes
    }

    if (replyTasksEnabled) {
      const result = insert.run(
        params.sourceKind,
        params.sourceId,
        params.accountId,
        `Antworten: ${(params.subject ?? '(ohne Betreff)').slice(0, 160)}`,
        null,
        null,
        now
      )
      count += result.changes
    }
    return count
  })()

  // CalDAV task list (if active): enqueue new active tasks
  if (created > 0) afterLocalTaskChange(db)
  return created
}

interface TaskListRow {
  id: number
  source_kind: 'mail' | 'signal' | 'manual'
  source_id: number | null
  account_id: number | null
  title: string
  notes: string | null
  due_date: string | null
  status: 'open' | 'done' | 'dismissed'
  created_at: number
  thread_key: string | null
  subject: string | null
  color: string | null
  text_plain: string | null
  html_raw: string | null
}

export function listTasks(db: Database.Database, status: 'open' | 'done'): TaskItem[] {
  const rows = db
    .prepare(
      `SELECT t.id, t.source_kind, t.source_id, t.account_id, t.title, t.notes,
              t.due_date, t.status, t.created_at,
              m.thread_key, m.subject, a.color, b.text_plain, b.html_raw
       FROM tasks t
       LEFT JOIN messages m ON t.source_kind = 'mail' AND m.id = t.source_id
       LEFT JOIN accounts a ON a.id = t.account_id
       LEFT JOIN folders f ON f.id = m.folder_id
       LEFT JOIN message_bodies b ON b.message_id = m.id
       WHERE t.status ${status === 'open' ? "= 'open'" : "IN ('done','dismissed')"}
         AND NOT (
           t.source_kind = 'mail' AND (
             coalesce(f.special_use, '') = '\\Sent'
             OR EXISTS (SELECT 1 FROM accounts own WHERE lower(own.email) = lower(m.from_addr))
           )
         )
       ORDER BY CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END, t.due_date, t.created_at DESC
       LIMIT 300`
    )
    .all() as TaskListRow[]
  const syncStates = loadTaskSyncStates(
    db,
    new Map(
      rows.map((r) => [
        r.id,
        fieldsHash({
          title: r.title,
          notes: r.notes ?? null,
          due: r.due_date ?? null,
          done: r.status === 'done'
        })
      ])
    )
  )
  return rows
    .filter(
      (r) =>
        r.source_kind !== 'mail' ||
        !isForwardedSubject(r.subject) ||
        !isForwardWithoutRequest(r.subject, r.text_plain?.trim() || htmlToText(r.html_raw ?? ''))
    )
    .map((r) => ({
      id: r.id,
      sourceKind: r.source_kind,
      threadKey: r.thread_key ?? null,
      accountColor: r.color ?? null,
      title: r.title,
      notes: r.notes ?? null,
      dueDate: r.due_date ?? null,
      status: r.status,
      createdAt: r.created_at,
      sourceSubject: r.subject ?? null,
      sourceMessageId: r.source_kind === 'mail' ? (r.source_id ?? null) : null,
      syncState: syncStates.get(r.id) ?? null
    }))
}

export function updateTaskStatus(
  db: Database.Database,
  id: number,
  status: 'open' | 'done' | 'dismissed'
): void {
  db.prepare('UPDATE tasks SET status = ?, completed_at = ? WHERE id = ?').run(
    status,
    status === 'open' ? null : Date.now(),
    id
  )
  afterLocalTaskChange(db)
}

export function countOpenTasks(db: Database.Database): number {
  const rows = db
    .prepare(
      `SELECT t.source_kind, m.id AS message_id, m.subject FROM tasks t
         LEFT JOIN messages m ON t.source_kind = 'mail' AND m.id = t.source_id
         LEFT JOIN folders f ON f.id = m.folder_id
         WHERE t.status = 'open'
           AND NOT (
             t.source_kind = 'mail' AND (
               coalesce(f.special_use, '') = '\\Sent'
               OR EXISTS (SELECT 1 FROM accounts own WHERE lower(own.email) = lower(m.from_addr))
             )
           )`
    )
    .all() as Array<{
    source_kind: string
    message_id: number | null
    subject: string | null
  }>

  const forwardIds = [
    ...new Set(
      rows
        .filter(
          (row): row is { source_kind: string; message_id: number; subject: string | null } =>
            row.source_kind === 'mail' && row.message_id !== null && isForwardedSubject(row.subject)
        )
        .map((row) => row.message_id)
    )
  ]

  const bodyTextById = new Map<number, string>()
  if (forwardIds.length > 0) {
    const bodyRows = db
      .prepare(
        `SELECT message_id, text_plain, html_raw
         FROM message_bodies
         WHERE message_id IN (SELECT value FROM json_each(?))`
      )
      .all(JSON.stringify(forwardIds)) as Array<{
      message_id: number
      text_plain: string | null
      html_raw: string | null
    }>
    for (const body of bodyRows) {
      bodyTextById.set(body.message_id, body.text_plain?.trim() || htmlToText(body.html_raw ?? ''))
    }
  }

  let openCount = 0
  for (const row of rows) {
    if (row.source_kind !== 'mail' || !isForwardedSubject(row.subject)) {
      openCount += 1
      continue
    }
    const text = row.message_id !== null ? (bodyTextById.get(row.message_id) ?? '') : ''
    if (!isForwardWithoutRequest(row.subject, text)) openCount += 1
  }
  return openCount
}

/** Settings flag: the forward cleanup below already ran on this database. */
export const FORWARD_TASK_CLEANUP_FLAG = 'tasks.forwardCleanupDone'

function cleanupForwardTasksInTx(db: Database.Database): number {
  const rows = db
    .prepare(
      `SELECT DISTINCT m.id, m.subject, m.body_state, b.text_plain, b.html_raw
       FROM tasks t JOIN messages m ON t.source_kind = 'mail' AND m.id = t.source_id
       LEFT JOIN message_bodies b ON b.message_id = m.id`
    )
    .all() as Array<{
    id: number
    subject: string | null
    body_state: string
    text_plain: string | null
    html_raw: string | null
  }>
  const messageIds = rows
    .filter((row) => {
      if (!isForwardedSubject(row.subject)) return false
      const text = row.text_plain?.trim() || htmlToText(row.html_raw ?? '')
      if (!text && row.body_state === 'none') return false
      return isForwardWithoutRequest(row.subject, text)
    })
    .map((row) => row.id)
  if (messageIds.length === 0) return 0

  const remove = db.prepare(`DELETE FROM tasks WHERE source_kind = 'mail' AND source_id = ?`)
  const clearAnnotation = db.prepare(
    `UPDATE ai_annotations SET action_items_json = '[]', needs_reply = 0 WHERE message_id = ?`
  )
  let removed = 0
  for (const messageId of messageIds) {
    removed += remove.run(messageId).changes
    clearAnnotation.run(messageId)
  }
  return removed
}

/**
 * Startup: runs the forward cleanup once per database. Triage has suppressed
 * these tasks since, so later launches have nothing to repair (and must not
 * remove a task the user created by hand from a forward).
 */
export function cleanupForwardTasksOnce(db: Database.Database): number {
  const removed = db.transaction(() => {
    if (getSetting(FORWARD_TASK_CLEANUP_FLAG, db) === '1') return -1
    const count = cleanupForwardTasksInTx(db)
    setSetting(FORWARD_TASK_CLEANUP_FLAG, '1', db)
    return count
  })()
  if (removed < 0) return 0
  if (removed > 0) afterLocalTaskChange(db)
  return removed
}

/** Removes old automatic tasks that only stem from FYI forwards. */
export function cleanupForwardTasksWithoutRequest(db: Database.Database): number {
  const total = db.transaction(() => cleanupForwardTasksInTx(db))()
  if (total > 0) afterLocalTaskChange(db)
  return total
}

/**
 * Decides a thread's task suggestion (Letterpress t/x):
 * accept creates the task, dismiss a 'dismissed' marker so that the
 * suggestion doesn't come back.
 */
export function decideSuggestion(db: Database.Database, threadKey: string, accept: boolean): void {
  const row = db
    .prepare(
      `SELECT m.id mid, m.account_id, m.subject,
              m.from_addr, f.special_use, b.text_plain, b.html_raw,
              json_extract(a.action_items_json, '$[0].title') label,
              json_extract(a.action_items_json, '$[0].due') due
       FROM ai_annotations a JOIN messages m ON m.id = a.message_id
       JOIN folders f ON f.id = m.folder_id
       LEFT JOIN message_bodies b ON b.message_id = m.id
       WHERE m.thread_key = ? AND json_array_length(coalesce(a.action_items_json, '[]')) > 0
       ORDER BY m.date DESC LIMIT 1`
    )
    .get(threadKey) as
    | {
        mid: number
        account_id: number
        subject: string | null
        from_addr: string | null
        special_use: string | null
        label: string | null
        due: string | null
        text_plain: string | null
        html_raw: string | null
      }
    | undefined
  if (!row?.label) return
  if (isUserAuthoredMail(db, row.from_addr, row.special_use)) return
  if (
    isForwardWithoutRequest(row.subject, row.text_plain?.trim() || htmlToText(row.html_raw ?? ''))
  )
    return
  db.prepare(
    `INSERT OR IGNORE INTO tasks (source_kind, source_id, account_id, title, notes, due_date, status, created_at)
     VALUES ('mail', ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.mid,
    row.account_id,
    row.label.slice(0, 200),
    row.subject ? `Aus: ${row.subject}` : null,
    row.due,
    accept ? 'open' : 'dismissed',
    Date.now()
  )
  if (accept) afterLocalTaskChange(db)
}
