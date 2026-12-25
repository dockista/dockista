import type { LayoutEngine, PanelNode, PanelPatch } from '@dockista/core'

export type PanelLocation = 'main' | 'floating' | 'edge'

/** What a panel can hear about itself. Each one is called once at the start, and then with
 * every change. */
export interface PanelEvents {
  onVisible?(visible: boolean): void
  /** In px, while the panel is visible. */
  onResize?(width: number, height: number): void
  /** Whether it is the focused panel. */
  onActive?(active: boolean): void
  /** The part of the layout the panel is in. */
  onLocation?(location: PanelLocation): void
  /** The panelState to keep. Asked before the panel closes, so that undo brings it back, and by
   * `renderer.collectState()`. For state that would be too much to report with every change. */
  getState?(): unknown
}

/** What a panel, its tab or a part of a header can do with the panel. Stays valid while the
 * panel moves, and does nothing once it is closed. */
export interface PanelApi {
  readonly id: string
  /** The panel as it is now, undefined once it is closed. */
  readonly node: PanelNode | undefined
  setTitle(title: string): void
  setState(state: unknown): void
  /** Icon, pinned, closable and so on. Setting one to undefined removes it. */
  update(patch: PanelPatch): void
  /** Opens its tab and makes it the focused panel. */
  activate(): void
  /** Asks `canClose` first. */
  close(): void
  /** Returns a function that ends it. Ends by itself when the panel closes. */
  observe(events: PanelEvents): () => void
}

export function createPanelApi(
  engine: LayoutEngine, id: string,
  requestClose: (ids: readonly string[]) => void, observe: (id: string, events: PanelEvents) => () => void,
): PanelApi {
  return {
    id,
    get node() {
      const node = engine.findNode(id)
      return node?.type === 'panel' ? node : undefined
    },
    setTitle: (title) => engine.dispatch({ type: 'setPanelTitle', nodeId: id, title }),
    setState: (state) => engine.dispatch({ type: 'setPanelState', nodeId: id, state }),
    update: (patch) => engine.dispatch({ type: 'updatePanel', nodeId: id, patch }),
    activate() {
      const stack = engine.getParent(id)
      if (stack) engine.dispatch({ type: 'setActivePanel', stackId: stack.id, panelId: id })
      engine.dispatch({ type: 'focusPanel', nodeId: id })
    },
    close: () => requestClose([id]),
    observe: (events) => observe(id, events),
  }
}
