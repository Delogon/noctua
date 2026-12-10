import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import {
  collectCollectionChanges,
  DavClient,
  DavResponseTooLargeError,
  DavTransportError,
  multigetCards,
  type DavAddressBookInfo
} from '@main/dav'
import { MAX_CONTACTS_PER_BOOK, syncAddressBook } from '@main/contacts/sync'
import type { AddressBookRow } from '@main/contacts/repo'
import { closeTestDb, createTestDb } from '../helpers/db'
import { createMockFetch, multistatus, respEtag, respGone, XML_CT } from '../helpers/dav-mock'

const cardResponse = (href: string, etag: string, vcard: string): string =>
  `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>${etag}</d:getetag><card:address-data><![CDATA[${vcard}]]></card:address-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`

const vcard = (uid: string, name: string, email: string): string =>
  ['BEGIN:VCARD', 'VERSION:3.0', `UID:${uid}`, `FN:${name}`, `EMAIL:${email}`, 'END:VCARD'].join(
    '\r\n'
  )

describe('DavResponseTooLargeError & multigetCards', () => {
  const bookUrl = 'https://dav.example/books/main/'

  it('teilt zu große Batches rekursiv auf und überspringt eine einzelne übergroße Karte', async () => {
    const oversizedHref = `${bookUrl}huge.vcf`
    const hugeBody = 'X'.repeat(2000)
    const { fetch, calls } = createMockFetch((req) => {
      const requested = [...req.body.matchAll(/<d:href>([^<]+)<\/d:href>/g)].map((m) => m[1])
      if (requested.includes(oversizedHref) && (requested.length > 1 || hugeBody.length > 400)) {
        const payload =
          requested.length === 1
            ? multistatus(cardResponse(oversizedHref, '"big"', hugeBody)).body
            : multistatus(requested.map((h) => cardResponse(h, '"ok"', hugeBody)).join('')).body
        return { status: 207, headers: XML_CT, body: payload }
      }
      return multistatus(
        requested
          .map((h) => cardResponse(h, `"e-${h}"`, vcard(h, 'Anna', 'anna@example.org')))
          .join('')
      )
    })

    const client = new DavClient({ username: 'u', password: 'p', fetch, maxResponseBytes: 400 })
    await expect(
      client.report(
        bookUrl,
        '<card:addressbook-multiget xmlns:card="urn:ietf:params:xml:ns:carddav"/>'
      )
    ).rejects.toBeInstanceOf(DavResponseTooLargeError)

    // Verify DavResponseTooLargeError subclasses DavTransportError
    expect(new DavResponseTooLargeError()).toBeInstanceOf(DavTransportError)

    calls.length = 0
    const hrefs = [`${bookUrl}a.vcf`, oversizedHref, `${bookUrl}b.vcf`, `${bookUrl}c.vcf`]
    const cards = await multigetCards(client, bookUrl, hrefs, 4)
    expect(cards.map((c) => c.href)).toEqual([
      `${bookUrl}a.vcf`,
      `${bookUrl}b.vcf`,
      `${bookUrl}c.vcf`
    ])
    // Initial batch of 4 failed, split into 2+2, then first half split into 1+1
    expect(calls.length).toBeGreaterThan(1)
  })
})

describe('collectCollectionChanges', () => {
  const colUrl = 'https://dav.example/col/'

  it('paginiert über 507 truncated Responses hinweg', async () => {
    let step = 0
    const { fetch } = createMockFetch(() => {
      step += 1
      if (step === 1) {
        return multistatus(
          respEtag(`${colUrl}a.vcf`, '"1"') +
            `<d:response><d:href>/col/</d:href><d:status>HTTP/1.1 507 Insufficient Storage</d:status></d:response><d:sync-token>tok-1</d:sync-token>`
        )
      }
      return multistatus(
        respEtag(`${colUrl}b.vcf`, '"2"') +
          respGone(`${colUrl}a.vcf`) +
          '<d:sync-token>tok-2</d:sync-token>'
      )
    })

    const client = new DavClient({ username: 'u', password: 'p', fetch })
    const onSyncUnsupported = vi.fn()
    const queryEtagsFallback = vi.fn(async () => [])

    const res = await collectCollectionChanges({
      client,
      collectionUrl: colUrl,
      supportsSync: true,
      syncToken: 'tok-0',
      onSyncUnsupported,
      queryEtagsFallback
    })

    expect(res.mode).toBe('delta')
    expect([...res.entries.entries()]).toEqual([[`${colUrl}b.vcf`, '"2"']])
    expect([...res.removed]).toEqual([`${colUrl}a.vcf`])
    expect(res.syncToken).toBe('tok-2')
    expect(onSyncUnsupported).not.toHaveBeenCalled()
    expect(queryEtagsFallback).not.toHaveBeenCalled()
  })

  it('fällt nach SyncTokenInvalidError einmal auf einen Vollabgleich ohne Token zurück', async () => {
    const tokensSeen: string[] = []
    const { fetch } = createMockFetch((req) => {
      const token = /<d:sync-token>([^<]*)<\/d:sync-token>/.exec(req.body)?.[1] ?? ''
      tokensSeen.push(token)
      if (token === 'stale') {
        return {
          status: 403,
          headers: XML_CT,
          body: '<d:error xmlns:d="DAV:"><d:valid-sync-token/></d:error>'
        }
      }
      return multistatus(respEtag(`${colUrl}a.vcf`, '"1"') + '<d:sync-token>fresh</d:sync-token>')
    })

    const client = new DavClient({ username: 'u', password: 'p', fetch })
    const res = await collectCollectionChanges({
      client,
      collectionUrl: colUrl,
      supportsSync: true,
      syncToken: 'stale',
      onSyncUnsupported: vi.fn(),
      queryEtagsFallback: vi.fn(async () => [])
    })

    expect(tokensSeen).toEqual(['stale', ''])
    expect(res.mode).toBe('full')
    expect(res.syncToken).toBe('fresh')
    expect([...res.entries.entries()]).toEqual([[`${colUrl}a.vcf`, '"1"']])
  })

  it('schaltet bei 501/405 auf ETag-Fallback um und ruft onSyncUnsupported auf', async () => {
    const { fetch } = createMockFetch(() => ({ status: 501 }))
    const client = new DavClient({ username: 'u', password: 'p', fetch })
    const onSyncUnsupported = vi.fn()
    const queryEtagsFallback = vi.fn(async () => [{ href: `${colUrl}x.vcf`, etag: '"x"' }])

    const res = await collectCollectionChanges({
      client,
      collectionUrl: colUrl,
      supportsSync: true,
      syncToken: null,
      onSyncUnsupported,
      queryEtagsFallback
    })

    expect(onSyncUnsupported).toHaveBeenCalledOnce()
    expect(queryEtagsFallback).toHaveBeenCalledOnce()
    expect(res.mode).toBe('full')
    expect(res.syncToken).toBeNull()
    expect([...res.entries.entries()]).toEqual([[`${colUrl}x.vcf`, '"x"']])
  })

  it('fällt bei Überschreitung von maxPages auf ETag-Fallback zurück', async () => {
    const { fetch } = createMockFetch(() =>
      multistatus(
        respEtag(`${colUrl}a.vcf`, '"1"') +
          `<d:response><d:href>/col/</d:href><d:status>HTTP/1.1 507 Insufficient Storage</d:status></d:response><d:sync-token>next</d:sync-token>`
      )
    )
    const client = new DavClient({ username: 'u', password: 'p', fetch })
    const queryEtagsFallback = vi.fn(async () => [{ href: `${colUrl}fallback.vcf`, etag: '"f"' }])

    const res = await collectCollectionChanges({
      client,
      collectionUrl: colUrl,
      supportsSync: true,
      syncToken: 't0',
      maxPages: 2,
      onSyncUnsupported: vi.fn(),
      queryEtagsFallback
    })

    expect(queryEtagsFallback).toHaveBeenCalledOnce()
    expect(res.mode).toBe('full')
    expect([...res.entries.entries()]).toEqual([[`${colUrl}fallback.vcf`, '"f"']])
  })
})

describe('syncAddressBook budget before multiget', () => {
  let db: Database.Database | undefined

  beforeEach(() => {
    db = createTestDb()
  })

  afterEach(() => {
    closeTestDb(db)
    db = undefined
  })

  it('lädt neue Karten über MAX_CONTACTS_PER_BOOK hinaus gar nicht erst per multiget', async () => {
    const database = db!
    const bookUrl = 'https://dav.example/books/main/'
    const calRes = database
      .prepare(
        `INSERT INTO cal_accounts (name, server_url, principal_url, home_url, username, created_at)
         VALUES ('Test', 'https://dav.example/', NULL, 'https://dav.example/', 'u', 1)`
      )
      .run()
    const accountId = Number(calRes.lastInsertRowid)
    const bookRes = database
      .prepare(
        `INSERT INTO addressbooks (account_id, url, display_name, supports_sync, enabled)
         VALUES (?, ?, 'Main', 1, 1)`
      )
      .run(accountId, bookUrl)
    const bookId = Number(bookRes.lastInsertRowid)

    const existingCount = MAX_CONTACTS_PER_BOOK - 1
    const insertContact = database.prepare(
      `INSERT INTO dav_contacts (addressbook_id, href, etag, uid, full_name, updated_at)
       VALUES (?, ?, ?, ?, 'Existing', 1)`
    )
    database.transaction(() => {
      for (let i = 0; i < existingCount; i += 1) {
        const href = i === 0 ? `${bookUrl}upd.vcf` : `${bookUrl}existing-${i}.vcf`
        insertContact.run(bookId, href, `"old-${i}"`, `uid-${i}`)
      }
    })()

    const book = database
      .prepare('SELECT * FROM addressbooks WHERE id = ?')
      .get(bookId) as AddressBookRow
    const requestedHrefs: string[] = []
    const { fetch } = createMockFetch((req) => {
      if (req.body.includes('sync-collection')) {
        return multistatus(
          respEtag(`${bookUrl}upd.vcf`, '"new-upd"') +
            respEtag(`${bookUrl}new-1.vcf`, '"n1"') +
            respEtag(`${bookUrl}new-2.vcf`, '"n2"') +
            respEtag(`${bookUrl}new-3.vcf`, '"n3"') +
            '<d:sync-token>tok-final</d:sync-token>'
        )
      }
      const batch = [...req.body.matchAll(/<d:href>([^<]+)<\/d:href>/g)].map((m) => m[1])
      requestedHrefs.push(...batch)
      return multistatus(
        batch
          .map((h) => cardResponse(h, '"fetched"', vcard(h, `Name ${h}`, 'p@example.org')))
          .join('')
      )
    })

    const info: DavAddressBookInfo = {
      url: bookUrl,
      displayName: 'Main',
      ctag: 'ctag-new',
      syncToken: 'tok-final',
      supportsSyncCollection: true
    }

    const changed = await syncAddressBook(
      {
        db: database,
        client: new DavClient({ username: 'u', password: 'p', fetch }),
        onChanged: vi.fn()
      },
      book,
      info
    )

    expect(changed).toBe(true)
    // Budget = 1 remaining new slot, plus 1 update to existing upd.vcf
    expect(requestedHrefs).toEqual([`${bookUrl}upd.vcf`, `${bookUrl}new-1.vcf`])
    expect(
      database.prepare('SELECT count(*) n FROM dav_contacts WHERE addressbook_id = ?').get(bookId)
    ).toEqual({
      n: MAX_CONTACTS_PER_BOOK
    })
  })
})
