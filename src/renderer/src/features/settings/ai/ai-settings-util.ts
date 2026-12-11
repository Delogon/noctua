import type React from 'react'
import { cleanIpcError } from '@renderer/lib/ipc'
import type { InvokeOutput } from '@shared/ipc-contract'

export const BTN_PRIMARY: React.CSSProperties = {
  font: '500 var(--fs-xs) var(--mono)',
  color: 'var(--paper)',
  background: 'var(--ink)',
  padding: '6px 14px'
}

export const BTN_GHOST: React.CSSProperties = {
  font: '500 var(--fs-xs) var(--mono)',
  color: 'var(--ink)',
  border: '1px solid var(--hairline)',
  padding: '6px 14px'
}

export function errText(err: unknown): string {
  return cleanIpcError(err instanceof Error ? err.message : String(err))
}

/**
 * Model test result as the settings sheet needs it: the verdict, the verbatim
 * answer excerpt and what to do about it — a weak local model must be
 * debuggable here, not just "test failed".
 */
export type ModelTestView = Pick<
  InvokeOutput<'ai:testModel'>,
  'ok' | 'detail' | 'reason' | 'excerpt' | 'finishReason' | 'reasoningChars' | 'attempts' | 'hint'
>

export interface Draft {
  id: string | null
  name: string
  baseUrl: string
  apiStyle: 'chat' | 'responses'
  isLocal: boolean
  /** The user set the flag themselves — then the URL heuristic suggests nothing anymore */
  localTouched: boolean
  key: string
}

export const NEW_DRAFT: Draft = {
  id: null,
  name: '',
  baseUrl: 'http://localhost:11434/v1',
  apiStyle: 'chat',
  isLocal: true,
  localTouched: false,
  key: ''
}
