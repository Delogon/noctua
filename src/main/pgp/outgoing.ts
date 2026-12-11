import type Database from 'better-sqlite3-multiple-ciphers'
import { encryptionRequired } from '../org-policy'
import * as openpgp from 'openpgp'
import MailComposer from 'nodemailer/lib/mail-composer'
import MimeNode from 'nodemailer/lib/mime-node'
import type Mail from 'nodemailer/lib/mailer'
import { getSetting } from '../db'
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
import { signingCertFor } from '../smime/certstore'
import { peerCertFor } from '../smime/peers'
import type { SmimeSigner } from '../smime/sign'

/**
 * Outgoing OpenPGP. Settings (all default on, all switchable):
 *  - `pgp.autocrypt`: own key per account is created automatically and its
 *    public key rides along in an Autocrypt header on every mail, so contacts
 *    can answer encrypted without any setup.
 *  - `pgp.encryptDefault`: encrypt automatically whenever every recipient has
 *    a key. Off = only when switched on in the composer.
 * Encrypted mail is PGP/MIME (RFC 3156), signed, with protected headers
 * (real subject inside, "..." outside) and always also encrypted to the
 * sender's own key so the copy in Sent stays readable.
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

export type RecipientKeyState = 'key' | 'missing'

export interface EncryptionPlan {
  /** Every recipient has a key and the sender has one. */
  possible: boolean
  /** Final decision for this send. */
  encrypt: boolean
  recipients: Array<{
    address: string
    state: RecipientKeyState
    /** The key replaced an earlier one recently (ms epoch), else null. */
    keyChangedAt: number | null
  }>
  /** The sender has no usable own key (and none can be created). */
  missingOwnKey: boolean
  /** Encrypted and every key used is post-quantum (ML-KEM-768+X25519). */
  postQuantum: boolean
  /** The organization requires encryption: no plain-text sending. */
  required: boolean
  /**
   * How it would be encrypted: OpenPGP first; S/MIME when not everyone has
   * an OpenPGP key but everyone has a certificate (and so does the sender).
   */
  method: 'pgp' | 'smime' | null
}

interface PlanInput {
  accountId: number
  recipients: string[]
  /** undefined = automatic (setting), true/false = composer toggle */
  encrypt?: boolean
  /** Ask WKD / keys.openpgp.org for missing keys (per setting). */
  lookup: boolean
  /** Calendar replies (iMIP): exempt from the organization's must-encrypt rule */
  system?: boolean
}

interface ResolvedPlan extends EncryptionPlan {
  /** Every recipient's key supports RFC 9980 — safe to share our ML-KEM subkey. */
  recipientsPostQuantum: boolean
  keys: openpgp.PublicKey[]
  signingKey: openpgp.PrivateKey | null
  smime: { signer: SmimeSigner; certificates: Buffer[] } | null
}

/** S/MIME for these recipients: own certificate plus one for everyone. */
function smimeFor(
  db: Database.Database,
  accountId: number,
  recipients: string[]
): ResolvedPlan['smime'] {
  if (recipients.length === 0) return null
  const certificates = recipients.map((address) => peerCertFor(db, address))
  if (certificates.some((c) => c === null)) return null
  const signer = signingCertFor(db, accountId)
  return signer ? { signer, certificates: certificates as Buffer[] } : null
}

async function resolvePlan(db: Database.Database, input: PlanInput): Promise<ResolvedPlan> {
  const account = db
    .prepare('SELECT id, email, display_name FROM accounts WHERE id = ?')
    .get(input.accountId) as AccountLike | undefined
  const signingKey = account ? await ensureAccountKey(db, account) : null
  const unique = [...new Set(input.recipients.map((a) => a.trim().toLowerCase()))].filter(Boolean)
  const found = await Promise.all(
    unique.map((address) => findRecipientKey(db, address, { lookup: input.lookup }))
  )
  const recipients = unique.map((address, i) => {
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
  const pgpPossible = !!signingKey && unique.length > 0 && keys.length === unique.length
  const smime = pgpPossible ? null : smimeFor(db, input.accountId, unique)
  if (smime) {
    return {
      possible: true,
      encrypt: wanted,
      recipients: unique.map((address) => ({
        address,
        state: 'key' as RecipientKeyState,
        keyChangedAt: null
      })),
      missingOwnKey: false,
      postQuantum: false,
      required,
      method: 'smime',
      recipientsPostQuantum: false,
      keys: [],
      signingKey,
      smime
    }
  }
  const possible = pgpPossible
  const encrypt = possible && wanted
  const recipientsPostQuantum =
    keys.length === unique.length &&
    unique.length > 0 &&
    (await Promise.all(keys.map((k) => encryptsPostQuantum(k)))).every(Boolean)
  // Quantum-safe only if no session-key copy goes to a classic subkey
  const postQuantum = encrypt && recipientsPostQuantum && (await encryptsPostQuantum(signingKey!))
  return {
    possible,
    encrypt,
    recipients,
    missingOwnKey: !signingKey,
    postQuantum,
    required,
    method: possible ? 'pgp' : null,
    recipientsPostQuantum,
    keys,
    signingKey,
    smime: null
  }
}

/** Composer view: who has a key, would this mail be encrypted. */
export async function planEncryption(
  db: Database.Database,
  input: PlanInput
): Promise<EncryptionPlan> {
  const { possible, encrypt, recipients, missingOwnKey, postQuantum, required, method } =
    await resolvePlan(db, input)
  return { possible, encrypt, recipients, missingOwnKey, postQuantum, required, method }
}

/** The organization requires encryption for this mail (calendar replies excepted). */
export function mustEncrypt(mail: { icalEvent?: unknown; system?: boolean }): boolean {
  return encryptionRequired() && !mail.icalEvent && !mail.system
}

export class EncryptionUnavailableError extends Error {
  constructor(missing: string[], missingOwnKey: boolean) {
    super(
      missingOwnKey
        ? 'Verschlüsselt senden geht nicht: für dieses Konto gibt es keinen eigenen Schlüssel'
        : `Verschlüsselt senden geht nicht: kein Schlüssel für ${missing.join(', ')}`
    )
    this.name = 'EncryptionUnavailableError'
  }
}

export interface OutgoingSecurity {
  /** Autocrypt header value (prepared), or null */
  autocrypt: string | null
  /** Set when the mail goes out encrypted. */
  encryption: {
    keys: openpgp.PublicKey[]
    signingKey: openpgp.PrivateKey
    /** Bcc present: hide recipient key IDs (wildcard), so Bcc stays secret. */
    hideRecipients: boolean
  } | null
  /** Set when the mail goes out S/MIME encrypted (signed inside). */
  smime: { signer: SmimeSigner; certificates: Buffer[] } | null
}

/**
 * Decides how a mail goes out. An explicit `encrypt: true` that cannot be
 * honoured throws — the mail must never silently go out in plain text when
 * the user asked for encryption.
 */
export async function outgoingSecurity(
  db: Database.Database,
  mail: {
    accountId: number
    to: string[]
    cc: string[]
    bcc?: string[]
    encrypt?: boolean
    icalEvent?: unknown
  },
  fromAddress: string
): Promise<OutgoingSecurity> {
  const bcc = mail.bcc ?? []
  const system = !!mail.icalEvent
  const plan = await resolvePlan(db, {
    accountId: mail.accountId,
    recipients: [...mail.to, ...mail.cc, ...bcc],
    encrypt: mail.encrypt,
    lookup: mail.encrypt !== false || mustEncrypt({ ...mail, system }),
    system
  })
  if ((mail.encrypt === true || plan.required) && !plan.encrypt) {
    throw new EncryptionUnavailableError(
      plan.recipients.filter((r) => r.state === 'missing').map((r) => r.address),
      plan.missingOwnKey
    )
  }
  const smimeEncrypted = Boolean(plan.encrypt && plan.smime)
  const autocrypt =
    !smimeEncrypted && autocryptEnabled() && plan.signingKey
      ? autocryptHeader(fromAddress, plan.signingKey, plan.recipientsPostQuantum)
      : null
  return {
    autocrypt,
    smime:
      plan.encrypt && plan.smime
        ? {
            signer: plan.smime.signer,
            // Own certificate too: the Sent copy stays readable
            certificates: [...plan.smime.certificates, plan.smime.signer.certificate]
          }
        : null,
    encryption:
      plan.encrypt && plan.method === 'pgp' && plan.signingKey
        ? {
            keys: [...plan.keys, plan.signingKey.toPublic()],
            signingKey: plan.signingKey,
            hideRecipients: bcc.length > 0
          }
        : null
  }
}

/**
 * Builds the complete PGP/MIME message. The inner part is the mail exactly as
 * it would have gone out (text, HTML, signature image, calendar part) plus the
 * protected headers; outside only routing headers and the placeholder subject.
 */
export async function buildEncryptedMail(
  message: Mail.Options & { messageId: string; date: Date },
  security: NonNullable<OutgoingSecurity['encryption']>,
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
