import type Database from 'better-sqlite3-multiple-ciphers'
import { mapConcurrent } from '../util/async'
import {
  collectCollectionChanges,
  DavAuthError,
  DavClient,
  isCollectionUnchanged,
  lastUrlSegment,
  listAddressBooks,
  multigetCards,
  queryCardEtags,
  type DavAddressBookInfo
} from '../dav'
import type { CalAccountRow } from '../calendar/repo'
import {
  deleteContactByHref,
  getContactsAccount,
  upsertContact,
  type AddressBookRow,
  type ContactsAccountRow
} from './repo'

/**
 * Sync of the CardDAV address books (read-only), hooked into the calendar's account
 * loop: same credentials, same backoff, needs-reauth is shared via
 * DavAuthError. Per address book: check ctag, then sync-collection
 * (RFC 6578) or — without support/with an invalid token — ETag comparison
 * with addressbook-multiget. See docs/CARDDAV.md.
 */

export interface ContactsSyncContext {
  db: Database.Database
  client: DavClient
  onChanged: (accountId: number) => void
}

/** Upper limit per address book; anything beyond is cut off so the DB doesn't explode */
export const MAX_CONTACTS_PER_BOOK = 50_000

/** Reconcile the server's address book list (new → enabled, vanished → removed). */
export async function refreshAddressBooks(
  ctx: ContactsSyncContext,
  account: CalAccountRow,
  homeUrl: string
): Promise<Array<{ row: AddressBookRow; info: DavAddressBookInfo }>> {
  const { db } = ctx
  const infos = await listAddressBooks(ctx.client, homeUrl)
  const existing = db
    .prepare('SELECT * FROM addressbooks WHERE account_id = ?')
    .all(account.id) as AddressBookRow[]
  const byUrl = new Map(existing.map((b) => [b.url, b]))
  db.transaction(() => {
    for (const info of infos) {
      const name = info.displayName ?? lastUrlSegment(info.url, 'Kontakte')
      const current = byUrl.get(info.url)
      if (!current) {
        db.prepare(
          `INSERT INTO addressbooks (account_id, url, display_name, supports_sync, enabled)
           VALUES (?, ?, ?, ?, 1)`
        ).run(account.id, info.url, name, info.supportsSyncCollection ? 1 : 0)
      } else {
        db.prepare('UPDATE addressbooks SET display_name = ?, supports_sync = ? WHERE id = ?').run(
          name,
          info.supportsSyncCollection ? 1 : 0,
          current.id
        )
      }
    }
    // Empty response = server hiccup: delete nothing
    if (infos.length > 0) {
      const present = new Set(infos.map((i) => i.url))
      for (const b of existing) {
        if (!present.has(b.url)) db.prepare('DELETE FROM addressbooks WHERE id = ?').run(b.id)
      }
    }
  })()
  return infos.map((info) => ({
    info,
    row: db
      .prepare('SELECT * FROM addressbooks WHERE account_id = ? AND url = ?')
      .get(account.id, info.url) as AddressBookRow
  }))
}

/** Reconciles an address book. Returns: true if local data changed. */
export async function syncAddressBook(
  ctx: ContactsSyncContext,
  book: AddressBookRow,
  info: DavAddressBookInfo,
  opts: { force?: boolean } = {}
): Promise<boolean> {
  const { db } = ctx
  if (isCollectionUnchanged(info, book) && !opts.force) return false

  const collected = await collectCollectionChanges({
    client: ctx.client,
    collectionUrl: book.url,
    supportsSync: info.supportsSyncCollection || book.supports_sync === 1,
    syncToken: book.sync_token,
    onSyncUnsupported: () => {
      db.prepare('UPDATE addressbooks SET supports_sync = 0 WHERE id = ?').run(book.id)
    },
    queryEtagsFallback: () => queryCardEtags(ctx.client, book.url)
  })
  const local = new Map(
    (
      db
        .prepare('SELECT href, etag FROM dav_contacts WHERE addressbook_id = ?')
        .all(book.id) as Array<{ href: string; etag: string | null }>
    ).map((c) => [c.href, c.etag])
  )

  const budget = Math.max(0, MAX_CONTACTS_PER_BOOK - local.size)
  const toFetch: string[] = []
  let newPlanned = 0
  for (const [href, etag] of collected.entries) {
    const isNew = !local.has(href)
    if (isNew) {
      if (newPlanned < budget) {
        toFetch.push(href)
        newPlanned += 1
      }
    } else if (etag === null || local.get(href) !== etag) {
      toFetch.push(href)
    }
  }
  const fetched = toFetch.length > 0 ? await multigetCards(ctx.client, book.url, toFetch) : []

  let changed = false
  db.transaction(() => {
    let added = 0
    for (const card of fetched) {
      const isNew = !local.has(card.href)
      if (isNew && added >= budget) continue
      const listedEtag = collected.entries.get(card.href) ?? null
      if (
        upsertContact(db, {
          addressBookId: book.id,
          href: card.href,
          etag: card.etag ?? listedEtag,
          vcard: card.vcard
        })
      ) {
        if (isNew) added += 1
      }
      changed = true
    }
    const gone: string[] =
      collected.mode === 'full'
        ? [...local.keys()].filter((href) => !collected.entries.has(href))
        : [...collected.removed].filter((href) => local.has(href))
    for (const href of gone) {
      if (deleteContactByHref(db, book.id, href)) changed = true
    }
    db.prepare('UPDATE addressbooks SET ctag = ?, sync_token = ?, last_sync = ? WHERE id = ?').run(
      info.ctag,
      collected.syncToken,
      Date.now(),
      book.id
    )
  })()
  return changed
}

/** Complete contact run for an account. Auth errors are rethrown, everything else is only noted. */
export async function syncAccountContacts(
  ctx: ContactsSyncContext,
  account: CalAccountRow,
  opts: { force?: boolean } = {}
): Promise<void> {
  const state: ContactsAccountRow | undefined = getContactsAccount(ctx.db, account.id)
  if (!state || state.enabled !== 1 || !state.home_url) return
  const { db } = ctx
  let changed = false
  let firstError: Error | null = null
  try {
    const books = await refreshAddressBooks(ctx, account, state.home_url)
    const enabledBooks = books.filter(({ row }) => row.enabled === 1)
    const results = await mapConcurrent(enabledBooks, 3, async ({ row, info }) => {
      try {
        return { changed: await syncAddressBook(ctx, row, info, opts), error: null as unknown }
      } catch (error) {
        if (error instanceof DavAuthError) return { changed: false, error, fatal: true as const }
        // One broken address book doesn't hold up the others
        return {
          changed: false,
          error: new Error(
            `„${row.display_name}“: ${error instanceof Error ? error.message : String(error)}`
          ),
          fatal: false as const
        }
      }
    })
    const fatalError = results.find((r) => 'fatal' in r && r.fatal)?.error
    if (fatalError) throw fatalError
    changed = results.some((r) => r.changed)
    firstError = (results.find((r) => r.error !== null)?.error as Error | undefined) ?? null
    if (firstError) throw firstError
    db.prepare('UPDATE contacts_accounts SET error = NULL, last_sync = ? WHERE account_id = ?').run(
      Date.now(),
      account.id
    )
  } catch (error) {
    if (error instanceof DavAuthError) throw error
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[contacts:${account.name}] ${message}`)
    db.prepare('UPDATE contacts_accounts SET error = ? WHERE account_id = ?').run(
      message.slice(0, 500),
      account.id
    )
  }
  if (changed) ctx.onChanged(account.id)
}
