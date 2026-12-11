import type Database from 'better-sqlite3-multiple-ciphers'
import type Mail from 'nodemailer/lib/mailer'
import {
  autocryptEnabled,
  autocryptHeader,
  buildEncryptedMail,
  mustEncrypt,
  resolvePgpPlan,
  type PgpEncryptionPayload
} from '../pgp/outgoing'
import { signingCertFor } from '../smime/certstore'
import { peerCertFor } from '../smime/peers'
import {
  buildSmimeEncryptedMail,
  buildSmimeSignedMail,
  smimeSignEnabled,
  type SmimeSigner
} from '../smime/sign'
import {
  EncryptionUnavailableError,
  type EncryptionPlan,
  type PlanInput,
  type RecipientKeyState
} from './types'

export {
  buildEncryptedMail,
  EncryptionUnavailableError,
  mustEncrypt,
  type EncryptionPlan,
  type RecipientKeyState
}

interface ResolvedSecurityPlan extends EncryptionPlan {
  pgp: Awaited<ReturnType<typeof resolvePgpPlan>>
  smime: { signer: SmimeSigner; certificates: Buffer[] } | null
}

/** S/MIME for these recipients: own certificate plus one for everyone. */
function smimeFor(
  db: Database.Database,
  accountId: number,
  recipients: string[]
): ResolvedSecurityPlan['smime'] {
  if (recipients.length === 0) return null
  const certificates = recipients.map((address) => peerCertFor(db, address))
  if (certificates.some((c) => c === null)) return null
  const signer = signingCertFor(db, accountId)
  return signer ? { signer, certificates: certificates as Buffer[] } : null
}

async function resolveSecurityPlan(
  db: Database.Database,
  input: PlanInput
): Promise<ResolvedSecurityPlan> {
  const pgp = await resolvePgpPlan(db, input)
  const smime = pgp.pgpPossible ? null : smimeFor(db, input.accountId, pgp.uniqueRecipients)
  if (smime) {
    return {
      possible: true,
      encrypt: pgp.wanted,
      recipients: pgp.uniqueRecipients.map((address) => ({
        address,
        state: 'key' as RecipientKeyState,
        keyChangedAt: null
      })),
      missingOwnKey: false,
      postQuantum: false,
      required: pgp.required,
      method: 'smime',
      pgp,
      smime
    }
  }
  const possible = pgp.pgpPossible
  const encrypt = possible && pgp.wanted
  return {
    possible,
    encrypt,
    recipients: pgp.recipients,
    missingOwnKey: !pgp.signingKey,
    postQuantum: pgp.postQuantum,
    required: pgp.required,
    method: possible ? 'pgp' : null,
    pgp,
    smime: null
  }
}

/** Composer view: who has a key, would this mail be encrypted. */
export async function planEncryption(
  db: Database.Database,
  input: PlanInput
): Promise<EncryptionPlan> {
  const { possible, encrypt, recipients, missingOwnKey, postQuantum, required, method } =
    await resolveSecurityPlan(db, input)
  return { possible, encrypt, recipients, missingOwnKey, postQuantum, required, method }
}

export interface OutgoingSecurity {
  /** Autocrypt header value (prepared), or null */
  autocrypt: string | null
  /** Set when the mail goes out encrypted via OpenPGP. */
  encryption: PgpEncryptionPayload | null
  /** Set when the mail goes out S/MIME encrypted (signed inside). */
  smime: { signer: SmimeSigner; certificates: Buffer[] } | null
  /** Set when unencrypted outgoing mail should be S/MIME signed. */
  smimeSigner: SmimeSigner | null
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
  const plan = await resolveSecurityPlan(db, {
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
    !smimeEncrypted && autocryptEnabled() && plan.pgp.signingKey
      ? autocryptHeader(fromAddress, plan.pgp.signingKey, plan.pgp.recipientsPostQuantum)
      : null
  const smime =
    plan.encrypt && plan.smime
      ? {
          signer: plan.smime.signer,
          // Own certificate too: the Sent copy stays readable
          certificates: [...plan.smime.certificates, plan.smime.signer.certificate]
        }
      : null
  const encryption =
    plan.encrypt && plan.method === 'pgp' && plan.pgp.signingKey
      ? {
          keys: [...plan.pgp.keys, plan.pgp.signingKey.toPublic()],
          signingKey: plan.pgp.signingKey,
          hideRecipients: bcc.length > 0
        }
      : null
  // S/MIME signing only where OpenPGP or S/MIME does not encrypt: an encrypted
  // message already carries its own signature inside.
  const smimeSigner =
    !encryption && !smime && smimeSignEnabled() ? signingCertFor(db, mail.accountId) : null

  return { autocrypt, smime, encryption, smimeSigner }
}

/** Builds a signed/encrypted raw RFC 5322 payload when outgoing security requires it, or null for plaintext. */
export async function buildOutgoingSecureMail(
  message: Mail.Options & { messageId: string; date: Date },
  security: OutgoingSecurity
): Promise<Buffer | null> {
  if (security.smime) {
    return buildSmimeEncryptedMail(
      message,
      security.smime.signer,
      security.smime.certificates,
      security.autocrypt
    )
  }
  if (security.smimeSigner) {
    return buildSmimeSignedMail(message, security.smimeSigner, security.autocrypt)
  }
  if (security.encryption) {
    return buildEncryptedMail(message, security.encryption, security.autocrypt)
  }
  return null
}
