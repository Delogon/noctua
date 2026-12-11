import { beforeEach, describe, expect, it } from 'vitest'
import { usePaper } from '@renderer/stores/paper'
import { useComposer } from '@renderer/stores/composer'
import { mergeThreadInvalidations } from '@renderer/queries/threads'

// Regressions for the list-rendering work (see the mail-list render report in
// test/local/out): the mail list subscribes to narrow slices of the stores
// and both push sources share one invalidation flush. These tests pin the two
// properties the measurements depend on.

/** The exact derived values InboxList subscribes to (ListPane.tsx). */
function draftChipSignals(): { threadKey: string | null; hasText: boolean } {
  const s = useComposer.getState()
  return { threadKey: s.comp.threadKey, hasText: s.comp.text.trim().length > 0 }
}

describe('Mail list store slices', () => {
  beforeEach(() => {
    useComposer.getState().resetComp()
    usePaper.setState({ mbox: 'inbox', selThreadKey: null, inboxFilters: new Set() })
  })

  it('keeps the draft-chip slice stable while the composer text grows', () => {
    const setComp = useComposer.getState().setComp
    setComp({ threadKey: 'thread:a' })
    expect(draftChipSignals()).toEqual({ threadKey: 'thread:a', hasText: false })

    setComp({ text: 'H' })
    const afterFirstChar = draftChipSignals()
    expect(afterFirstChar).toEqual({ threadKey: 'thread:a', hasText: true })

    // Further keystrokes change comp.text but not the chip signal. A list that
    // re-renders here would render every visible row again per keystroke.
    for (const text of ['He', 'Hel', 'Hell', 'Hello']) {
      setComp({ text })
      expect(draftChipSignals()).toEqual(afterFirstChar)
    }

    setComp({ text: '   ' })
    expect(draftChipSignals()).toEqual({ threadKey: 'thread:a', hasText: false })
  })

  it('moves the draft-chip slice with the composer thread, not with unrelated state', () => {
    const before = draftChipSignals()
    usePaper.setState({ theme: 'dark', layout: 'classic' })
    usePaper.getState().toggleInboxFilter('needsYou')
    expect(draftChipSignals()).toEqual(before)

    useComposer.getState().setComp({ threadKey: 'thread:b', text: 'x' })
    expect(draftChipSignals()).toEqual({ threadKey: 'thread:b', hasText: true })
  })
})

describe('Thread invalidation batching', () => {
  it('folds a burst of change and annotation events into one flush', () => {
    const merged = mergeThreadInvalidations([
      { threadKeys: ['a', 'b'], annotated: false },
      { threadKeys: ['b', 'c'], annotated: false },
      { threadKeys: [], annotated: true },
      { threadKeys: ['c'], annotated: false }
    ])

    // Unique keys in first-seen order: each open thread is refetched once.
    expect(merged.threadKeys).toEqual(['a', 'b', 'c'])
    // One annotation anywhere in the burst refreshes the AI usage/decision views.
    expect(merged.annotated).toBe(true)
  })

  it('leaves annotation-driven views alone when no annotation arrived', () => {
    const merged = mergeThreadInvalidations([{ threadKeys: ['a'], annotated: false }])

    expect(merged).toEqual({ threadKeys: ['a'], annotated: false })
  })
})
