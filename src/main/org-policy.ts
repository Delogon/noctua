import type { OrgConfig } from '@shared/org-config'
import { getOrgConfig } from './org-config'

/**
 * Encryption policy from the org config (`encryption`, docs/ORG-CONFIG.md).
 * Without an org config nothing here changes upstream behaviour.
 */

export const DEFAULT_KEYSERVER = 'keys.openpgp.org'

/** Setting key → value the organization presets. */
export function orgEncryptionSettings(
  config: OrgConfig | null = getOrgConfig()
): Record<string, string> {
  const e = config?.encryption
  if (!e) return {}
  const out: Record<string, string> = {}
  const bool = (v: boolean): string => (v ? '1' : '0')
  if (e.encryptByDefault !== undefined) out['pgp.encryptDefault'] = bool(e.encryptByDefault)
  if (e.autocrypt !== undefined) out['pgp.autocrypt'] = bool(e.autocrypt)
  if (e.keyLookup !== undefined) out['pgp.keyLookup'] = e.keyLookup
  if (e.postQuantum !== undefined) out['pgp.postQuantum'] = bool(e.postQuantum)
  if (e.aiPolicy !== undefined) out['pgp.aiPolicy'] = e.aiPolicy
  // Must-encrypt implies encrypting automatically
  if (e.requireEncryption) out['pgp.encryptDefault'] = '1'
  return out
}

/** Settings the organization fixed: the user sees them but cannot change them. */
export function managedSettingKeys(config: OrgConfig | null = getOrgConfig()): string[] {
  return config?.encryption?.enforce ? Object.keys(orgEncryptionSettings(config)) : []
}

/** Encrypt or don't send at all (calendar replies excepted, see sender). */
export function encryptionRequired(config: OrgConfig | null = getOrgConfig()): boolean {
  return config?.encryption?.requireEncryption === true
}

/** Keyserver for recipient key lookup (VKS API). */
export function keyserverHost(config: OrgConfig | null = getOrgConfig()): string {
  return config?.encryption?.keyserver ?? DEFAULT_KEYSERVER
}
