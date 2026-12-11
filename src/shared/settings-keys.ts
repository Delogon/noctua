import { UserError } from './errors'

/**
 * Allowlist of setting and secret keys the renderer may reach via
 * settings:get/settings:set/secrets:*. Everything else is strictly
 * main-process internal (e.g. OAuth client config `google.clientId`,
 * `google.clientSecret`, `ms.clientId` — a compromised renderer could
 * otherwise redirect them to a foreign client; also budgets,
 * notification thresholds and `images.allow.*`, which go through their own
 * channels).
 *
 * Dynamic families (per account) follow strict regexes; the account ID is
 * always a positive integer without a leading zero.
 */

const ID = '[1-9][0-9]{0,9}'

/** Keys the renderer may read AND write. */
const WRITABLE_EXACT = new Set([
  'ui.showList',
  'ui.showRail',
  'ui.language',
  // Single-key shortcuts (r, a, e, j/k …); '0' = off, only ⌘ shortcuts stay (WCAG 2.1.4)
  'keyboard.singleKeys',
  // Appearance: 'letterpress' (default) | 'classic' (Outlook-like)
  'ui.layout',
  // 'light' | 'dark'
  'ui.theme',
  // Text size: 'default' | 'large' | 'larger' (scales the type tokens, not the layout)
  'ui.textSize',
  // Column widths as JSON {folders,list,rail}; folder pane on/off
  'ui.paneWidths',
  // Owl rail per view outside the inbox, JSON {view: boolean}
  'ui.railByView',
  'ui.showFolderPane',
  // Folder view + sync of custom folders; '1' = on
  'mail.showFolders',
  'noctua.onboarded',
  'noctua.onboardingStarted',
  'mail.remoteImagesDefault',
  // Sender approval for remote images only with a DMARC/DKIM-verified From domain; '0' = off
  'mail.remoteImagesVerifiedOnly',
  // Strip tracking parameters (utm_*, fbclid, …) from links before opening; '0' = off
  'privacy.stripLinkTracking',
  // Encrypted mail and AI: 'local' (default) | 'all' | 'off'
  'pgp.aiPolicy',
  // Own key per account + Autocrypt header on outgoing mail; '0' = off
  'pgp.autocrypt',
  // Encrypt automatically when every recipient has a key; '0' = only on request
  'pgp.encryptDefault',
  // Recipient key lookup: 'wkd+keyserver' (default) | 'wkd' | 'off' (Local only = off)
  'pgp.keyLookup',
  // Post-quantum (RFC 9980) ML-KEM subkey on keys Noctua creates; '0' = classic only
  'pgp.postQuantum',
  // S/MIME: sign outgoing mail when the account has a certificate; '0' = off
  'smime.sign',
  'ai.zdrOnly',
  'ai.triageModel',
  'ai.draftModel',
  'ai.sttModel',
  'ai.triageProvider',
  'followup.waitDays',
  'tasks.autoCreate',
  // Drafts may use free time slots (without event details); '0' = off
  'ai.draftUseCalendar',
  // Local models may think while drafting replies: 'off' (default) | 'writing'
  'ai.localThinking',
  'compose.draft',
  // Notifications without sender/subject/summary; thresholds stay internal
  'notifications.hideContent',
  // Spam/phishing confirmed by the model goes to the junk folder automatically; '1' = on
  'security.autoJunk',
  // Automatic update checks (and background download); '0' = off, manual checks stay
  'updates.autoCheck'
])

const WRITABLE_PATTERNS = [
  new RegExp(`^sig\\.${ID}$`),
  new RegExp(`^ai\\.styleInstructions\\.${ID}$`),
  new RegExp(`^ai\\.style\\.learn\\.${ID}$`)
]

/**
 * Enum-shaped settings: the value is checked too, not only the key. These land
 * verbatim in the diagnostics export (PERF_SETTINGS) and in main-side branches.
 */
const BOOL = ['0', '1']
const ALLOWED_VALUES: Record<string, string[]> = {
  'ui.showList': BOOL,
  'ui.showRail': BOOL,
  'ui.showFolderPane': BOOL,
  'ui.language': ['de', 'en'],
  'ui.theme': ['light', 'dark'],
  'ui.layout': ['letterpress', 'classic'],
  'ui.textSize': ['default', 'large', 'larger'],
  'noctua.onboarded': BOOL,
  'noctua.onboardingStarted': BOOL,
  'mail.showFolders': BOOL,
  'mail.remoteImagesDefault': BOOL,
  'mail.remoteImagesVerifiedOnly': BOOL,
  'keyboard.singleKeys': BOOL,
  'privacy.stripLinkTracking': BOOL,
  'pgp.aiPolicy': ['local', 'all', 'off'],
  'pgp.autocrypt': BOOL,
  'pgp.encryptDefault': BOOL,
  'pgp.keyLookup': ['wkd+keyserver', 'wkd', 'off'],
  'pgp.postQuantum': BOOL,
  'smime.sign': BOOL,
  'updates.autoCheck': BOOL,
  'ai.zdrOnly': BOOL,
  'ai.triageProvider': ['apple', 'openrouter'],
  'ai.draftUseCalendar': BOOL,
  'ai.localThinking': ['off', 'writing'],
  'tasks.autoCreate': BOOL,
  'notifications.hideContent': BOOL,
  'security.autoJunk': BOOL
}

function isPlainJsonObject(value: string, maxBytes: number): boolean {
  if (value.length > maxBytes) return false
  try {
    const parsed: unknown = JSON.parse(value)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
  } catch {
    return false
  }
}

const VALUE_VALIDATORS: Record<string, (value: string) => boolean> = {
  'followup.waitDays': (v) => /^[1-9][0-9]?$/.test(v) && Number(v) >= 1 && Number(v) <= 90,
  'ui.paneWidths': (v) => isPlainJsonObject(v, 512),
  'ui.railByView': (v) => isPlainJsonObject(v, 512)
}

const BOOL_PATTERN = new RegExp(`^ai\\.style\\.learn\\.${ID}$`)

/** Additionally read-only: style profiles computed by main, profile assignment, Local only. */
const READONLY_EXACT = new Set([
  'ai.styleProfile',
  'ai.styleMeta',
  // Profile assignment and Local only are written only by main via own channels
  // (ai:tasks:set, privacy:setLocalOnly) — the renderer may read them.
  'ai.triageProfile',
  'ai.draftProfile',
  'ai.sttProfile',
  'ai.decisionProfile',
  'privacy.localOnly',
  // App lock: written only via appLock:configure (needs Touch ID to switch on)
  'security.appLock',
  'security.appLockMinutes'
])
const READONLY_PATTERNS = [
  new RegExp(`^ai\\.styleProfile\\.${ID}$`),
  new RegExp(`^ai\\.styleMeta\\.${ID}$`)
]

/** Secrets the renderer may set/check (never read). Account passwords go through accounts:add. */
const SECRET_EXACT = new Set(['openrouter.apiKey'])

export function isRendererSettingWritable(key: string): boolean {
  return WRITABLE_EXACT.has(key) || WRITABLE_PATTERNS.some((re) => re.test(key))
}

export function isRendererSettingReadable(key: string): boolean {
  return (
    isRendererSettingWritable(key) ||
    READONLY_EXACT.has(key) ||
    READONLY_PATTERNS.some((re) => re.test(key))
  )
}

import { UserError } from './errors'

export function isRendererSecretKey(key: string): boolean {
  return SECRET_EXACT.has(key)
}

/** Rejected key — the IPC layer returns only this short message. */
export class ForbiddenKeyError extends UserError {
  constructor(kind: 'setting' | 'secret') {
    super(
      `Zugriff auf diesen ${kind === 'setting' ? 'Einstellungs' : 'Secret'}-Schlüssel ist nicht erlaubt`
    )
    this.name = 'ForbiddenKeyError'
  }
}

export function assertSettingReadable(key: string): void {
  if (!isRendererSettingReadable(key)) throw new ForbiddenKeyError('setting')
}

export function assertSettingWritable(key: string): void {
  if (!isRendererSettingWritable(key)) throw new ForbiddenKeyError('setting')
}

/** Value outside a setting's allowed set — same short message as a forbidden key. */
export function assertSettingValue(key: string, value: string): void {
  const allowed = ALLOWED_VALUES[key]
  if (allowed && !allowed.includes(value)) throw new ForbiddenKeyError('setting')
  const validate = VALUE_VALIDATORS[key]
  if (validate && !validate(value)) throw new ForbiddenKeyError('setting')
  if (BOOL_PATTERN.test(key) && !BOOL.includes(value)) throw new ForbiddenKeyError('setting')
}

export function assertSecretKey(key: string): void {
  if (!isRendererSecretKey(key)) throw new ForbiddenKeyError('secret')
}
