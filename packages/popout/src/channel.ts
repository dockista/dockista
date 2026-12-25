import { generateId } from '@dockista/core/internal'

/** Position on the screen and size of the content area, in the units `window.open` takes. */
export interface WindowBounds {
  left: number
  top: number
  width: number
  height: number
}

/** A window that takes panels. */
export interface WindowTarget {
  /** The node the window was opened for, null for the main window. */
  nodeId: string | null
  /** The titles of its open tabs. Empty for the main window. */
  title: string
}

export interface PopoutTheme {
  classes: string[]
  /** Custom properties with their values. */
  variables: (readonly [name: string, value: string])[]
}

// `instanceId` names the pop-out. `from` and `to` name one load of its page: after a reload, or
// when the user duplicates the window, a second page with the same `instanceId` turns up.
export type PopoutMessage =
  // --- popped-out window -> main window ---
  /** Loaded, waiting for the content. Repeated until it arrives. */
  | { type: 'ready'; instanceId: string; from?: string }
  /** Still here. With the content if that may be news to the main window. */
  | { type: 'state'; instanceId: string; from?: string; config?: unknown; bounds?: WindowBounds }
  /** Closing or reloading, with the final content. */
  | { type: 'popin'; instanceId: string; from?: string; config: unknown; bounds?: WindowBounds }
  /** Gives a panel away, to the window `target` or null for the main one. `rest` is what this
   * window still has, null if nothing. */
  | { type: 'move'; instanceId: string; from?: string; target: string | null; config: unknown; rest: unknown }
  // --- main window -> popped-out window ---
  /** The content to show. */
  | { type: 'popout'; instanceId: string; to?: string; config: unknown }
  /** Are you still there? Answered with 'state'. */
  | { type: 'ping'; instanceId: string }
  /** The main window is unloading. If it is only a reload, the new page answers with 'joined'. */
  | { type: 'leaving'; instanceId: string }
  /** What the layout looks like in the main window. */
  | { type: 'theme'; instanceId: string; theme: PopoutTheme }
  | { type: 'joined'; instanceId: string }
  /** Another panel for this window. Answered with 'state'. */
  | { type: 'insert'; instanceId: string; to?: string; config: unknown }
  /** Asks for a 'move' of this panel. */
  | { type: 'take'; instanceId: string; to?: string; nodeId: string; target: string | null }
  /** Where a panel of this window can go. */
  | { type: 'windows'; instanceId: string; windows: WindowTarget[] }
  /** Close, and send the content back as usual. */
  | { type: 'close'; instanceId: string }
  /** Close without sending anything back: the content now lives somewhere else. */
  | { type: 'release'; instanceId: string; to?: string }
  // --- any window -> all others ---
  /** An event of the app. */
  | { type: 'user'; event: string; data?: unknown; id?: string }

const TYPES: ReadonlySet<unknown> = new Set<PopoutMessage['type']>([
  'ready', 'state', 'popin', 'popout', 'ping', 'leaving', 'theme', 'joined', 'insert', 'take', 'move', 'windows', 'close', 'release', 'user',
])

export interface PopoutChannel {
  /** Sends to the window `to`, or without one to every window on the channel. */
  send(message: PopoutMessage, to?: Window | null): void
  /** `source` is the sending window if it is known. It can be passed to `send`. */
  onMessage(handler: (message: PopoutMessage, source?: Window | null) => void): () => void
  close(): void
}

const MAX_SEEN = 500

/**
 * BroadcastChannel reaches every window, but not across the border of an iframe on another
 * site: browsers give that a storage partition of its own. postMessage does, but needs a
 * window object, which a Cross-Origin-Opener-Policy header takes away. So both are used.
 */
export function createPopoutChannel(instanceId: string): PopoutChannel {
  const name = `dk-popout-${instanceId}`
  const bc = new BroadcastChannel(name)
  const handlers = new Set<(message: PopoutMessage, source?: Window | null) => void>()
  // Windows that have written to this one directly.
  const peers = new Set<Window>()
  // Ids of 'user' messages. They are sent both ways and must arrive once.
  const seen = new Set<string>()

  function receive(message: unknown, source: Window | null): void {
    // Any script of the same origin can write to the channel.
    if (typeof message !== 'object' || message === null || !TYPES.has((message as PopoutMessage).type)) return
    const known = message as PopoutMessage
    if (known.type === 'user' && known.id) {
      if (seen.has(known.id)) return
      seen.add(known.id)
      if (seen.size > MAX_SEEN) seen.delete(seen.values().next().value!)
    }
    for (const handler of handlers) handler(known, source)
  }

  const onWindowMessage = (event: MessageEvent): void => {
    if (event.origin !== window.origin || event.data?.channel !== name) return
    const source = event.source as Window
    peers.add(source)
    receive(event.data.message, source)
  }

  bc.onmessage = (event: MessageEvent) => receive(event.data, null)
  window.addEventListener('message', onWindowMessage)

  function post(message: PopoutMessage, to: Window): void {
    to.postMessage({ channel: name, message }, window.origin)
  }

  return {
    send(message, to) {
      // A page without a real origin (file:, sandboxed iframe) cannot name it as the target.
      if (to && window.origin !== 'null') {
        // Known from now on, so that events of the app reach it as well.
        peers.add(to)
        post(message, to)
        return
      }
      const outgoing = message.type === 'user' ? { ...message, id: generateId() } : message
      bc.postMessage(outgoing)
      if (outgoing.type !== 'user') return
      for (const peer of peers) {
        if (peer.closed) peers.delete(peer)
        else post(outgoing, peer)
      }
    },
    onMessage(handler) {
      handlers.add(handler)
      return () => { handlers.delete(handler) }
    },
    close() {
      window.removeEventListener('message', onWindowMessage)
      handlers.clear()
      peers.clear()
      bc.close()
    },
  }
}
