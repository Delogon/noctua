import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Delete (audit A4) shares archive's undo window: hide now, act after 5 s.

describe('stageArchive with delete', () => {
  const invoke = vi.fn().mockResolvedValue({ ok: true })

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { noctua: { invoke, on: vi.fn() } })
    invoke.mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('deletes after the undo window', async () => {
    const { usePaper, ARCHIVE_UNDO_WINDOW_MS } = await import('@renderer/stores/paper')
    usePaper.getState().stageArchive('t1', [1, 2], 'delete')
    expect(usePaper.getState().hiddenThreads.has('t1')).toBe(true)
    expect(invoke).not.toHaveBeenCalled()
    vi.advanceTimersByTime(ARCHIVE_UNDO_WINDOW_MS)
    expect(invoke).toHaveBeenCalledWith('messages:action', { messageIds: [1, 2], action: 'delete' })
  })

  it('undo brings the thread back and never deletes', async () => {
    const { usePaper, ARCHIVE_UNDO_WINDOW_MS } = await import('@renderer/stores/paper')
    usePaper.getState().stageArchive('t2', [3], 'delete')
    expect(usePaper.getState().undoArchive()).toBe(true)
    expect(usePaper.getState().hiddenThreads.has('t2')).toBe(false)
    expect(usePaper.getState().selThreadKey).toBe('t2')
    vi.advanceTimersByTime(ARCHIVE_UNDO_WINDOW_MS)
    expect(invoke).not.toHaveBeenCalled()
  })

  it('archive stays the default', async () => {
    const { usePaper, ARCHIVE_UNDO_WINDOW_MS } = await import('@renderer/stores/paper')
    usePaper.getState().stageArchive('t3', [4])
    vi.advanceTimersByTime(ARCHIVE_UNDO_WINDOW_MS)
    expect(invoke).toHaveBeenCalledWith('messages:action', { messageIds: [4], action: 'archive' })
  })
})
