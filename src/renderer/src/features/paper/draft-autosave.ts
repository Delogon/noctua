import { invoke } from '@renderer/lib/ipc'
import { useComposer } from '@renderer/stores/composer'

/**
 * Persists the composer buffer as a draft per thread (M37).
 *
 * The composer (`comp` in `stores/composer.ts`) only ever holds ONE draft in
 * memory; every thread switch or resetComp() used to discard it. This
 * module listens centrally on the store: typing and dictation are written
 * debounced to the drafts table, and when switching away the latest state is
 * saved immediately — regardless of which code path triggers the reset.
 */

const DEBOUNCE_MS = 700

let timer: ReturnType<typeof setTimeout> | null = null
let pending: { threadKey: string; text: string; html: string } | null = null
let notifyChanged: (() => void) | null = null
let suppressedThreadKey: string | null = null

function clearPending(): void {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  pending = null
}

function flush(): void {
  const p = pending
  clearPending()
  if (!p) return
  void invoke('drafts:save', p).then(() => notifyChanged?.())
}

function schedule(threadKey: string, text: string, html: string): void {
  pending = { threadKey, text, html }
  if (timer) clearTimeout(timer)
  timer = setTimeout(flush, DEBOUNCE_MS)
}

/**
 * Removes a thread's saved draft and discards any still pending save so it
 * does not revive it (send, discard, delete from the owl rail).
 * Calling removeDraft before resetComp suppresses the synchronous save-on-reset.
 */
export function removeDraft(threadKey: string): void {
  if (pending?.threadKey === threadKey) clearPending()
  if (useComposer.getState().comp.threadKey === threadKey) suppressedThreadKey = threadKey
  void invoke('drafts:delete', { threadKey }).then(() => notifyChanged?.())
}

/**
 * Wire up at app start; onChanged invalidates the drafts query.
 * Returns the unsubscribe function (StrictMode runs effects twice).
 */
export function initDraftAutosave(onChanged: () => void): () => void {
  notifyChanged = onChanged
  const unsubscribe = useComposer.subscribe((state, prev) => {
    const c = state.comp
    const p = prev.comp
    if (c === p) return

    // Thread switch or reset: save the previous thread's latest state right
    // away — except when sending or explicitly discarding via removeDraft.
    if (p.threadKey && p.threadKey !== c.threadKey) {
      if (suppressedThreadKey === p.threadKey) {
        suppressedThreadKey = null
        if (pending?.threadKey === p.threadKey) clearPending()
      } else if (p.mode !== 'sending') {
        if (p.text.trim()) schedule(p.threadKey, p.text, p.html)
        flush()
      }
    }

    if (!c.threadKey || c.mode === 'sending') return
    if (c.threadKey === p.threadKey && c.text === p.text && c.html === p.html) return

    if (suppressedThreadKey === c.threadKey) suppressedThreadKey = null
    if (c.text.trim()) {
      schedule(c.threadKey, c.text, c.html)
    } else if (c.threadKey === p.threadKey && p.text.trim()) {
      // The text was deliberately cleared → remove the saved draft as well.
      removeDraft(c.threadKey)
    }
  })
  return () => {
    unsubscribe()
    clearPending()
    suppressedThreadKey = null
    notifyChanged = null
  }
}
