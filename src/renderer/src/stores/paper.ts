import { create } from 'zustand'
import type { InboxFilterId } from '@renderer/features/paper/inbox-filters'
import { PANE_LIMITS, clampPaneWidth, type PaneId } from '@renderer/features/paper/pane-layout'
import { foregroundPerf } from '@renderer/lib/foreground-perf'
import { invoke } from '@renderer/lib/ipc'
import { toast } from './toast'
import type { ComposerAttachment } from '@renderer/lib/outgoing-attachments'

// Central UI state of the Letterpress frame (M19). The composer state machine
// lives here so the Owl rail and list chips ("DRAFT READY") can see it.

export type PaperView = 'inbox' | 'waiting' | 'tasks' | 'calendar' | 'settings' | 'chat' | 'compose'
const PAPER_VIEWS: readonly PaperView[] = [
  'inbox',
  'waiting',
  'tasks',
  'calendar',
  'settings',
  'chat',
  'compose'
]

/** Views where the owl rail starts open: reading and writing mail keep the owl at hand. */
const RAIL_OPEN_BY_DEFAULT: ReadonlySet<PaperView> = new Set(['inbox', 'compose'])

/**
 * Whether the owl rail is open in the current view: the inbox keeps the
 * remembered ui.showRail; new email starts open too; settings, tasks, waiting,
 * calendar and search start closed. Each view remembers its own choice (audit B3).
 */
export function railOpen(s: {
  view: PaperView
  showRail: boolean
  railByView: Partial<Record<PaperView, boolean>>
}): boolean {
  return s.view === 'inbox'
    ? s.showRail
    : (s.railByView[s.view] ?? RAIL_OPEN_BY_DEFAULT.has(s.view))
}
export type SettingsSection =
  | 'accounts'
  | 'calendars'
  | 'privacy'
  | 'encryption'
  | 'appearance'
  | 'style'
  | 'sig'
  | 'intel'
  | 'tech'
/** Order of the settings pages in the list and for j/k. */
export const SETTINGS_ORDER: readonly SettingsSection[] = [
  'accounts',
  'calendars',
  'privacy',
  'encryption',
  'appearance',
  'style',
  'sig',
  'intel',
  'tech'
]
/** Layout (setting ui.layout): Letterpress original or Outlook-like Classic. */
export type PaperLayout = 'letterpress' | 'classic'
export type Mbox = 'inbox' | 'sent' | 'spam'
export type PaperTheme = 'light' | 'dark'
export type TextSize = 'default' | 'large' | 'larger'
export const TEXT_SIZES: readonly TextSize[] = ['default', 'large', 'larger']
/** Multiplier for the type tokens (--fs-scale); the layout itself does not scale. */
export const TEXT_SCALE: Record<TextSize, number> = { default: 1, large: 1.12, larger: 1.25 }
export type CompMode = 'idle' | 'listening' | 'transcribing' | 'drafting' | 'ready' | 'sending'

export type CompResultKind = 'transcribed' | 'generated'
export type CompErrorKind = 'transcription' | 'generation' | 'send' | 'attachment'

/** Pre-filled new message (forward, audit A1): the compose view picks it up once. */
export interface ComposeSeed {
  accountId: number
  subject: string
  body: string
  attachments: ComposerAttachment[]
  /** The original was encrypted: the quote must not leave in plain text. */
  encrypt?: boolean
}

export interface CompState {
  mode: CompMode
  threadKey: string | null
  transcript: string
  secs: number
  processingSeconds: number
  text: string
  html: string
  originalText: string
  originalHtml: string
  resultKind: CompResultKind | null
  error: string | null
  errorKind: CompErrorKind | null
  generationStarted: boolean
  editing: boolean
  usedAlt: boolean
  manual: boolean
  elaborated: boolean
  draftId: string | null
  /** Reply all (M80): CC to the other original recipients. */
  replyAll: boolean
  /** Compatibility field for older reply drafts. */
  reviseBase: string | null
  /** Edited reply subject (audit A3); null = the default "Re: …". */
  subject: string | null
}

const COMP_IDLE: CompState = {
  mode: 'idle',
  threadKey: null,
  transcript: '',
  secs: 0,
  processingSeconds: 0,
  text: '',
  html: '',
  originalText: '',
  originalHtml: '',
  resultKind: null,
  error: null,
  errorKind: null,
  generationStarted: false,
  editing: false,
  reviseBase: null,
  usedAlt: false,
  manual: false,
  elaborated: false,
  draftId: null,
  replyAll: false,
  subject: null
}

interface PaperState {
  view: PaperView
  setView: (view: PaperView) => void
  // Selection per list
  selThreadKey: string | null
  setSelThreadKey: (key: string | null) => void
  selWaitingId: number | null
  setSelWaitingId: (id: number | null) => void
  selTaskId: number | null
  setSelTaskId: (id: number | null) => void
  showCompletedTasks: boolean
  setShowCompletedTasks: (show: boolean) => void
  showOpenTasks: boolean
  setShowOpenTasks: (show: boolean) => void
  setSel: SettingsSection
  setSetSel: (s: SettingsSection) => void
  // Folder (EINGANG/GESENDET/SPAM)
  mbox: Mbox
  setMbox: (m: Mbox) => void
  // Account filter (1/2/3, chips)
  filter: number | null
  setFilter: (accountId: number | null) => void
  /** Folder view: selected single folder (null = unified view across mbox). */
  folderId: number | null
  /** Pick a folder: account + view in one step; folderId only for own folders/archive. */
  openFolder: (target: { accountId: number | null; mbox: Mbox; folderId: number | null }) => void
  // Layout (persisted in settings ui.layout / mail.showFolders)
  layout: PaperLayout
  setLayout: (layout: PaperLayout) => void
  showFolders: boolean
  setShowFolders: (show: boolean) => void
  theme: PaperTheme
  setTheme: (theme: PaperTheme) => void
  textSize: TextSize
  setTextSize: (size: TextSize) => void
  /** ⌘+ / ⌘− step through TEXT_SIZES; ⌘0 resets. */
  stepTextSize: (delta: 1 | -1 | 0) => void
  // Columns: width (dragged) and folder bar on/off (Classic)
  paneWidths: Record<PaneId, number>
  /** persist=false while dragging, true on release (settings ui.paneWidths). */
  setPaneWidth: (id: PaneId, width: number, persist?: boolean) => void
  showFolderPane: boolean
  toggleFolderPane: () => void
  /** Columns that should stay open despite lack of space (session, not persisted). */
  pinnedPanes: ReadonlySet<PaneId>
  /** Click on a bar: expand it, or pin it when space is short. */
  expandPane: (id: PaneId, autoCollapsed: boolean) => void
  collapsePane: (id: PaneId) => void
  // List filters (Design Turn 7): session state, not persisted
  inboxFilters: Set<InboxFilterId>
  toggleInboxFilter: (id: InboxFilterId) => void
  clearInboxFilters: () => void
  /** Forward: seed for the next compose view (consumed on mount). */
  composeSeed: ComposeSeed | null
  setComposeSeed: (seed: ComposeSeed | null) => void
  // Composer state machine
  comp: CompState
  setComp: (patch: Partial<CompState>) => void
  resetComp: () => void
  // Sidebars (persisted in settings ui.showList/ui.showRail/ui.railByView)
  showList: boolean
  /** Owl rail in the inbox (ui.showRail). Other views: railByView, closed by default. */
  showRail: boolean
  /** Owl rail per view outside the inbox (ui.railByView); missing = the view's default. */
  railByView: Partial<Record<PaperView, boolean>>
  toggleList: () => void
  /** Toggles the owl rail of the current view. */
  toggleRail: () => void
  // Overlays
  paletteOpen: boolean
  setPaletteOpen: (v: boolean) => void
  helpOpen: boolean
  setHelpOpen: (v: boolean) => void
  /**
   * Single-key shortcuts (r, a, e, j/k, ? …) on/off — setting keyboard.singleKeys
   * (WCAG 2.1.4). Off leaves only shortcuts with ⌘ plus Esc, Enter and arrows.
   */
  singleKeys: boolean
  setSingleKeys: (on: boolean) => void
  onboarding: boolean
  setOnboarding: (v: boolean) => void
  /** Shim onto the central toast queue (Design 1c) — call sites unchanged. */
  toastNow: (msg: string, durationMs?: number) => void
  // Filing with undo window (z)
  hiddenThreads: Set<string>
  /** Hide now, run the action after the undo window (archive or delete). */
  stageArchive: (threadKey: string, messageIds: number[], action?: StagedAction) => void
  undoArchive: () => boolean
  /** Hide/show a thread without a timer (undo window when sending). */
  setThreadHidden: (threadKey: string, hidden: boolean) => void
  /** Cross-view command queued for EmailSheet/useThreadActions when switching to inbox. */
  pendingMailAction: string | null
  queueMailAction: (action: string) => void
  consumeMailAction: () => string | null
}

/** Undo window for filing — one source for stageArchive AND the action toast. */
export const ARCHIVE_UNDO_WINDOW_MS = 5000

export type StagedAction = 'archive' | 'delete'

let pendingArchive: {
  threadKey: string
  messageIds: number[]
  action: StagedAction
  timer: ReturnType<typeof setTimeout>
} | null = null

let afterArchiveCommit: (() => Promise<unknown>) | null = null

/** Registers the query-refetch hook run before unhiding a committed archive/delete. */
export function setAfterArchiveCommit(fn: (() => Promise<unknown>) | null): void {
  afterArchiveCommit = fn
}

function commitArchive(): void {
  if (!pendingArchive) return
  const { threadKey, messageIds, action } = pendingArchive
  clearTimeout(pendingArchive.timer)
  pendingArchive = null
  void invoke('messages:action', { messageIds, action })
    .then(() => afterArchiveCommit?.())
    .catch(() => undefined)
    .finally(() => {
      if (pendingArchive?.threadKey !== threadKey) {
        usePaper.getState().setThreadHidden(threadKey, false)
      }
    })
}

export const usePaper = create<PaperState>((set, get) => ({
  view: 'inbox',
  setView: (view) =>
    set((s) => {
      if (s.view !== view) {
        if (view !== 'inbox') foregroundPerf.cancelThreadOpen()
        if (view !== 'inbox' && view !== 'compose') {
          foregroundPerf.cancelFolderNav()
          foregroundPerf.abortStartupInbox('cancelled')
        }
      }
      return { view }
    }),
  selThreadKey: null,
  setSelThreadKey: (selThreadKey) =>
    set((s) => {
      if (selThreadKey === null) {
        foregroundPerf.cancelThreadOpen()
      } else if (!s.onboarding && !(s.selThreadKey === selThreadKey && s.view === 'inbox')) {
        foregroundPerf.beginThreadOpen(selThreadKey)
      }
      return { selThreadKey }
    }),
  selWaitingId: null,
  setSelWaitingId: (selWaitingId) => set({ selWaitingId }),
  selTaskId: null,
  setSelTaskId: (selTaskId) => set({ selTaskId }),
  showCompletedTasks: false,
  setShowCompletedTasks: (showCompletedTasks) => set({ showCompletedTasks }),
  showOpenTasks: true,
  setShowOpenTasks: (showOpenTasks) => set({ showOpenTasks }),
  setSel: 'accounts',
  setSetSel: (setSel) => set({ setSel }),
  mbox: 'inbox',
  setMbox: (mbox) =>
    set((s) => {
      const changed = s.mbox !== mbox || s.folderId !== null
      if (changed && !s.onboarding && s.showList && (s.view === 'inbox' || s.view === 'compose')) {
        foregroundPerf.beginFolderNav({ accountId: s.filter, mbox, folderId: null })
      } else if (changed) {
        foregroundPerf.cancelThreadOpen()
        foregroundPerf.abortStartupInbox('cancelled')
      }
      return { mbox, folderId: null, selThreadKey: null }
    }),
  filter: null,
  setFilter: (filter) =>
    set((s) => {
      const changed = s.filter !== filter || s.folderId !== null
      if (changed && !s.onboarding && s.showList && (s.view === 'inbox' || s.view === 'compose')) {
        foregroundPerf.beginFolderNav({ accountId: filter, mbox: s.mbox, folderId: null })
      } else if (changed) {
        foregroundPerf.cancelThreadOpen()
        foregroundPerf.abortStartupInbox('cancelled')
      }
      return { filter, folderId: null, selThreadKey: null }
    }),
  folderId: null,
  openFolder: ({ accountId, mbox, folderId }) =>
    set((s) => {
      const listWasVisible = s.view === 'inbox' || s.view === 'compose'
      const sameTarget = s.filter === accountId && s.mbox === mbox && s.folderId === folderId
      if (!s.onboarding && s.showList && (!sameTarget || !listWasVisible)) {
        foregroundPerf.beginFolderNav({ accountId, mbox, folderId })
      } else if (!sameTarget) {
        foregroundPerf.cancelThreadOpen()
        foregroundPerf.abortStartupInbox('cancelled')
      }
      return { filter: accountId, mbox, folderId, selThreadKey: null, view: 'inbox' }
    }),
  layout: 'letterpress',
  setLayout: (layout) => {
    void invoke('settings:set', { key: 'ui.layout', value: layout })
    set({ layout })
  },
  singleKeys: true,
  setSingleKeys: (singleKeys) => {
    void invoke('settings:set', { key: 'keyboard.singleKeys', value: singleKeys ? '1' : '0' })
    set({ singleKeys })
  },
  theme: 'light',
  setTheme: (theme) => {
    void invoke('settings:set', { key: 'ui.theme', value: theme })
    set({ theme })
  },
  textSize: 'default',
  setTextSize: (textSize) => {
    void invoke('settings:set', { key: 'ui.textSize', value: textSize })
    set({ textSize })
  },
  stepTextSize: (delta) => {
    const current = TEXT_SIZES.indexOf(get().textSize)
    const next = delta === 0 ? 0 : Math.min(TEXT_SIZES.length - 1, Math.max(0, current + delta))
    if (TEXT_SIZES[next] !== get().textSize) get().setTextSize(TEXT_SIZES[next])
  },
  paneWidths: {
    folders: PANE_LIMITS.folders.default,
    list: PANE_LIMITS.list.default,
    rail: PANE_LIMITS.rail.default
  },
  setPaneWidth: (id, width, persist = false) =>
    set((s) => {
      const paneWidths = { ...s.paneWidths, [id]: clampPaneWidth(id, width) }
      if (persist) {
        void invoke('settings:set', { key: 'ui.paneWidths', value: JSON.stringify(paneWidths) })
      }
      return { paneWidths }
    }),
  showFolderPane: true,
  toggleFolderPane: () =>
    set((s) => {
      const next = !s.showFolderPane
      void invoke('settings:set', { key: 'ui.showFolderPane', value: next ? '1' : '0' })
      return { showFolderPane: next }
    }),
  pinnedPanes: new Set<PaneId>(),
  expandPane: (id, autoCollapsed) => {
    const s = usePaper.getState()
    if (autoCollapsed) {
      set({ pinnedPanes: new Set([...s.pinnedPanes, id]) })
      return
    }
    if (id === 'folders' && !s.showFolderPane) s.toggleFolderPane()
    if (id === 'list' && !s.showList) s.toggleList()
    if (id === 'rail' && !railOpen(s)) s.toggleRail()
  },
  collapsePane: (id) => {
    const s = usePaper.getState()
    const pinned = new Set(s.pinnedPanes)
    pinned.delete(id)
    set({ pinnedPanes: pinned })
    if (id === 'folders' && s.showFolderPane) s.toggleFolderPane()
    if (id === 'list' && s.showList) s.toggleList()
    if (id === 'rail' && railOpen(s)) s.toggleRail()
  },
  showFolders: false,
  setShowFolders: (showFolders) => {
    // Main reads mail.showFolders when listing folders; the refresh fetches the folders immediately
    void invoke('settings:set', { key: 'mail.showFolders', value: showFolders ? '1' : '0' }).then(
      () => invoke('sync:trigger', undefined).catch(() => {})
    )
    set((s) => {
      const leavingCustomFolder = !showFolders && s.folderId !== null
      if (leavingCustomFolder) {
        if (!s.onboarding && s.showList && (s.view === 'inbox' || s.view === 'compose')) {
          foregroundPerf.beginFolderNav({ accountId: s.filter, mbox: s.mbox, folderId: null })
        } else {
          foregroundPerf.cancelThreadOpen()
          foregroundPerf.abortStartupInbox('cancelled')
        }
      }
      return {
        showFolders,
        ...(leavingCustomFolder ? { folderId: null, selThreadKey: null } : {})
      }
    })
  },
  inboxFilters: new Set<InboxFilterId>(),
  toggleInboxFilter: (id) =>
    set((s) => {
      const next = new Set(s.inboxFilters)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return { inboxFilters: next }
    }),
  clearInboxFilters: () =>
    set((s) => (s.inboxFilters.size === 0 ? {} : { inboxFilters: new Set() })),
  comp: COMP_IDLE,
  setComp: (patch) => set((s) => ({ comp: { ...s.comp, ...patch } })),
  resetComp: () => set({ comp: COMP_IDLE }),
  showList: true,
  showRail: true,
  railByView: {},
  toggleList: () =>
    set((s) => {
      const next = !s.showList
      if (!next) {
        foregroundPerf.cancelFolderNav()
        foregroundPerf.abortStartupInbox('cancelled')
      }
      void invoke('settings:set', { key: 'ui.showList', value: next ? '1' : '0' })
      return { showList: next }
    }),
  toggleRail: () =>
    set((s) => {
      if (s.view === 'inbox') {
        const next = !s.showRail
        void invoke('settings:set', { key: 'ui.showRail', value: next ? '1' : '0' })
        return { showRail: next }
      }
      const railByView = { ...s.railByView, [s.view]: !railOpen(s) }
      void invoke('settings:set', { key: 'ui.railByView', value: JSON.stringify(railByView) })
      return { railByView }
    }),
  paletteOpen: false,
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  helpOpen: false,
  setHelpOpen: (helpOpen) => set({ helpOpen }),
  onboarding: false,
  setOnboarding: (onboarding) =>
    set(() => {
      if (onboarding) {
        foregroundPerf.abortStartupInbox('onboarding')
        foregroundPerf.cancelFolderNav()
        foregroundPerf.cancelThreadOpen()
      }
      return { onboarding }
    }),
  toastNow: (msg, durationMs) => {
    toast.info(msg, durationMs !== undefined ? { durationMs } : {})
  },
  composeSeed: null,
  setComposeSeed: (composeSeed) => set({ composeSeed }),
  hiddenThreads: new Set<string>(),
  stageArchive: (threadKey, messageIds, action = 'archive') => {
    // Only one undo level: file the previous candidate for good
    commitArchive()
    const timer = setTimeout(() => {
      commitArchive()
    }, ARCHIVE_UNDO_WINDOW_MS)
    pendingArchive = { threadKey, messageIds, action, timer }
    set((s) => ({ hiddenThreads: new Set([...s.hiddenThreads, threadKey]) }))
  },
  undoArchive: () => {
    if (!pendingArchive) return false
    clearTimeout(pendingArchive.timer)
    const key = pendingArchive.threadKey
    pendingArchive = null
    set((s) => {
      const next = new Set(s.hiddenThreads)
      next.delete(key)
      return { hiddenThreads: next, selThreadKey: key }
    })
    return true
  },
  setThreadHidden: (threadKey, hidden) =>
    set((s) => {
      if (s.hiddenThreads.has(threadKey) === hidden) return {}
      const next = new Set(s.hiddenThreads)
      if (hidden) next.add(threadKey)
      else next.delete(threadKey)
      return { hiddenThreads: next }
    }),
  pendingMailAction: null,
  queueMailAction: (pendingMailAction) => set({ pendingMailAction }),
  consumeMailAction: () => {
    const action = get().pendingMailAction
    if (action !== null) set({ pendingMailAction: null })
    return action
  }
}))

/**
 * Setting keys the startup frame needs before the first paint. Read in ONE IPC
 * (`settings:getMany`, same allowlist per key) instead of seven separate
 * `settings:get` round trips that each re-render the frame on their own.
 */
export const STARTUP_FRAME_SETTING_KEYS = [
  'ui.showList',
  'ui.showRail',
  'ui.railByView',
  'ui.layout',
  'mail.showFolders',
  'ui.theme',
  'ui.textSize',
  'ui.showFolderPane',
  'ui.paneWidths',
  'ui.language',
  'keyboard.singleKeys'
] as const

export type StartupFrameSettings = Partial<Record<string, string | null>>

/**
 * Applies the remembered frame preferences from one batch read in a single
 * Zustand update (one render). Defaults stay untouched for missing values, so
 * layout/locale/pane defaults are identical to the previous per-key reads.
 */
export function applyStartupFrameSettings(values: StartupFrameSettings): void {
  const patch: Record<string, unknown> = {}
  if (values['ui.showList'] === '0') {
    foregroundPerf.cancelFolderNav()
    foregroundPerf.abortStartupInbox('cancelled')
    patch.showList = false
  }
  if (values['ui.showRail'] === '0') patch.showRail = false
  const rawRail = values['ui.railByView']
  if (rawRail) {
    try {
      const saved = JSON.parse(rawRail) as Record<string, unknown>
      const railByView: Partial<Record<PaperView, boolean>> = {}
      for (const v of PAPER_VIEWS) if (typeof saved[v] === 'boolean') railByView[v] = saved[v]
      patch.railByView = railByView
    } catch {
      // broken value: rail closed outside the inbox
    }
  }
  if (values['ui.layout'] === 'classic') patch.layout = 'classic'
  if (values['mail.showFolders'] === '1') patch.showFolders = true
  if (values['ui.theme'] === 'dark') patch.theme = 'dark'
  const textSize = values['ui.textSize']
  if (textSize === 'large' || textSize === 'larger') patch.textSize = textSize
  if (values['ui.showFolderPane'] === '0') patch.showFolderPane = false
  if (values['keyboard.singleKeys'] === '0') patch.singleKeys = false
  const rawWidths = values['ui.paneWidths']
  if (rawWidths) {
    try {
      const saved = JSON.parse(rawWidths) as Partial<Record<PaneId, unknown>>
      const widths = { ...usePaper.getState().paneWidths }
      for (const id of ['folders', 'list', 'rail'] as const) {
        if (typeof saved[id] === 'number') widths[id] = clampPaneWidth(id, saved[id])
      }
      patch.paneWidths = widths
    } catch {
      // broken value: keep default widths
    }
  }
  if (Object.keys(patch).length > 0) usePaper.setState(patch)
}

/**
 * Reads the startup frame settings in one IPC and applies them atomically.
 * Used by the app bootstrap (which batches its own additional keys in the same
 * call) and by tests.
 */
export async function loadStartupFrameSettings(
  extraKeys: readonly string[] = []
): Promise<StartupFrameSettings> {
  try {
    const { values } = await invoke('settings:getMany', {
      keys: [...STARTUP_FRAME_SETTING_KEYS, ...extraKeys]
    })
    applyStartupFrameSettings(values)
    return values
  } catch (error) {
    console.warn('[startup] frame settings could not be read:', error)
    return {}
  }
}
