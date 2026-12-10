import type { ImapFlow } from 'imapflow'
import type Database from 'better-sqlite3-multiple-ciphers'
import type { AccountRow } from '../auth/providers'
import { OpDeadError } from './op-queue'

export interface QueuedOp {
  id: number
  kind: 'setFlags' | 'move' | 'delete' | 'append'
  payload: {
    folderId?: number
    uids?: number[]
    add?: string[]
    remove?: string[]
    targetSpecialUse?: string
    /** The folder's UIDVALIDITY at enqueue — if it differs, the UIDs are invalid. */
    uidValidity?: number
  }
}

function resolveSpecialUse(
  db: Database.Database,
  accountId: number,
  specialUse: string | undefined
): string | null {
  if (!specialUse) return null
  const row = db
    .prepare('SELECT path FROM folders WHERE account_id = ? AND special_use = ?')
    .get(accountId, specialUse) as { path: string } | undefined
  return row?.path ?? null
}

/** Runs a queue operation on the active command connection. */
export async function executeQueuedOp(
  db: Database.Database,
  account: AccountRow,
  cmd: ImapFlow | null,
  op: QueuedOp
): Promise<void> {
  const { payload } = op
  if (!payload.folderId || !payload.uids?.length) return
  const folder = db.prepare('SELECT id, path FROM folders WHERE id = ?').get(payload.folderId) as
    { id: number; path: string } | undefined
  if (!folder) throw new OpDeadError('folder-gone', 'Ordner existiert nicht mehr')
  const range = payload.uids.join(',')

  // Resolve the target folder BEFORE the lock: if it's missing, the op is permanently
  // unexecutable — never count it as silent success (mail gone locally, not on server).
  let moveTarget: string | null = null
  if (op.kind === 'move') {
    moveTarget = resolveSpecialUse(db, account.id, payload.targetSpecialUse)
    if (!moveTarget) {
      throw new OpDeadError(
        payload.targetSpecialUse === '\\Trash' ? 'no-trash' : 'no-target-folder',
        `Zielordner ${payload.targetSpecialUse ?? '?'} nicht gefunden`
      )
    }
  }
  let deleteTrash: string | null = null
  if (op.kind === 'delete' && account.provider !== 'gmail') {
    // Without a trash folder do NOT hard-delete — data loss would be irreversible
    deleteTrash = resolveSpecialUse(db, account.id, '\\Trash')
    if (!deleteTrash) throw new OpDeadError('no-trash', 'Kein Papierkorb-Ordner vorhanden')
  }

  if (!cmd) throw new Error('IMAP connection not available')

  const lock = await cmd.getMailboxLock(folder.path)
  try {
    if (payload.uidValidity !== undefined) {
      const mailbox = cmd.mailbox
      const live = mailbox && typeof mailbox !== 'boolean' ? Number(mailbox.uidValidity) : null
      if (live !== null && live !== payload.uidValidity) {
        throw new OpDeadError('uidvalidity', `UIDVALIDITY ${payload.uidValidity} → ${live}`)
      }
    }
    if (op.kind === 'setFlags') {
      if (payload.add?.length) await cmd.messageFlagsAdd(range, payload.add, { uid: true })
      if (payload.remove?.length) await cmd.messageFlagsRemove(range, payload.remove, { uid: true })
    } else if (op.kind === 'move') {
      await cmd.messageMove(range, moveTarget!, { uid: true })
    } else if (op.kind === 'delete') {
      if (account.provider === 'gmail') {
        // Gmail: \Deleted + expunge in INBOX = archive (label removed);
        // real deletion runs as a move to \Trash.
        await cmd.messageDelete(range, { uid: true })
      } else {
        await cmd.messageMove(range, deleteTrash!, { uid: true })
      }
    }
  } finally {
    lock.release()
  }
}
