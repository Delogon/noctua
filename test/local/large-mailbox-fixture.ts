import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { rmSync } from 'node:fs'
import type Database from 'better-sqlite3-multiple-ciphers'
import { runMigrations } from '@main/db/migrate'
import { __setTestDb } from '@main/db'
import { loadVecExtension, openEncrypted } from '@main/db/encryption'
import { configureCache, optimizeDb } from '@main/db/optimize'
import { applyFlagUpdates, storeBody, upsertEnvelope } from '@main/mail/ingest'
import { makeEnvelope } from '../helpers/db'

// Shared fixture of the local large-mailbox runs (benchmark and search
// profile): a deterministic synthetic mailbox, seeded with the same random
// sequence every time, so that numbers of different runs and of different
// code states are comparable.

export function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

export const WORDS =
  'rechnung angebot termin projekt meeting bericht update frage antwort danke bitte woche montag freitag kunde team release budget planung vertrag lieferung'.split(
    ' '
  )

export function sentence(r: () => number, n: number): string {
  return Array.from({ length: n }, () => WORDS[Math.floor(r() * WORDS.length)]).join(' ')
}

/** Mailbox with threads (avg ~2.5 mails), 2000 senders, HTML bodies, annotations. */
export function seedLargeMailbox(db: Database.Database, total: number): void {
  const r = rng(42)
  const now = Date.now()
  db.prepare(
    `INSERT INTO accounts (email, provider, credential_type, imap_host, imap_port, smtp_host,
       smtp_port, color, created_at, account_name)
     VALUES ('owner@example.org', 'imap', 'password', 'imap.test', 993, 'smtp.test', 465, '#000', ?, 'Bench')`
  ).run(now - 400 * 86_400_000)
  const acc = (db.prepare('SELECT id FROM accounts').get() as { id: number }).id
  const folder = (path: string, special: string | null): number =>
    Number(
      db
        .prepare(`INSERT INTO folders (account_id, path, special_use) VALUES (?, ?, ?)`)
        .run(acc, path, special).lastInsertRowid
    )
  const inbox = folder('INBOX', '\\Inbox')
  const sent = folder('Sent', '\\Sent')
  const archive = folder('Archive', '\\Archive')
  const junk = folder('Junk', '\\Junk')
  const annotate = db.prepare(
    `INSERT OR IGNORE INTO ai_annotations (message_id, category, priority, summary, action_items_json,
       needs_reply, confidence, model, prompt_version, created_at)
     VALUES (?, 'work', 3, 'Kurzfassung', '[]', 0, 0.8, 'bench', 6, ?)`
  )
  const threadRoots: string[] = []
  const tx = db.transaction((from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const roll = r()
      const folderId = roll < 0.7 ? inbox : roll < 0.85 ? sent : roll < 0.98 ? archive : junk
      const reply = threadRoots.length > 0 && r() < 0.6
      const parent = reply
        ? threadRoots[Math.floor(r() * Math.min(threadRoots.length, 4000))]
        : null
      const msgId = `<bench-${i}@example.org>`
      const sender = `sender${Math.floor(r() * 2000)}@firma${Math.floor(r() * 300)}.example`
      const date = now - Math.floor(r() * 365 * 86_400_000)
      const res = upsertEnvelope(
        db,
        acc,
        folderId,
        makeEnvelope({
          uid: i + 1,
          messageId: msgId,
          inReplyTo: parent,
          references: parent ? [parent] : [],
          subject: `${reply ? 'Re: ' : ''}${sentence(r, 4)}`,
          fromAddr: folderId === sent ? 'owner@example.org' : sender,
          fromName: 'Absender Name',
          to: [{ name: null, address: folderId === sent ? sender : 'owner@example.org' }],
          date
        })
      )
      if (!res) continue
      if (!reply) threadRoots.unshift(msgId)
      const text = Array.from({ length: 6 }, () => sentence(r, 14)).join('. ')
      storeBody(db, res.messageId, {
        messageId: msgId,
        inReplyTo: parent,
        references: [],
        subject: null,
        from: null,
        to: [],
        cc: [],
        replyTo: [],
        date,
        text: r() < 0.5 ? text : null,
        html: `<html><body><table><tr><td><p>${text}</p><p>${text}</p><a href="https://x.example/a">Link</a></td></tr></table></body></html>`,
        snippet: text.slice(0, 120),
        attachments: []
      })
      if (folderId === inbox && r() < 0.6) annotate.run(res.messageId, now)
    }
  })
  for (let i = 0; i < total; i += 2000) tx(i, Math.min(total, i + 2000))
}

export interface LargeMailbox {
  db: Database.Database
  path: string
  seedMs: number
  optimizeMs: number
  close: () => void
}

/**
 * Opens and seeds the fixture like the app does: SQLCipher-encrypted, WAL, on
 * disk, planner statistics in place (in the app a minute after startup).
 */
export function createLargeMailbox(dir: string, total: number): LargeMailbox {
  const path = join(dir, 'bench.sqlite')
  const db = openEncrypted(path, randomBytes(32).toString('hex'))
  try {
    loadVecExtension(db)
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL')
    db.pragma('foreign_keys = ON')
    configureCache(db)
    runMigrations(db)
    __setTestDb(db)
    const seedStart = performance.now()
    seedLargeMailbox(db, total)
    const seedMs = Math.round(performance.now() - seedStart)
    // Checkpoint the seed's WAL first so only the analysis is timed.
    db.pragma('wal_checkpoint(TRUNCATE)')
    const optimizeStart = performance.now()
    optimizeDb(db, true)
    const optimizeMs = Math.round(performance.now() - optimizeStart)
    return {
      db,
      path,
      seedMs,
      optimizeMs,
      close: () => {
        __setTestDb(null)
        db.close()
        rmSync(dir, { recursive: true, force: true })
      }
    }
  } catch (error) {
    __setTestDb(null)
    db.close()
    throw error
  }
}
