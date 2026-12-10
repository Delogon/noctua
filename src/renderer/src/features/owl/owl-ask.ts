import type { StringKey } from '@renderer/i18n/strings'
import type { InvokeOutput } from '@shared/ipc-contract'

type DraftBlock = InvokeOutput<'ai:usage'>['draftBlock']

/**
 * Does the owl's question row sleep, and what does its note say? Asking runs
 * on the drafting task's provider (OpenRouter, Ollama, any profile), so the
 * row sleeps only when that task is blocked — not merely because no
 * OpenRouter key is stored. Never asleep while the status is still loading.
 */
export function owlAskState(status: { ready: boolean; block: DraftBlock } | undefined): {
  asleep: boolean
  noteKey: StringKey
} {
  if (!status || status.ready) return { asleep: false, noteKey: 'owlAskNote' }
  if (status.block === 'no-key') return { asleep: true, noteKey: 'owlAskDisabled' }
  if (status.block === 'local-only') return { asleep: true, noteKey: 'owlAskLocalOnly' }
  return { asleep: true, noteKey: 'owlAskNoModel' }
}
