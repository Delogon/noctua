import type Database from 'better-sqlite3-multiple-ciphers'
import { ImapFlow } from 'imapflow'
import { UserError } from '@shared/errors'
import { ACCOUNT_COLORS, PASTEL_COLORS, type AccountSummary } from '@shared/types'
import { cancelGoogleLogin, forgetGoogleAccount, googleInteractiveLogin } from '../auth/google'
import { clearTlsPins } from '../auth/loopback-tls'
import { cancelMsLogin, msForgetAccount, msInteractiveLogin } from '../auth/msal'
import {
  accountSecretKey,
  imapConnectOptions,
  PROVIDER_DEFAULTS,
  type AccountRow
} from '../auth/providers'
import { deleteSecret, setSecret } from '../auth/secrets'
import { getSetting } from '../db'
import { defaultAiEnabledForNewAccounts } from '../org-defaults'
import { isAuthFailure } from '../sync/envelope-mapper'
import { syncEngine } from '../sync/engine'

async function testImapLogin(
  db: Database.Database,
  email: string,
  password: string,
  host: string,
  port: number
): Promise<void> {
  const client = new ImapFlow(
    await imapConnectOptions(
      { email, provider: 'imap', imap_host: host, imap_port: port },
      { user: email, pass: password }
    )
  )
  try {
    await client.connect()
    await client.logout()
  } catch (error) {
    if (isAuthFailure(error)) {
      const en = getSetting('ui.language', db) === 'en'
      throw new UserError(
        en
          ? 'Sign-in failed — please check your password'
          : 'Anmeldung fehlgeschlagen – bitte Passwort prüfen'
      )
    }
    throw error
  }
}

export function getAccountRow(db: Database.Database, accountId: number): AccountRow {
  const row = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as
    | AccountRow
    | undefined
  if (!row) throw new UserError('Konto nicht gefunden')
  return row
}

export function getAccountIdentity(
  db: Database.Database,
  accountId: number
): { email: string; display_name: string | null } {
  const row = db
    .prepare('SELECT email, display_name FROM accounts WHERE id = ?')
    .get(accountId) as { email: string; display_name: string | null } | undefined
  if (!row) throw new UserError('Konto nicht gefunden')
  return row
}

export function listAccountNetworkInfo(db: Database.Database): Array<{
  email: string
  credentialType: string
  imapHost: string
  smtpHost: string
}> {
  return (
    db
      .prepare('SELECT email, credential_type, imap_host, smtp_host FROM accounts ORDER BY id')
      .all() as Array<{
      email: string
      credential_type: string
      imap_host: string
      smtp_host: string
    }>
  ).map((a) => ({
    email: a.email,
    credentialType: a.credential_type,
    imapHost: a.imap_host,
    smtpHost: a.smtp_host
  }))
}

async function restartSyncer(row: AccountRow, secretKey: string): Promise<void> {
  await syncEngine.credentialsChanged(secretKey)
  syncEngine.startAccount(row)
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

function assertAccountNameAvailable(
  db: Database.Database,
  accountName: string,
  exceptAccountId?: number
): void {
  const conflict = db
    .prepare(
      `SELECT id FROM accounts
       WHERE lower(account_name) = lower(?) AND (? IS NULL OR id <> ?)`
    )
    .get(accountName.trim(), exceptAccountId ?? null, exceptAccountId ?? null) as
    | { id: number }
    | undefined
  if (conflict) {
    throw new UserError(`Der Kontoname „${accountName.trim()}“ ist bereits verwendet`)
  }
}

function countThreadsByAccount(db: Database.Database): Map<number, number> {
  const map = new Map<number, number>()
  try {
    const rows = db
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

function countMessagesByAccount(db: Database.Database): Map<number, number> {
  const map = new Map<number, number>()
  try {
    const rows = db
      .prepare('SELECT account_id, count(*) n FROM messages GROUP BY account_id')
      .all() as Array<{ account_id: number; n: number }>
    for (const row of rows) map.set(row.account_id, row.n)
  } catch {
    // empty
  }
  return map
}

export function listAccountSummaries(db: Database.Database): AccountSummary[] {
  const rows = db.prepare('SELECT * FROM accounts ORDER BY id').all() as AccountRow[]
  const threadCounts = countThreadsByAccount(db)
  const messageCounts = countMessagesByAccount(db)
  return rows.map((row) => toSummary(row, threadCounts, messageCounts))
}

export async function addPasswordAccount(
  db: Database.Database,
  input: {
    email: string
    accountName: string
    displayName?: string
    provider: 'imap' | 'gmail' | 'microsoft'
    password: string
    imapHost?: string
    imapPort?: number
    smtpHost?: string
    smtpPort?: number
    syncDays?: number | null
  }
): Promise<{ accountId: number }> {
  assertAccountNameAvailable(db, input.accountName)
  const gmail = input.provider === 'gmail' ? PROVIDER_DEFAULTS.gmail : null
  const imapHost = input.imapHost ?? gmail?.imapHost
  const imapPort = input.imapPort ?? gmail?.imapPort ?? 993
  const smtpHost = input.smtpHost ?? gmail?.smtpHost
  const smtpPort = input.smtpPort ?? gmail?.smtpPort ?? 465
  if (!imapHost || !smtpHost) throw new UserError('IMAP- oder SMTP-Host fehlt')

  const password = input.password.replace(/\s+/g, '')
  await testImapLogin(db, input.email, password, imapHost, imapPort)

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

  const row = getAccountRow(db, accountId)
  syncEngine.startAccount(row)
  return { accountId }
}

export async function addMicrosoftAccount(
  db: Database.Database,
  input: { accountName: string; syncDays?: number | null }
): Promise<{ accountId: number; email: string }> {
  assertAccountNameAvailable(db, input.accountName)
  const { email } = await msInteractiveLogin()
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
    throw new UserError(`${email} ist bereits als „${existing.account_name}“ verbunden`)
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
      input.accountName.trim(),
      ms.imapHost,
      ms.imapPort,
      ms.smtpHost,
      ms.smtpPort,
      PASTEL_COLORS[Math.floor(Math.random() * PASTEL_COLORS.length)],
      Date.now(),
      input.syncDays ?? null
    )
  const accountId = Number(result.lastInsertRowid)
  const row = getAccountRow(db, accountId)
  syncEngine.startAccount(row)
  return { accountId, email }
}

export async function addGoogleAccount(
  db: Database.Database,
  input: { accountName: string; syncDays?: number | null }
): Promise<{ accountId: number; email: string }> {
  assertAccountNameAvailable(db, input.accountName)
  const { email } = await googleInteractiveLogin()
  const existing = db
    .prepare(
      'SELECT id, account_name, credential_type FROM accounts WHERE lower(email) = lower(?)'
    )
    .get(email) as
    | { id: number; account_name: string; credential_type: AccountRow['credential_type'] }
    | undefined
  if (existing) {
    if (existing.credential_type !== 'oauth-google') {
      forgetGoogleAccount(email)
    }
    throw new UserError(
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
      input.accountName.trim(),
      g.imapHost,
      g.imapPort,
      g.smtpHost,
      g.smtpPort,
      PASTEL_COLORS[Math.floor(Math.random() * PASTEL_COLORS.length)],
      Date.now(),
      input.syncDays ?? null
    )
  const accountId = Number(result.lastInsertRowid)
  const row = getAccountRow(db, accountId)
  syncEngine.startAccount(row)
  return { accountId, email }
}

export async function updateAccount(
  db: Database.Database,
  input: {
    accountId: number
    accountName?: string
    signature?: string | null
    color?: string
    syncDays?: number | null
  }
): Promise<{ ok: true; accountName?: string }> {
  const { savedAccountName, syncWindowChanged } = db.transaction(() => {
    let name: string | undefined
    if (input.accountName !== undefined) {
      const cleanName = input.accountName.trim()
      assertAccountNameAvailable(db, cleanName, input.accountId)
      db.prepare('UPDATE accounts SET account_name = ? WHERE id = ?').run(cleanName, input.accountId)
      name = cleanName
    }
    if (input.signature !== undefined) {
      db.prepare('UPDATE accounts SET signature = ? WHERE id = ?').run(
        input.signature && input.signature.trim() ? input.signature : null,
        input.accountId
      )
    }
    if (input.color !== undefined) {
      db.prepare('UPDATE accounts SET color = ? WHERE id = ?').run(input.color, input.accountId)
    }
    let windowChanged = false
    if (input.syncDays !== undefined) {
      const before = db
        .prepare('SELECT sync_days FROM accounts WHERE id = ?')
        .get(input.accountId) as { sync_days: number | null } | undefined
      db.prepare('UPDATE accounts SET sync_days = ? WHERE id = ?').run(
        input.syncDays,
        input.accountId
      )
      windowChanged = Boolean(before && before.sync_days !== input.syncDays)
    }
    return { savedAccountName: name, syncWindowChanged: windowChanged }
  })()

  if (syncWindowChanged) {
    await syncEngine.stopAccount(input.accountId)
    const row = db.prepare('SELECT * FROM accounts WHERE id = ?').get(input.accountId) as
      | AccountRow
      | undefined
    if (row) syncEngine.startAccount(row)
  }
  return { ok: true, accountName: savedAccountName }
}

export async function updateAccountPassword(
  db: Database.Database,
  accountId: number,
  rawPassword: string
): Promise<{ ok: true }> {
  const row = getAccountRow(db, accountId)
  if (row.credential_type !== 'password' && row.credential_type !== 'bridge') {
    throw new UserError(
      'Dieses Konto meldet sich über den Browser an – bitte „Erneut anmelden“ verwenden'
    )
  }
  const password = rawPassword.replace(/\s+/g, '')
  await testImapLogin(db, row.email, password, row.imap_host, row.imap_port)
  clearTlsPins(accountId)
  const key = accountSecretKey(accountId)
  setSecret(key, password, db)
  await restartSyncer(row, key)
  return { ok: true }
}

export async function reauthorizeAccount(
  db: Database.Database,
  accountId: number
): Promise<{ ok: true; email: string }> {
  const row = getAccountRow(db, accountId)
  if (row.credential_type !== 'oauth-google' && row.credential_type !== 'oauth-ms') {
    throw new UserError('Dieses Konto nutzt ein Passwort – bitte „Passwort neu eingeben“ verwenden')
  }
  const google = row.credential_type === 'oauth-google'
  const { email } = google ? await googleInteractiveLogin() : await msInteractiveLogin()
  if (email.toLowerCase() !== row.email.toLowerCase()) {
    const other = db.prepare('SELECT 1 FROM accounts WHERE lower(email) = lower(?)').get(email)
    if (!other) {
      if (google) forgetGoogleAccount(email)
      else await msForgetAccount(email).catch(() => {})
    }
    throw new UserError(
      `Angemeldet als ${email}, erwartet war ${row.email} — bitte mit dem richtigen Konto anmelden`
    )
  }
  await restartSyncer(row, accountSecretKey(accountId))
  return { ok: true, email: row.email }
}

export async function removeAccount(
  db: Database.Database,
  accountId: number
): Promise<{ ok: true }> {
  const row = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) as
    | AccountRow
    | undefined
  await syncEngine.stopAccount(accountId)
  db.prepare('DELETE FROM accounts WHERE id = ?').run(accountId)
  deleteSecret(accountSecretKey(accountId), db)
  if (row?.credential_type === 'oauth-google') {
    forgetGoogleAccount(row.email)
  } else if (row?.credential_type === 'oauth-ms') {
    await msForgetAccount(row.email).catch(() => {})
  }
  return { ok: true }
}

export function cancelOAuthLogin(provider: 'gmail' | 'microsoft'): { canceled: boolean } {
  return { canceled: provider === 'gmail' ? cancelGoogleLogin() : cancelMsLogin() }
}
