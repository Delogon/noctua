import type Database from 'better-sqlite3-multiple-ciphers'
import * as openpgp from 'openpgp'
import MailComposer from 'nodemailer/lib/mail-composer'
import MimeNode from 'nodemailer/lib/mime-node'
import type Mail from 'nodemailer/lib/mailer'
import { getSetting } from '../db'
import { encryptionRequired } from '../org-policy'
import type { EncryptionPlan, PlanInput, RecipientKeyState } from '../mail-security/types'
import {
  addPostQuantumSubkey,
  encryptsPostQuantum,
  generateOwnKey,
  hasPostQuantumSubkey,
  listOwnKeys,
  postQuantumEnabled,
  recentKeyChange,
  sendingKeyFor,
  shareablePublicKey
} from './keystore'
import { findRecipientKey } from './lookup'

export type { EncryptionPlan, PlanInput, RecipientKeyState } from '../mail-security/types'

/**
 * Outgoing OpenPGP helpers. S/MIME fallback & unified security planning live in
 * `../mail-security/outgoing.ts` so OpenPGP stays decoupled from S/MIME.
 */

export const PGP_AUTOCRYPT_KEY = 'pgp.autocrypt'
export const PGP_ENCRYPT_DEFAULT_KEY = 'pgp.encryptDefault'

export function autocryptEnabled(): boolean {
  return getSetting(PGP_AUTOCRYPT_KEY) !== '0'
}

export function encryptByDefault(): boolean {
  return getSetting(PGP_ENCRYPT_DEFAULT_KEY) !== '0'
}

interface AccountLike {
  id: number
  email: string
  display_name: string | null
}

/** Creates the account's key if Autocrypt is on and it has none yet. */
export async function ensureAccountKey(
  db: Database.Database,
  account: AccountLike
): Promise<openpgp.PrivateKey | null> {
  const existing = await sendingKeyFor(db, account.id)
  if (existing) return upgradeToPostQuantum(db, account.id, existing)
  if (!autocryptEnabled()) return null
  // A key that is merely expired is the user's to extend or replace — never
  // silently create a second identity next to it.
  if (listOwnKeys(db).some((k) => k.accountId === account.id)) return null
  await generateOwnKey(db, {
    accountId: account.id,
    name: account.display_name,
    email: account.email
  })
  return sendingKeyFor(db, account.id)
}

/**
 * Keys Noctua generated before post-quantum support get the ML-KEM subkey on
 * their next use. Imported keys are left alone (they may also live in GnuPG,
 * which cannot decrypt to that subkey) — Settings offers it explicitly.
 */
async function upgradeToPostQuantum(
  db: Database.Database,
  accountId: number,
  key: openpgp.PrivateKey
): Promise<openpgp.PrivateKey> {
  if (!postQuantumEnabled() || (await hasPostQuantumSubkey(key))) return key
  const fingerprint = key.getFingerprint().toUpperCase()
  const info = listOwnKeys(db).find((k) => k.fingerprint === fingerprint)
  if (info?.origin !== 'generated') return key
  try {
    await addPostQuantumSubkey(db, fingerprint)
    return (await sendingKeyFor(db, accountId)) ?? key
  } catch (error) {
    console.warn(
      `[pgp] Post-Quanten-Unterschlüssel nicht ergänzt: ${error instanceof Error ? error.message.slice(0, 80) : 'unbekannt'}`
    )
    return key
  }
}

/** Autocrypt header value (Autocrypt Level 1), folded for a prepared header. */
export function autocryptHeader(
  address: string,
  key: openpgp.Key,
  includePostQuantum = false
): string {
  const keydata = Buffer.from(shareablePublicKey(key, includePostQuantum).write()).toString(
    'base64'
  )
  const folded = keydata.match(/.{1,72}/g)!.join('\r\n ')
  const prefer = encryptByDefault() ? 'prefer-encrypt=mutual; ' : ''
  return `addr=${address.toLowerCase()}; ${prefer}keydata=\r\n ${folded}`
}

/** The organization requires encryption for this mail (calendar replies excepted). */
export function mustEncrypt(mail: { icalEvent?: unknown; system?: boolean }): boolean {
  return encryptionRequired() && !mail.icalEvent && !mail.system
}

export interface PgpResolvedPlan {
  uniqueRecipients: string[]
  recipients: EncryptionPlan['recipients']
  signingKey: openpgp.PrivateKey | null
  keys: openpgp.PublicKey[]
  pgpPossible: boolean
  required: boolean
  wanted: boolean
  recipientsPostQuantum: boolean
  postQuantum: boolean
}

export async function resolvePgpPlan(
  db: Database.Database,
  input: PlanInput
): Promise<PgpResolvedPlan> {
  const account = db
    .prepare('SELECT id, email, display_name FROM accounts WHERE id = ?')
    .get(input.accountId) as AccountLike | undefined
  const signingKey = account ? await ensureAccountKey(db, account) : null
  const uniqueRecipients = [
    ...new Set(input.recipients.map((a) => a.trim().toLowerCase()))
  ].filter(Boolean)
  const found = await Promise.all(
    uniqueRecipients.map((address) => findRecipientKey(db, address, { lookup: input.lookup }))
  )
  const recipients = uniqueRecipients.map((address, i) => {
    const key = found[i]
    return {
      address,
      state: (key ? 'key' : 'missing') as RecipientKeyState,
      keyChangedAt: key ? recentKeyChange(db, address, key.getFingerprint()) : null
    }
  })
  const keys = found.filter((k): k is openpgp.PublicKey => k !== null)
  const required = encryptionRequired() && !input.system
  const wanted = required || (input.encrypt ?? encryptByDefault())
  const pgpPossible =
    !!signingKey && uniqueRecipients.length > 0 && keys.length === uniqueRecipients.length
  const encrypt = pgpPossible && wanted
  const recipientsPostQuantum =
    keys.length === uniqueRecipients.length &&
    uniqueRecipients.length > 0 &&
    (await Promise.all(keys.map((k) => encryptsPostQuantum(k)))).every(Boolean)
  // Quantum-safe only if no session-key copy goes to a classic subkey
  const postQuantum = encrypt && recipientsPostQuantum && (await encryptsPostQuantum(signingKey!))

  return {
    uniqueRecipients,
    recipients,
    signingKey,
    keys,
    pgpPossible,
    required,
    wanted,
    recipientsPostQuantum,
    postQuantum
  }
}

export interface PgpEncryptionPayload {
  keys: openpgp.PublicKey[]
  signingKey: openpgp.PrivateKey
  /** Bcc present: hide recipient key IDs (wildcard), so Bcc stays secret. */
  hideRecipients: boolean
}

/**
 * Builds the complete PGP/MIME message. The inner part is the mail exactly as
 * it would have gone out (text, HTML, signature image, calendar part) plus the
 * protected headers; outside only routing headers and the placeholder subject.
 */
export async function buildEncryptedMail(
  message: Mail.Options & { messageId: string; date: Date },
  security: PgpEncryptionPayload,
  autocrypt: string | null
): Promise<Buffer> {
  const innerRoot = new MailComposer({ ...message, bcc: undefined, headers: undefined }).compile()
  // Protected headers (draft-autocrypt-lamps-protected-headers): the inner
  // root carries From/To/Cc/Subject/Date/Message-ID itself; MailComposer
  // already wrote them, we only mark the part.
  const innerType = innerRoot.getHeader('Content-Type') || 'text/plain'
  innerRoot.setHeader('Content-Type', `${innerType}; protected-headers="v1"`)
  const inner = await innerRoot.build()

  const armored = await openpgp.encrypt({
    message: await openpgp.createMessage({ binary: new Uint8Array(inner) }),
    encryptionKeys: security.keys,
    signingKeys: security.signingKey,
    wildcard: security.hideRecipients,
    format: 'armored'
  })

  const outer = new MimeNode('multipart/encrypted; protocol="application/pgp-encrypted"')
  outer.setHeader({
    From: message.from as string,
    To: message.to as string,
    ...(message.cc ? { Cc: message.cc as string } : {}),
    Subject: '...',
    Date: message.date.toUTCString().replace(/GMT/, '+0000'),
    'Message-ID': message.messageId,
    ...(message.inReplyTo ? { 'In-Reply-To': message.inReplyTo as string } : {}),
    ...(message.references ? { References: message.references as string } : {})
  })
  if (autocrypt) outer.setHeader('Autocrypt', { prepared: true, value: autocrypt })
  outer
    .createChild('application/pgp-encrypted')
    .setHeader('Content-Description', 'PGP/MIME version identification')
    .setHeader('Content-Transfer-Encoding', '7bit')
    .setContent('Version: 1\r\n')
  outer
    .createChild('application/octet-stream; name="encrypted.asc"')
    .setHeader('Content-Description', 'OpenPGP encrypted message')
    .setHeader('Content-Disposition', 'inline; filename="encrypted.asc"')
    .setHeader('Content-Transfer-Encoding', '7bit')
    .setContent(armored)
  return outer.build()
}
