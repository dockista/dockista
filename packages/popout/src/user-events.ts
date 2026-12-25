import type { PopoutChannel } from './channel'

/** The app's own events between the windows. Used by both sides. */
export interface UserEvents {
  broadcast(event: string, data?: unknown): void
  /** Returns an unsubscribe. */
  onBroadcast(cb: (event: string, data?: unknown) => void): () => void
  /** Ends delivery in both directions; later calls do nothing. */
  stop(): void
}

export function createUserEvents(channel: PopoutChannel): UserEvents {
  const callbacks = new Set<(event: string, data?: unknown) => void>()
  let stopped = false
  const unsubscribe = channel.onMessage((msg) => {
    if (msg.type !== 'user') return
    for (const cb of callbacks) {
      // A throwing subscriber must not break delivery to the others.
      try {
        cb(msg.event, msg.data)
      } catch (err) {
        console.warn('[dockista] user broadcast callback threw', err)
      }
    }
  })
  return {
    broadcast(event, data) {
      if (!stopped) channel.send({ type: 'user', event, data })
    },
    onBroadcast(cb) {
      callbacks.add(cb)
      return () => { callbacks.delete(cb) }
    },
    stop() {
      stopped = true
      unsubscribe()
      callbacks.clear()
    },
  }
}
