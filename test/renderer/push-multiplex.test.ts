import { beforeEach, describe, expect, it, vi } from 'vitest'

const bridge = vi.hoisted(() => ({
  listeners: new Map<string, Set<(payload: unknown) => void>>()
}))

vi.mock('@renderer/lib/diagnostics', () => ({ recordInvoke: () => {} }))

import { invoke, onPush } from '@renderer/lib/ipc'

function bridgeCount(channel: string): number {
  return bridge.listeners.get(channel)?.size ?? 0
}

function emit(channel: string, payload: unknown): void {
  for (const l of bridge.listeners.get(channel) ?? []) l(payload)
}

describe('onPush multiplexing', () => {
  beforeEach(() => {
    bridge.listeners.clear()
    ;(globalThis as unknown as { window: unknown }).window = {
      noctua: {
        invoke: vi.fn(),
        on: (channel: string, cb: (payload: unknown) => void) => {
          const set = bridge.listeners.get(channel) ?? new Set()
          set.add(cb)
          bridge.listeners.set(channel, set)
          return () => set.delete(cb)
        }
      }
    }
  })

  it('keeps one bridge listener per channel however many components subscribe', () => {
    const seen: number[][] = []
    const offs = Array.from({ length: 25 }, () =>
      onPush('ai:annotated', ({ messageIds }) => seen.push(messageIds))
    )
    expect(bridgeCount('ai:annotated')).toBe(1)

    emit('ai:annotated', { messageIds: [7] })
    expect(seen).toHaveLength(25)

    offs.slice(0, 24).forEach((off) => off())
    expect(bridgeCount('ai:annotated')).toBe(1)
    offs[24]()
    expect(bridgeCount('ai:annotated')).toBe(0)
  })

  it('ignores a repeated unsubscribe and survives a throwing listener', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const good = vi.fn()
    const offBad = onPush('ai:annotated', () => {
      throw new Error('boom')
    })
    const offGood = onPush('ai:annotated', good)
    emit('ai:annotated', { messageIds: [1] })
    expect(good).toHaveBeenCalledTimes(1)

    offBad()
    offBad()
    expect(bridgeCount('ai:annotated')).toBe(1)
    offGood()
    expect(bridgeCount('ai:annotated')).toBe(0)
    error.mockRestore()
  })

  it('strips Electron IPC wrapper from rejected invoke errors', async () => {
    const invokeMock = vi
      .fn()
      .mockRejectedValueOnce(
        new Error("Error invoking remote method 'ai:refreshStyle': Error: KI-Budget aufgebraucht")
      )
    ;(
      globalThis as unknown as { window: { noctua: { invoke: typeof invokeMock } } }
    ).window.noctua.invoke = invokeMock

    await expect(invoke('ai:refreshStyle', undefined)).rejects.toThrow('KI-Budget aufgebraucht')
  })
})
