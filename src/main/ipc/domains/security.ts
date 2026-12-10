import { app, dialog } from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as openpgp from 'openpgp'
import type { IpcHandlers } from '@shared/ipc-contract'
import type { securityInvokeContract } from '@shared/ipc/security'
import { getMailSecurity, runThreatCheck } from '../../ai/threat-check'
import { appLock } from '../../app-lock'
import { getDb, getSetting } from '../../db'
import {
  addPostQuantumSubkey,
  deleteOwnKey,
  exportOwnKeyBackup,
  extendOwnKey,
  generateOwnKey,
  getOwnKey,
  hasPostQuantumSubkey,
  importOwnKey,
  importPeerKey,
  listOwnKeys,
  listPeerKeys,
  refreshOwnKeyExpiry,
  shareablePublicKey
} from '../../pgp/keystore'
import { planEncryption } from '../../pgp/outgoing'
import { deleteOwnCert, importP12, listOwnCerts } from '../../smime/certstore'

export type SecurityHandlers = Pick<IpcHandlers, keyof typeof securityInvokeContract>

export const securityHandlers: SecurityHandlers = {
  'security:get': ({ messageId }) => ({ security: getMailSecurity(getDb(), messageId) }),
  'security:check': async ({ messageId }) => {
    await runThreatCheck(getDb(), messageId)
    return { security: getMailSecurity(getDb(), messageId) }
  },

  'appLock:status': () => appLock.status(),
  'appLock:unlock': (input) =>
    appLock.unlock(
      // Shown by macOS in the Touch ID prompt: "Noctua is trying to …"
      getSetting('ui.language') === 'en' ? 'unlock your email' : 'deine E-Mails entsperren',
      input?.password
    ),
  'appLock:configure': (opts) => appLock.configure(opts),
  'appLock:lockNow': () => {
    appLock.lock()
    return { ok: true as const }
  },

  'pgp:keys': async () => {
    const db = getDb()
    await refreshOwnKeyExpiry(db)
    return {
      own: await Promise.all(
        listOwnKeys(db).map(async (key) => ({
          fingerprint: key.fingerprint,
          accountId: key.accountId,
          userIds: key.userIds,
          createdAt: key.createdAt,
          backedUpAt: key.backedUpAt,
          expiresAt: key.expiresAt,
          origin: key.origin,
          postQuantum: await hasPostQuantumSubkey(
            await openpgp.readKey({ armoredKey: key.armoredPublic })
          )
        }))
      ),
      peers: listPeerKeys(db)
    }
  },

  'pgp:recipients': ({ accountId, recipients, encrypt, lookup }) =>
    planEncryption(getDb(), { accountId, recipients, encrypt, lookup }),

  'pgp:generate': async ({ accountId }) => {
    const db = getDb()
    const account = db
      .prepare('SELECT email, display_name FROM accounts WHERE id = ?')
      .get(accountId) as { email: string; display_name: string | null } | undefined
    if (!account) throw new Error('Konto nicht gefunden')
    const info = await generateOwnKey(db, {
      accountId,
      name: account.display_name,
      email: account.email
    })
    return { fingerprint: info.fingerprint }
  },

  'pgp:importOwn': async ({ accountId, armored, passphrase }) => {
    const info = await importOwnKey(getDb(), { accountId, armored, passphrase })
    return { fingerprint: info.fingerprint, expiresAt: info.expiresAt }
  },

  'pgp:extend': async ({ fingerprint }) => {
    const info = await extendOwnKey(getDb(), fingerprint)
    return { fingerprint: info.fingerprint, expiresAt: info.expiresAt }
  },

  'pgp:addPostQuantum': async ({ fingerprint }) => ({
    fingerprint: (await addPostQuantumSubkey(getDb(), fingerprint)).fingerprint
  }),

  'pgp:importPeer': async ({ armored }) => ({
    addresses: await importPeerKey(getDb(), armored)
  }),

  'smime:certs': () => ({ certs: listOwnCerts(getDb()) }),
  'smime:importP12': async ({ data, password }) => {
    const info = await importP12(getDb(), { data: Buffer.from(data, 'base64'), password })
    return { fingerprint: info.fingerprint, addresses: info.addresses }
  },
  'smime:delete': ({ fingerprint }) => {
    deleteOwnCert(getDb(), fingerprint)
    return { ok: true as const }
  },

  'pgp:deleteOwn': ({ fingerprint }) => {
    deleteOwnKey(getDb(), fingerprint)
    return { ok: true as const }
  },

  'pgp:exportPublic': async ({ fingerprint }) => {
    const info = getOwnKey(getDb(), fingerprint)
    if (!info) throw new Error('Schlüssel nicht gefunden')
    const { canceled, filePath } = await dialog.showSaveDialog({
      defaultPath: join(app.getPath('downloads'), `${fingerprint.slice(-16)}.asc`)
    })
    if (canceled || !filePath) return { savedPath: null }
    // Classic part only: the file may well end up in GnuPG 2.4, which breaks
    // on the ML-KEM subkey. RFC 9980 contacts get it via Autocrypt.
    const key = await openpgp.readKey({ armoredKey: info.armoredPublic })
    await writeFile(filePath, shareablePublicKey(key, false).armor())
    return { savedPath: filePath }
  },

  'pgp:exportBackup': async ({ fingerprint }) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      defaultPath: join(app.getPath('documents'), `noctua-schluessel-${fingerprint.slice(-8)}.asc`)
    })
    if (canceled || !filePath) return { savedPath: null, recoveryCode: null }
    const { armored, recoveryCode } = await exportOwnKeyBackup(getDb(), fingerprint)
    await writeFile(filePath, armored, { mode: 0o600 })
    return { savedPath: filePath, recoveryCode }
  }
}
