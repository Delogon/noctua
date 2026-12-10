import type Database from 'better-sqlite3-multiple-ciphers'
import { davNamesForEmails, searchDavContacts } from '../../contacts/repo'
import {
  appendOptimisticSentAddrs,
  getTracking,
  refreshCleanSignatureIfComplete
} from './contact-stats-state'

export interface ContactSuggestion {
  addr: string
  name: string | null
}

function normalizeAddress(raw: string): string | null {
  const angleAddress = raw.match(/<([^<>]+)>/)?.[1]
  const address = (angleAddress ?? raw).trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : null
}

/** Writes successful SMTP recipients to the local history right away. */
export function recordSentContacts(
  db: Database.Database,
  accountId: number,
  recipients: string[],
  sentAt = Date.now()
): void {
  const addresses = [
    ...new Set(recipients.map(normalizeAddress).filter((addr): addr is string => !!addr))
  ]
  if (addresses.length === 0) return
  const upsert = db.prepare(
    `INSERT INTO contact_stats (account_id, addr, sent_count, received_count, last_interaction)
     VALUES (?, ?, 1, 0, ?)
     ON CONFLICT(account_id, addr) DO UPDATE SET
       sent_count = contact_stats.sent_count + 1,
       last_interaction = max(coalesce(contact_stats.last_interaction, 0), excluded.last_interaction)`
  )
  db.transaction(() => {
    for (const address of addresses) upsert.run(accountId, address, sentAt)
    appendOptimisticSentAddrs(db, accountId, addresses)
    refreshCleanSignatureIfComplete(db, accountId)
  })()
  const tracking = getTracking(db, accountId)
  if (tracking.activeRebuildDirty) {
    for (const addr of addresses) {
      tracking.activeRebuildDirty.optimisticSent.push({ addr, sentAt })
    }
  }
}

/** Most recently used sender account for a contact already written to. */
export function preferredAccountForContact(db: Database.Database, address: string): number | null {
  const normalized = normalizeAddress(address)
  if (!normalized) return null
  const row = db
    .prepare(
      `SELECT cs.account_id AS accountId
       FROM contact_stats cs
       JOIN accounts a ON a.id = cs.account_id
       WHERE cs.addr = ? AND cs.sent_count > 0
       ORDER BY coalesce(cs.last_interaction, 0) DESC, cs.sent_count DESC, cs.account_id ASC
       LIMIT 1`
    )
    .get(normalized) as { accountId: number } | undefined
  return row?.accountId ?? null
}

/**
 * Recipient suggestions: first the local contact history (existing
 * ranking), then CardDAV contacts. Dedupe by address; if a history hit
 * lacks a name, it comes from the address book. Own
 * account addresses never appear.
 */
export function suggestContacts(
  db: Database.Database,
  query: string,
  limit: number
): ContactSuggestion[] {
  const local = suggestFromHistory(db, query, limit)
  let davRows: ReturnType<typeof searchDavContacts> = []
  try {
    davRows = searchDavContacts(db, query, limit * 2 + local.length)
  } catch {
    // Contact tables missing/locked: suggestions stay usable without the address book
  }
  if (davRows.length === 0) return local

  const davNames = new Map(davRows.map((r) => [r.addr, r.name]))
  const missing = local.filter((c) => !c.name).map((c) => c.addr)
  const looked = missing.length > 0 ? davNamesForEmails(db, missing) : new Map<string, string>()
  const out: ContactSuggestion[] = local.map((c) => ({
    addr: c.addr,
    name: c.name ?? davNames.get(c.addr) ?? looked.get(c.addr) ?? null
  }))
  if (out.length >= limit) return out
  const seen = new Set(out.map((c) => c.addr.toLowerCase()))
  const own = new Set(
    (
      db.prepare('SELECT lower(email) AS email FROM accounts').all() as Array<{ email: string }>
    ).map((r) => r.email)
  )
  for (const row of davRows) {
    if (out.length >= limit) break
    const key = row.addr.toLowerCase()
    if (seen.has(key) || own.has(key)) continue
    seen.add(key)
    out.push({ addr: row.addr, name: row.name })
  }
  return out
}

function suggestFromHistory(
  db: Database.Database,
  query: string,
  limit: number
): ContactSuggestion[] {
  const like = `%${query.toLowerCase().replace(/[%_]/g, '')}%`
  // Name and address both live in contact_stats (migration 023), so the search
  // stays on a 3k-row table. Previously every keystroke cost a
  // correlated search over all messages — seconds to minutes during
  // which the main process no longer answered any IPC.
  return db
    .prepare(
      `SELECT cs.addr AS addr,
              max(cs.display_name) AS name,
              sum(cs.sent_count * 3 + cs.received_count) AS weight,
              max(coalesce(cs.last_interaction, 0)) AS latest
       FROM contact_stats cs
       JOIN accounts own_account ON own_account.id = cs.account_id
       WHERE cs.addr <> lower(own_account.email)
         AND (cs.addr LIKE ? OR lower(coalesce(cs.display_name, '')) LIKE ?)
       GROUP BY cs.addr
       ORDER BY (sum(cs.sent_count) > 0) DESC, weight DESC, latest DESC
       LIMIT ?`
    )
    .all(like, like, limit) as ContactSuggestion[]
}
