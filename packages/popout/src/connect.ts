import type { LayoutEngine, SerializeOptions } from '@dockista/core'
import { createDomRenderer } from '@dockista/dom'
import type { DomRenderer, DomRendererOptions } from '@dockista/dom'
import { createPopoutManager } from './popout-manager'
import type { WindowTarget } from './channel'
import type { PopoutManagerOptions, PopoutWindow, SavedLayout } from './popout-manager'

/** The parent-window half of popout support: a renderer with the popout control wired
 * up, plus programmatic control over the child windows it opens. */
export interface Popout {
  /** A DOM renderer with the stack popout control enabled and bound to `open`. Mount
   * this instead of calling createDomRenderer yourself. */
  renderer: DomRenderer
  /** Move `nodeId` into its own browser window. Returns the child window, or null if
   * the browser blocked the popup. For a node that is popped out already, its window comes
   * to the front instead. */
  open(nodeId: string): Window | null
  /** Bring the content of the window that `nodeId` was popped out to back into this layout and
   * close that window. */
  close(nodeId: string): void
  /** The nodes that are in a window of their own right now, with its position. */
  list(): PopoutWindow[]
  /** The main window, with `nodeId: null`, and all others, as `move` takes them. */
  windows(): WindowTarget[]
  /** Moves a panel, wherever it is now, into the window of another node, or with null into this
   * layout. A window closes with its last panel. */
  move(panelId: string, target: string | null): void
  /** The layout to save. Like core's `serialize(engine.getState())`, but with everything that
   * is popped out at the place it will return to, and a list of it in `popouts`. */
  serialize(options?: SerializeOptions): SavedLayout
  /** Opens the windows again that a saved layout names, once the layout itself is loaded.
   * Returns the nodes whose window the browser blocked. Without a click of the user that is
   * usually all of them, so offer a button for those. */
  restore(saved: SavedLayout): string[]
  /** Send an app-defined event to every other window of this layout. This window does not get
   * it. `data` must be structured-cloneable. */
  broadcast(event: string, data?: unknown): void
  /** Receive events from other windows. Returns an unsubscribe. A throwing callback is
   * isolated so it can never break delivery to the others. */
  onBroadcast(cb: (event: string, data?: unknown) => void): () => void
  /** Dock everything back, close the windows and unmount the renderer. The engine keeps the
   * complete layout. */
  destroy(): void
}

export interface PopoutOptions extends Omit<PopoutManagerOptions, 'themeOf'> {
  /** The windows take over the theme of this layout, also when it changes. Default true. */
  syncTheme?: boolean
  /** Forwarded to the renderer this creates. `onPopout` is set internally — it is what
   * binds the stack control to `open` — so it is not accepted here. */
  renderer?: Omit<DomRendererOptions, 'onPopout'>
}

/**
 * Sets up popout support for `engine` in one call: creates the DOM renderer with the
 * stack popout control enabled, and wires that control to open a real child window.
 *
 * The child window loads the same page and calls initPopoutChild(); the two halves find
 * each other over a same-origin BroadcastChannel keyed to this engine.
 */
export function createPopout(engine: LayoutEngine, options: PopoutOptions = {}): Popout {
  const { renderer: rendererOptions, syncTheme = true, ...managerOptions } = options
  const manager = createPopoutManager(engine, { ...managerOptions, themeOf: () => (syncTheme ? renderer.getRootElement() : null) })
  const renderer: DomRenderer = createDomRenderer({
    ...rendererOptions,
    onPopout: (nodeId) => {
      manager.popout(nodeId)
    },
  })

  return {
    renderer,
    open: (nodeId) => manager.popout(nodeId),
    close: (nodeId) => manager.popin(nodeId),
    list: () => manager.list(),
    windows: () => manager.windows(),
    move: (panelId, target) => manager.move(panelId, target),
    serialize: (serializeOptions) => manager.serialize(serializeOptions),
    restore: (saved) => manager.restore(saved),
    broadcast: (event, data) => manager.emitUserBroadcast(event, data),
    onBroadcast: (cb) => manager.onUserBroadcast(cb),
    destroy: () => {
      manager.destroy()
      // Without the manager the pop-out buttons would do nothing. Panels that are still on
      // their way back go to the engine, not through the renderer.
      renderer.unmount()
    },
  }
}
