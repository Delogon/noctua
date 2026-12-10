import type {
  InvokeChannel,
  InvokeInput,
  InvokeOutput,
  PushChannel,
  PushPayload
} from '@shared/ipc-contract'
import { recordInvoke } from './diagnostics'

/**
 * Electron wraps handler errors in "Error invoking remote method '…':
 * Error: <real message>" — strip the transport prefix at the IPC boundary
 * so every caller displays only the real message.
 */
export function cleanIpcError(message: string): string {
  return message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
}

/** Thin, typed access to the preload bridge. */
export function invoke<C extends InvokeChannel>(
  channel: C,
  input: InvokeInput<C>
): Promise<InvokeOutput<C>> {
  const start = performance.now()
  const done = (): void => recordInvoke(channel, performance.now() - start)
  return Promise.resolve(window.noctua.invoke(channel, input)).then(
    (value) => {
      done()
      return value
    },
    (error: unknown) => {
      done()
      if (error instanceof Error) {
        const cleaned = cleanIpcError(error.message)
        if (cleaned !== error.message) error.message = cleaned
      }
      throw error
    }
  )
}

type PushCallback = (payload: never) => void

/**
 * One bridge listener per push channel, fanned out to every subscriber.
 *
 * Components such as MailSecurityBanner and EventSuggestionCards subscribe per
 * rendered message, so a long thread used to stack one ipcRenderer listener per
 * message on the same channel and trip Node's MaxListenersExceededWarning (10).
 * Multiplexing here keeps exactly one preload listener per channel no matter
 * how many components listen, and drops it when the last one unsubscribes.
 */
const channels = new Map<PushChannel, { callbacks: Set<PushCallback>; off: () => void }>()

export function onPush<C extends PushChannel>(
  channel: C,
  callback: (payload: PushPayload<C>) => void
): () => void {
  let entry = channels.get(channel)
  if (!entry) {
    const callbacks = new Set<PushCallback>()
    const off = window.noctua.on(channel, (payload) => {
      // Snapshot: a callback may unsubscribe (or subscribe) while we dispatch
      for (const cb of [...callbacks]) {
        try {
          ;(cb as (payload: PushPayload<C>) => void)(payload)
        } catch (err) {
          console.error(`[ipc] ${channel} listener failed`, err)
        }
      }
    })
    entry = { callbacks, off }
    channels.set(channel, entry)
  }
  const cb = callback as PushCallback
  entry.callbacks.add(cb)
  const current = entry
  let active = true
  return () => {
    if (!active) return
    active = false
    current.callbacks.delete(cb)
    if (current.callbacks.size === 0 && channels.get(channel) === current) {
      channels.delete(channel)
      current.off()
    }
  }
}
