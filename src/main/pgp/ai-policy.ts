import type Database from 'better-sqlite3-multiple-ciphers'
import { getSetting } from '../db'
import { getProfile, getTaskProfileId } from '../ai/providers/registry'
import type { AiTask } from '../ai/providers/types'

/**
 * Who may read end-to-end encrypted mail? Decrypted text sits in the
 * encrypted local DB (search works), but sending it to an external AI
 * provider would undo the encryption. Setting `pgp.aiPolicy`:
 *   'local' (default) — only AI profiles flagged local (Apple, Ollama, …)
 *   'all'             — like any other mail
 *   'off'             — no AI at all for encrypted mail
 */

export const PGP_AI_POLICY_KEY = 'pgp.aiPolicy'
export type PgpAiPolicy = 'local' | 'all' | 'off'

export function pgpAiPolicy(): PgpAiPolicy {
  const value = getSetting(PGP_AI_POLICY_KEY)
  return value === 'all' || value === 'off' ? value : 'local'
}

/** Is the profile serving this task local? Apple's on-device model counts as local. */
function taskIsLocal(task: AiTask): boolean {
  const id = getTaskProfileId(task)
  if (id === 'apple') return true
  if (!id) return task === 'decision' // no decision model configured = nothing leaves
  return getProfile(id)?.isLocal === true
}

/** May encrypted mail go to the AI that serves these tasks? */
export function encryptedMailAiAllowed(tasks: AiTask[]): boolean {
  const policy = pgpAiPolicy()
  if (policy === 'all') return true
  if (policy === 'off') return false
  return tasks.every(taskIsLocal)
}

export function isEncryptedMessage(db: Database.Database, messageId: number): boolean {
  return (
    db
      .prepare('SELECT 1 FROM message_security WHERE message_id = ? AND encrypted = 1')
      .get(messageId) !== undefined
  )
}

export function threadHasEncryptedMessage(db: Database.Database, threadKey: string): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM messages m JOIN message_security s ON s.message_id = m.id
         WHERE m.thread_key = ? AND s.encrypted = 1 LIMIT 1`
      )
      .get(threadKey) !== undefined
  )
}

export const ENCRYPTED_AI_BLOCKED =
  'Diese Unterhaltung ist Ende-zu-Ende-verschlüsselt und geht nur an lokale KI (⌘, Einstellungen → Verschlüsselung)'

/** Placeholder the AI sees instead of an encrypted mail's text. */
export const ENCRYPTED_PLACEHOLDER =
  '[Ende-zu-Ende-verschlüsselte E-Mail – Inhalt nicht freigegeben]'
