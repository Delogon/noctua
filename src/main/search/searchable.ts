import type Database from 'better-sqlite3-multiple-ciphers'

export const SLICE_BUDGET_MS = 14

/**
 * Tracks whether `messages_fts_data` pages may be cold in the 32 MiB SQLCipher
 * page cache (true on a fresh DB handle or after a large `messages` status scan).
 * When cold, pre-warming each term's posting lists via `count(*)` and yielding
 * before `bm25()` splits encrypted page decryption (~25 ms) from scoring (~39 ms)
 * so even a cold-cache common-term slice stays below 50 ms.
 */
export const ftsCacheMayBeCold = new WeakMap<Database.Database, boolean>()

export const SEARCHABLE_FOLDER_SQL = `
  lower(replace(coalesce(f.special_use, ''), char(92), ''))
      NOT IN ('junk', 'spam', 'trash', 'drafts')
  AND lower(trim(f.path))
      NOT IN ('junk', 'spam', 'trash', 'drafts', 'entwürfe', 'papierkorb')`

// `draft` also catches drafts in folders without special-use. The
// normalized special-use check covers \Junk/\Spam, \Trash and \Drafts.
export const SEARCHABLE_MESSAGE_SQL = `
  m.draft = 0
  AND ${SEARCHABLE_FOLDER_SQL}`

export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

export function searchableFolderIds(db: Database.Database, accountId?: number): number[] {
  return db
    .prepare(
      `SELECT f.id
         FROM folders f
         WHERE ${SEARCHABLE_FOLDER_SQL}
           AND (? IS NULL OR f.account_id = ?)`
    )
    .pluck()
    .all(accountId ?? null, accountId ?? null) as number[]
}
