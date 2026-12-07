import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const harness = vi.hoisted(() => ({
  listeners: new Map<string, () => void>(),
  invalidate: vi.fn(),
  cleanup: undefined as (() => void) | undefined
}))

vi.mock('react', () => ({
  useEffect: (effect: () => () => void) => {
    harness.cleanup = effect()
  }
}))
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: harness.invalidate })
}))
vi.mock('@renderer/lib/ipc', () => ({
  onPush: (name: string, callback: () => void) => {
    harness.listeners.set(name, callback)
    return () => {
      harness.listeners.delete(name)
    }
  }
}))

import { useTaskInvalidation } from '@renderer/queries/tasks'

describe('task invalidation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    harness.invalidate.mockReset()
    harness.listeners.clear()
    useTaskInvalidation()
  })
  afterEach(() => {
    harness.cleanup?.()
    vi.useRealTimers()
  })

  it('coalesces annotations while keeping task changes immediate', () => {
    for (let i = 0; i < 20; i++) harness.listeners.get('ai:annotated')?.()
    expect(harness.invalidate).not.toHaveBeenCalled()
    harness.listeners.get('tasks:changed')?.()
    expect(harness.invalidate).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(250)
    expect(harness.invalidate).toHaveBeenCalledTimes(2)
    expect(harness.invalidate).toHaveBeenLastCalledWith({ queryKey: ['tasks'] })
  })

  it('flushes continuous annotations within a second and cancels on cleanup', () => {
    for (let i = 0; i < 11; i++) {
      harness.listeners.get('ai:annotated')?.()
      vi.advanceTimersByTime(100)
    }
    expect(harness.invalidate).toHaveBeenCalledTimes(1)
    harness.cleanup?.()
    vi.advanceTimersByTime(1000)
    expect(harness.invalidate).toHaveBeenCalledTimes(1)
    expect(harness.listeners.size).toBe(0)
  })
})
