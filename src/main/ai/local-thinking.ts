import { getSetting } from '../db'
import type { AiProfile } from './providers/types'

/**
 * Optional thinking for reply drafts (settings: `ai.localThinking`, default off).
 *
 * Why it is off by default: measured with a 9B local thinking model, the same
 * draft costs 14 tokens/0.3 s with thinking off and 3,800–6,500 tokens/50–90 s
 * with it on — the answer is better ("Ich schicke das Angebot bis Freitag"
 * instead of a vague or invented sentence), but nobody wants a minute per draft
 * by accident. `reasoning_effort: low/medium/high` does not help: on that model
 * all three levels behave like "on" (see docs/DIAGNOSTICS.md).
 *
 * Only local providers: cloud providers bill the reasoning tokens and have
 * models where the default is fine.
 */

/** Room for the reasoning plus the answer (measured 3,800–6,500 for a draft). */
export const THINKING_DRAFT_MAX_TOKENS = 8000

/** Is thinking allowed for drafts of this profile? */
export function localThinkingForDrafts(profile: Pick<AiProfile, 'isLocal' | 'preset'>): boolean {
  if (!profile.isLocal || profile.preset === 'openrouter') return false
  return getSetting('ai.localThinking') === 'writing'
}

/**
 * Request fields for a writing call: with thinking allowed, the budget has to
 * cover the reasoning too, otherwise the answer arrives empty — the adapter's
 * retry (chat-completions.ts) would then repeat the whole request without
 * thinking, which defeats the purpose.
 */
export function writingRequestOptions(
  profile: Pick<AiProfile, 'isLocal' | 'preset'>,
  baseMaxTokens: number
): { reasoningEffort?: null; maxTokens: number } {
  return localThinkingForDrafts(profile)
    ? { reasoningEffort: null, maxTokens: THINKING_DRAFT_MAX_TOKENS }
    : { maxTokens: baseMaxTokens }
}
