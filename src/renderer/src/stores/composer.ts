import { create } from 'zustand'

// State machines for the inline reply composer (`useComposer`) and the Waiting-view
// nudge composer (`useNudge`). Kept outside `stores/paper.ts` so typing/dictation
// state does not pollute shell UI state, while remaining readable by OwlRail and InboxList.

export type CompMode = 'idle' | 'listening' | 'transcribing' | 'drafting' | 'ready' | 'sending'
export type CompResultKind = 'transcribed' | 'generated'
export type CompErrorKind = 'transcription' | 'generation' | 'send' | 'attachment'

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

interface ComposerStore {
  comp: CompState
  setComp: (patch: Partial<CompState>) => void
  resetComp: () => void
}

export const useComposer = create<ComposerStore>((set) => ({
  comp: COMP_IDLE,
  setComp: (patch) => set((s) => ({ comp: { ...s.comp, ...patch } })),
  resetComp: () => set({ comp: COMP_IDLE })
}))

export type NudgeMode = 'idle' | 'listening' | 'transcribing' | 'drafting' | 'ready' | 'sending'
export type NudgeResultKind = 'transcribed' | 'generated'
export type NudgeErrorKind = 'transcription' | 'generation' | 'send'

export interface NudgeCompState {
  /** Followup (messages.id of the own sent mail) the buffer belongs to. */
  messageId: number | null
  mode: NudgeMode
  secs: number
  processingSeconds: number
  text: string
  html: string
  originalText: string
  originalHtml: string
  resultKind: NudgeResultKind | null
  error: string | null
  errorKind: NudgeErrorKind | null
  draftId: string | null
  generationStarted: boolean
}

const NUDGE_IDLE: NudgeCompState = {
  messageId: null,
  mode: 'idle',
  secs: 0,
  processingSeconds: 0,
  text: '',
  html: '',
  originalText: '',
  originalHtml: '',
  resultKind: null,
  error: null,
  errorKind: null,
  draftId: null,
  generationStarted: false
}

interface NudgeStore extends NudgeCompState {
  setNudge: (patch: Partial<NudgeCompState>) => void
  resetNudge: (messageId?: number | null) => void
}

export const useNudge = create<NudgeStore>((set) => ({
  ...NUDGE_IDLE,
  setNudge: (patch) => set(patch),
  resetNudge: (messageId = null) => set({ ...NUDGE_IDLE, messageId })
}))
