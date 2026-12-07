import { create } from 'zustand'

/**
 * Which draft is currently waiting on a local model's reasoning
 * (`ai.localThinking`). A thinking model can take a minute before the first
 * token; without this the composer looks frozen. Set from the `thinking` flag of
 * `ai:draftChunk`, cleared by the first real chunk, an error or `done`.
 */
interface DraftThinkingState {
  draftId: string | null
  mark: (draftId: string) => void
  clear: (draftId: string) => void
}

export const useDraftThinking = create<DraftThinkingState>((set) => ({
  draftId: null,
  mark: (draftId) => set({ draftId }),
  clear: (draftId) => set((state) => (state.draftId === draftId ? { draftId: null } : state))
}))

/**
 * Composer activity while a draft is being generated. Only one composer streams
 * at a time and the push handlers ignore foreign draft IDs, so a set ID means
 * the model is thinking about the draft on screen.
 */
export function draftActivity(thinkingDraftId: string | null): 'thinking' | 'generating' {
  return thinkingDraftId !== null ? 'thinking' : 'generating'
}
