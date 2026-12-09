import type { StringKey } from '@renderer/i18n/strings'

// One table for the keyboard: keymap.ts dispatches the single-key mail actions
// from MAIL_KEYS, and the ? help (HelpOverlay) is generated from SHORTCUTS, so
// a key that works is a key that is listed (UX audit E2). Add a new shortcut
// here first; keymap.test.ts checks that both sides agree.

/** Actions keymap.ts sends to the reading pane as `paper:mail`. */
export type MailKeyAction =
  | 'file'
  | 'reply'
  | 'replyAll'
  | 'redraft'
  | 'summarize'
  | 'taskAccept'
  | 'taskDismiss'
  | 'override'
  | 'dictate'
  | 'undo'
  | 'forward'
  | 'delete'
  | 'toggleRead'
  | 'toggleFlag'

export interface MailKeyBinding {
  action: MailKeyAction
  /** Only in the inbox mailbox (not Sent/Junk), where a reply composer exists. */
  inboxOnly: boolean
  /** Only while the inbox view is shown. `undo` works from every view. */
  inboxView: boolean
  /** Destructive: fires once per press, never on key repeat. */
  once?: true
}

/** Single-key mail shortcuts in the inbox. Keys are `KeyboardEvent.key` values. */
export const MAIL_KEYS: Readonly<Record<string, MailKeyBinding>> = {
  e: { action: 'file', inboxOnly: true, inboxView: true },
  r: { action: 'reply', inboxOnly: true, inboxView: true },
  a: { action: 'replyAll', inboxOnly: true, inboxView: true },
  R: { action: 'redraft', inboxOnly: true, inboxView: true },
  S: { action: 'summarize', inboxOnly: false, inboxView: true },
  t: { action: 'taskAccept', inboxOnly: true, inboxView: true },
  x: { action: 'taskDismiss', inboxOnly: true, inboxView: true },
  l: { action: 'override', inboxOnly: true, inboxView: true },
  v: { action: 'dictate', inboxOnly: true, inboxView: true },
  z: { action: 'undo', inboxOnly: false, inboxView: false },
  // Mail basics (audit A1/A4/A5): in every mailbox of the mail view
  f: { action: 'forward', inboxOnly: false, inboxView: true },
  Backspace: { action: 'delete', inboxOnly: false, inboxView: true, once: true },
  Delete: { action: 'delete', inboxOnly: false, inboxView: true, once: true },
  '#': { action: 'delete', inboxOnly: false, inboxView: true, once: true },
  u: { action: 'toggleRead', inboxOnly: false, inboxView: true },
  s: { action: 'toggleFlag', inboxOnly: false, inboxView: true }
}

/** The key(s) bound to a mail action, in table order. */
export function mailKeysFor(action: MailKeyAction): string[] {
  return Object.entries(MAIL_KEYS)
    .filter(([, binding]) => binding.action === action)
    .map(([key]) => key)
}

/**
 * Keys without a modifier that the keymap treats as shortcuts. WCAG 2.1.4 only
 * covers character keys, so Esc, Enter and the arrow keys keep working when
 * single-key shortcuts are turned off.
 */
export function isCharacterKey(key: string): boolean {
  return key.length === 1
}

export type ShortcutGroup = 'read' | 'write' | 'organize' | 'navigate' | 'calendar'

export const SHORTCUT_GROUPS: ReadonlyArray<{ id: ShortcutGroup; label: StringKey }> = [
  { id: 'read', label: 'helpGroupRead' },
  { id: 'write', label: 'helpGroupWrite' },
  { id: 'organize', label: 'helpGroupOrganize' },
  { id: 'navigate', label: 'helpGroupNavigate' },
  { id: 'calendar', label: 'helpGroupCalendar' }
]

export interface ShortcutHelp {
  group: ShortcutGroup
  /**
   * Alternative key chords, each as `mod+shift+x` (mod = ⌘) or a bare key.
   * Shown joined with " / ".
   */
  keys: string[]
  label: StringKey
}

const mail = (action: MailKeyAction): string[] => mailKeysFor(action)

/** Everything the ? help lists, grouped by task. */
export const SHORTCUTS: readonly ShortcutHelp[] = [
  // Read
  { group: 'read', keys: ['j', 'k'], label: 'helpMove' },
  { group: 'read', keys: mail('summarize'), label: 'helpSummarize' },
  { group: 'read', keys: ['i'], label: 'helpNeedsYou' },
  { group: 'read', keys: ['0', '1…9'], label: 'helpFilter' },
  // Write
  { group: 'write', keys: ['mod+n'], label: 'helpNewMail' },
  { group: 'write', keys: mail('reply'), label: 'helpReply' },
  { group: 'write', keys: mail('replyAll'), label: 'helpReplyAll' },
  { group: 'write', keys: ['mod+shift+a'], label: 'helpReplyScopeToggle' },
  { group: 'write', keys: ['mod+shift+c', 'mod+shift+b'], label: 'helpRevealCcBcc' },
  { group: 'write', keys: ['mod+d', ...mail('dictate')], label: 'helpDictate' },
  { group: 'write', keys: ['mod+j'], label: 'helpIdeaToMail' },
  { group: 'write', keys: mail('redraft'), label: 'helpRedraft' },
  { group: 'write', keys: mail('forward'), label: 'helpForward' },
  { group: 'write', keys: ['mod+enter'], label: 'helpSend' },
  { group: 'write', keys: ['enter'], label: 'helpEnter' },
  { group: 'write', keys: ['escape'], label: 'helpLeaveEditor' },
  // Organize
  { group: 'organize', keys: mail('file'), label: 'helpFile' },
  { group: 'organize', keys: mail('delete'), label: 'helpDelete' },
  { group: 'organize', keys: mail('toggleRead'), label: 'helpToggleRead' },
  { group: 'organize', keys: mail('toggleFlag'), label: 'helpFlag' },
  { group: 'organize', keys: mail('undo'), label: 'helpUndo' },
  { group: 'organize', keys: ['mod+z'], label: 'helpUndoSend' },
  { group: 'organize', keys: [...mail('taskAccept'), ...mail('taskDismiss')], label: 'helpTask' },
  { group: 'organize', keys: mail('override'), label: 'helpOverride' },
  { group: 'organize', keys: ['d'], label: 'helpWaitingDrop' },
  { group: 'organize', keys: ['space'], label: 'helpTaskToggle' },
  { group: 'organize', keys: ['o'], label: 'helpTaskOpenSource' },
  // Navigate
  { group: 'navigate', keys: ['/', 'mod+f'], label: 'helpSearch' },
  { group: 'navigate', keys: ['mod+k'], label: 'helpPalette' },
  { group: 'navigate', keys: ['mod+1…4'], label: 'helpViews' },
  { group: 'navigate', keys: ['mod+,'], label: 'helpSettings' },
  { group: 'navigate', keys: ['n'], label: 'helpOwlNew' },
  { group: 'navigate', keys: ['?', 'mod+/'], label: 'helpShowHelp' },
  // Calendar
  { group: 'calendar', keys: ['d', 'w', 'm', 't'], label: 'helpCalView' },
  { group: 'calendar', keys: ['j', 'k', 'arrowleft', 'arrowright'], label: 'helpCalMove' },
  { group: 'calendar', keys: ['n', 'enter', 'backspace'], label: 'helpCalEvent' }
]

const KEY_GLYPHS: Record<string, string> = {
  mod: '⌘',
  shift: '⇧',
  alt: '⌥',
  enter: '↵',
  space: 'Space',
  escape: 'Esc',
  backspace: '⌫',
  delete: '⌦',
  arrowleft: '←',
  arrowright: '→',
  arrowup: '↑',
  arrowdown: '↓'
}

/**
 * Display form of one chord: `mod+shift+a` → `⌘⇧A`, `R` → `⇧R`, `j` → `j`.
 * Upper-case single keys are typed with Shift, so they show the Shift glyph.
 */
export function formatChord(chord: string): string {
  const parts = chord.split('+')
  const key = parts.pop() ?? ''
  const mods = parts.map((m) => KEY_GLYPHS[m] ?? m).join('')
  const glyph = KEY_GLYPHS[key.toLowerCase()]
  if (glyph) return mods + glyph
  if (key.length === 1 && key !== key.toLowerCase()) return `${mods}⇧${key}`
  return mods ? mods + key.toUpperCase() : key
}

/** A chord without modifier that types a character (j, ?, 1…9), not Esc or ↵. */
export function isCharacterChord(chord: string): boolean {
  if (chord === 'space') return true
  return !chord.includes('+') && !KEY_GLYPHS[chord.toLowerCase()]
}

/**
 * The chords of an entry the help should show. With single-key shortcuts
 * turned off only ⌘ chords and Esc/↵/arrows remain; an entry left without any
 * chord is hidden.
 */
export function visibleChords(entry: ShortcutHelp, singleKeys: boolean): string[] {
  return singleKeys ? entry.keys : entry.keys.filter((chord) => !isCharacterChord(chord))
}
