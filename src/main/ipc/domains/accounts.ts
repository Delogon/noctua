import { ImapFlow } from 'imapflow'
import type { IpcHandlers } from '@shared/ipc-contract'
import type { accountsInvokeContract } from '@shared/ipc/accounts'
import type { AccountSummary } from '@shared/types'
import { ACCOUNT_COLORS, PASTEL_COLORS } from '@shared/types'
import { cancelGoogleLogin, forgetGoogleAccount, googleInteractiveLogin } from '../../auth/google'
import { clearTlsPins } from '../../auth/loopback-tls'
import { cancelMsLogin, msForgetAccount, msInteractiveLogin } from '../../auth/msal'
import {
  accountSecretKey,
  imapConnectOptions,
  PROVIDER_DEFAULTS,
  type AccountRow
} from '../../auth/providers'
import { deleteSecret, setSecret } from '../../auth/secrets'
import { getDb } from '../../db'
import { defaultAiEnabledForNewAccounts } from '../../org-defaults'
import { syncEngine } from '../../sync/engine'

export type AccountsHandlers = Pick<IpcHandlers, keyof typeof accountsInvokeContract>

async function testImapLogin(
  email: string,
  password: string,
  host: string,
  port: number
): Promise<void> {
  // imapConnectOptions knows the special cases (STARTTLS ports, loopback Bridge)
  const client = new ImapFlow(
    await imapConnectOptions(
      { email, provider: 'imap', imap_host: host, imap_port: port },
      { user: email, pass: password }
    )
  )
  await client.connect()
  await client.logout()
}

function getAccountRow(accountId: number): AccountRow {
  const row = getDb().prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as
    AccountRow | undefined
  if (!row) throw new Error('Konto nicht gefunden')
  return row
}

/** (Re)start the syncer with new credentials — even if it was not running (e.g. no password). */
async function restartSyncer(row: AccountRow, secretKey: string): Promise<void> {
  await syncEngine.credentialsChanged(secretKey)
  syncEngine.startAccount(row) // no-op if credentialsChanged has already started it
}

function toSummary(
  row: AccountRow,
  threadCounts: Map<number, number>,
  messageCounts: Map<number, number>
): AccountSummary {
  const { state, detail, errorSince } = syncEngine.getState(row.id)
  return {
    id: row.id,
    email: row.email,
    accountName: row.account_name,
    displayName: row.display_name,
    provider: row.provider,
    credentialType: row.credential_type,
    color: row.color ?? ACCOUNT_COLORS[0],
    syncState: state,
    lastError: detail,
    errorSince,
    signature: row.signature ?? null,
    threadCount: threadCounts.get(row.id) ?? 0,
    messageCount: messageCounts.get(row.id) ?? 0,
    syncDays: row.sync_days ?? null
  }
}

function assertAccountNameAvailable(accountName: string, exceptAccountId?: number): void {
  const conflict = getDb()
    .prepare(
      `SELECT id FROM accounts
       WHERE lower(account_name) = lower(?) AND (? IS NULL OR id <> ?)`
    )
    .get(accountName.trim(), exceptAccountId ?? null, exceptAccountId ?? null) as
    { id: number } | undefined
  if (conflict) throw new Error(`Der Kontoname „${accountName.trim()}“ ist bereits verwendet`)
}

function countThreadsByAccount(): Map<number, number> {
  const map = new Map<number, number>()
  try {
    const rows = getDb()
      .prepare(
        `SELECT f.account_id, count(DISTINCT m.thread_key) n FROM folders f
         CROSS JOIN messages m ON m.folder_id = f.id
         GROUP BY f.account_id`
      )
      .all() as Array<{ account_id: number; n: number }>
    for (const row of rows) map.set(row.account_id, row.n)
  } catch {
    // empty
  }
  return map
}

function countMessagesByAccount(): Map<number, number> {
  const map = new Map<number, number>()
  try {
    const rows = getDb()
      .prepare('SELECT account_id, count(*) n FROM messages GROUP BY account_id')
      .all() as Array<{ account_id: number; n: number }>
    for (const row of rows) map.set(row.account_id, row.n)
  } catch {
    // empty
  }
  return map
}

export const accountsHandlers: AccountsHandlers = {
  'accounts:add': async (input) => {
    const db = getDb()
    assertAccountNameAvailable(input.accountName)
    const gmail = input.provider === 'gmail' ? PROVIDER_DEFAULTS.gmail : null
    const imapHost = input.imapHost ?? gmail?.imapHost
    const imapPort = input.imapPort ?? gmail?.imapPort ?? 993
    const smtpHost = input.smtpHost ?? gmail?.smtpHost
    const smtpPort = input.smtpPort ?? gmail?.smtpPort ?? 465
    if (!imapHost || !smtpHost) throw new Error('IMAP- oder SMTP-Host fehlt')

    // App passwords often come formatted with spaces
    const password = input.password.replace(/\s+/g, '')
    await testImapLogin(input.email, password, imapHost, imapPort)

    const accountId = db.transaction(() => {
      const result = db
        .prepare(
          `INSERT INTO accounts (email, account_name, display_name, provider, credential_type,
            imap_host, imap_port, smtp_host, smtp_port, ai_enabled, color, created_at, sync_days)
           VALUES (?, ?, ?, ?, 'password', ?, ?, ?, ?, ${defaultAiEnabledForNewAccounts()}, ?, ?, ?)`
        )
        .run(
          input.email.toLowerCase(),
          input.accountName.trim(),
          input.displayName ?? null,
          input.provider,
          imapHost,
          imapPort,
          smtpHost,
          smtpPort,
          PASTEL_COLORS[Math.floor(Math.random() * PASTEL_COLORS.length)],
          Date.now(),
          input.syncDays ?? null
        )
      const id = Number(result.lastInsertRowid)
      setSecret(accountSecretKey(id), password, db)
      return id
    })()

    const row = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as AccountRow
    syncEngine.startAccount(row)
    return { accountId }
  },

  'accounts:addMicrosoft': async ({ accountName, syncDays }) => {
    assertAccountNameAvailable(accountName)
    // Browser login first — the address comes from the Microsoft account itself
    const { email } = await msInteractiveLogin()
    const db = getDb()
    const existing = db
      .prepare(
        'SELECT id, account_name, credential_type FROM accounts WHERE lower(email) = lower(?)'
      )
      .get(email) as
      | { id: number; account_name: string; credential_type: AccountRow['credential_type'] }
      | undefined
    if (existing) {
      if (existing.credential_type !== 'oauth-ms') {
        await msForgetAccount(email).catch(() => {})
      }
      // Connecting twice is practically always a mistake — block clearly
      throw new Error(`${email} ist bereits als „${existing.account_name}“ verbunden`)
    }

    const ms = PROVIDER_DEFAULTS.microsoft
    const result = db
      .prepare(
        `INSERT INTO accounts (email, account_name, display_name, provider, credential_type,
          imap_host, imap_port, smtp_host, smtp_port, ai_enabled, color, created_at, sync_days)
         VALUES (?, ?, NULL, 'microsoft', 'oauth-ms', ?, ?, ?, ?, ${defaultAiEnabledForNewAccounts()}, ?, ?, ?)`
      )
      .run(
        email.toLowerCase(),
        accountName.trim(),
        ms.imapHost,
        ms.imapPort,
        ms.smtpHost,
        ms.smtpPort,
        PASTEL_COLORS[Math.floor(Math.random() * PASTEL_COLORS.length)],
        Date.now(),
        syncDays ?? null
      )
    const accountId = Number(result.lastInsertRowid)
    const row = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as AccountRow
    syncEngine.startAccount(row)
    return { accountId, email }
  },

  'accounts:addGoogle': async ({ accountName, syncDays }) => {
    assertAccountNameAvailable(accountName)
    // Browser login first — the address comes from the Google account itself
    const { email } = await googleInteractiveLogin()
    const db = getDb()
    const existing = db
      .prepare(
        'SELECT id, account_name, credential_type FROM accounts WHERE lower(email) = lower(?)'
      )
      .get(email) as
      | { id: number; account_name: string; credential_type: AccountRow['credential_type'] }
      | undefined
    if (existing) {
      // Adding an already connected address again is practically always a
      // mistake — block clearly instead of silently reporting "success". The
      // just-stored refresh token is only kept if the account runs via Google
      // OAuth anyway (then it is simply the freshest one).
      if (existing.credential_type !== 'oauth-google') {
        forgetGoogleAccount(email)
      }
      throw new Error(
        `${email} ist bereits als „${existing.account_name}“ verbunden – trenne das Konto zuerst, um auf die Google-Anmeldung umzustellen`
      )
    }

    const g = PROVIDER_DEFAULTS.gmail
    const result = db
      .prepare(
        `INSERT INTO accounts (email, account_name, display_name, provider, credential_type,
          imap_host, imap_port, smtp_host, smtp_port, ai_enabled, color, created_at, sync_days)
         VALUES (?, ?, NULL, 'gmail', 'oauth-google', ?, ?, ?, ?, ${defaultAiEnabledForNewAccounts()}, ?, ?, ?)`
      )
      .run(
        email.toLowerCase(),
        accountName.trim(),
        g.imapHost,
        g.imapPort,
        g.smtpHost,
        g.smtpPort,
        PASTEL_COLORS[Math.floor(Math.random() * PASTEL_COLORS.length)],
        Date.now(),
        syncDays ?? null
      )
    const accountId = Number(result.lastInsertRowid)
    const row = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as AccountRow
    syncEngine.startAccount(row)
    return { accountId, email }
  },

  'accounts:list': () => {
    const rows = getDb().prepare('SELECT * FROM accounts ORDER BY id').all() as AccountRow[]
    const threadCounts = countThreadsByAccount()
    const messageCounts = countMessagesByAccount()
    return { accounts: rows.map((row) => toSummary(row, threadCounts, messageCounts)) }
  },

  'accounts:update': async ({ accountId, accountName, signature, color, syncDays }) => {
    const db = getDb()
    const { savedAccountName, syncWindowChanged } = db.transaction(() => {
      let name: string | undefined
      if (accountName !== undefined) {
        const cleanName = accountName.trim()
        assertAccountNameAvailable(cleanName, accountId)
        db.prepare('UPDATE accounts SET account_name = ? WHERE id = ?').run(cleanName, accountId)
        name = cleanName
      }
      if (signature !== undefined) {
        db.prepare('UPDATE accounts SET signature = ? WHERE id = ?').run(
          signature && signature.trim() ? signature : null,
          accountId
        )
      }
      if (color !== undefined) {
        db.prepare('UPDATE accounts SET color = ? WHERE id = ?').run(color, accountId)
      }
      let windowChanged = false
      if (syncDays !== undefined) {
        const before = db.prepare('SELECT sync_days FROM accounts WHERE id = ?').get(accountId) as
          { sync_days: number | null } | undefined
        db.prepare('UPDATE accounts SET sync_days = ? WHERE id = ?').run(syncDays, accountId)
        windowChanged = Boolean(before && before.sync_days !== syncDays)
      }
      return { savedAccountName: name, syncWindowChanged: windowChanged }
    })()

    // Restart the syncer so the new window applies immediately — a larger one
    // loads on reconnect (the backfill guard compares the boundary).
    if (syncWindowChanged) {
      await syncEngine.stopAccount(accountId)
      const row = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as
        AccountRow | undefined
      if (row) syncEngine.startAccount(row)
    }
    return { ok: true, accountName: savedAccountName }
  },

  'accounts:updatePassword': async ({ accountId, password: rawPassword }) => {
    const row = getAccountRow(accountId)
    if (row.credential_type !== 'password' && row.credential_type !== 'bridge') {
      throw new Error(
        'Dieses Konto meldet sich über den Browser an – bitte „Erneut anmelden“ verwenden'
      )
    }
    // App passwords often come formatted with spaces (as with accounts:add)
    const password = rawPassword.replace(/\s+/g, '')
    // Verify first, then store: a wrong password overwrites nothing
    await testImapLogin(row.email, password, row.imap_host, row.imap_port)
    // Newly entered credentials = consent to the current Bridge certificate
    // (e.g. after reinstalling); the syncer pins it on the next connection.
    clearTlsPins(accountId)
    const key = accountSecretKey(accountId)
    setSecret(key, password)
    await restartSyncer(row, key)
    return { ok: true }
  },

  'accounts:reauthorize': async ({ accountId }) => {
    const row = getAccountRow(accountId)
    if (row.credential_type !== 'oauth-google' && row.credential_type !== 'oauth-ms') {
      throw new Error('Dieses Konto nutzt ein Passwort – bitte „Passwort neu eingeben“ verwenden')
    }
    const google = row.credential_type === 'oauth-google'
    const { email } = google ? await googleInteractiveLogin() : await msInteractiveLogin()
    if (email.toLowerCase() !== row.email.toLowerCase()) {
      // Wrong account chosen in the browser: do not keep its token unless
      // it belongs to another connected mailbox anyway.
      const other = getDb()
        .prepare('SELECT 1 FROM accounts WHERE lower(email) = lower(?)')
        .get(email)
      if (!other) {
        if (google) forgetGoogleAccount(email)
        else await msForgetAccount(email).catch(() => {})
      }
      throw new Error(
        `Angemeldet als ${email}, erwartet war ${row.email} — bitte mit dem richtigen Konto anmelden`
      )
    }
    // The login already replaced token/cache; syncer leaves needs-reauth
    await restartSyncer(row, accountSecretKey(accountId))
    return { ok: true, email: row.email }
  },

  'accounts:remove': async ({ accountId }) => {
    const row = getDb().prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as
      AccountRow | undefined
    await syncEngine.stopAccount(accountId)
    getDb().prepare('DELETE FROM accounts WHERE id = ?').run(accountId)
    deleteSecret(accountSecretKey(accountId))
    // Google refresh token is tied to the address, not the account ID
    if (row?.credential_type === 'oauth-google') {
      forgetGoogleAccount(row.email)
    } else if (row?.credential_type === 'oauth-ms') {
      // MSAL serializes all accounts into one cache blob (ms.tokenCache) —
      // otherwise the refresh token survives the account deletion in the vault.
      await msForgetAccount(row.email).catch(() => {})
    }
    return { ok: true }
  },

  'accounts:cancelOAuth': ({ provider }) => ({
    // Aborts the waiting browser login — the matching addGoogle/
    // addMicrosoft invoke thereby rejects, the renderer cleans up silently.
    canceled: provider === 'gmail' ? cancelGoogleLogin() : cancelMsLogin()
  })
}
