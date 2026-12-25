import { edgeOf, findIn, parentIn } from '@dockista/core/internal'
import type { LayoutState, PanelNode, StackNode } from '@dockista/core'
import type { FeatureContext, RendererFeature } from './feature'
import { openMenu } from './menu'
import type { MenuEntry, MenuItem } from './menu'

export type TabAction =
  | 'close' | 'closeOthers' | 'closeLeft' | 'closeRight' | 'closeAll'
  | 'maximize' | 'float' | 'popOut' | 'pin' | 'splitRight' | 'splitDown'

export interface ContextMenuOptions {
  /** What the menu of a tab contains: names of ready-made entries, and your own. An empty
   * list shows nothing, not even the menu of the browser. `context` is for `tabGroupItems`. */
  items?: (panel: PanelNode, stack: StackNode, context: FeatureContext) => readonly (TabAction | MenuEntry)[]
}

export const DEFAULT_TAB_MENU: readonly (TabAction | 'separator')[] = [
  'close', 'closeOthers', 'closeRight', 'closeAll', 'separator',
  'splitRight', 'splitDown', 'separator', 'maximize', 'float', 'popOut', 'pin',
]

/** A menu for tabs, on right click, long press, the menu key and Shift+F10. */
export function contextMenu(options: ContextMenuOptions = {}): RendererFeature {
  return (context) => {
    const { root, engine } = context
    const onMenu = (e: MouseEvent): void => {
      const tab = (e.target as Element).closest<HTMLElement>('.dk-tab')
      // Not a tab of another layout inside a panel, that one has its own menu.
      if (!tab || tab.closest('.dk-root') !== root) return
      const state = engine.getState()
      const panel = findIn(state, tab.dataset.tabPanel ?? '')
      const stack = panel && parentIn(state, panel.id)
      if (panel?.type !== 'panel' || stack?.type !== 'stack') return
      e.preventDefault()
      const wanted = (options.items?.(panel, stack, context) ?? DEFAULT_TAB_MENU).filter((entry) => entry !== 'popOut' || context.popOut)
      openMenu(wanted.map((entry) => (
        typeof entry === 'string' && entry !== 'separator' ? tabAction(entry, panel, stack, context) : entry
      )), {
        label: panel.title,
        // From the keyboard the event has no useful position.
        at: e.button === 2 || e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : tab,
        container: root,
      })
    }
    root.addEventListener('contextmenu', onMenu)
    return { update() {}, destroy: () => root.removeEventListener('contextmenu', onMenu) }
  }
}

/** The entry for a ready-made action. Disabled if it is not possible right now. */
export function tabAction(
  action: TabAction, panel: PanelNode, stack: StackNode, { engine, requestClose, popOut, text }: FeatureContext,
): MenuItem {
  const state: LayoutState = engine.getState()
  const { locked } = state.settings
  const tabs = stack.children
  const at = tabs.findIndex((c) => c.id === panel.id)
  // Pinned tabs are kept out of anything that closes several, like in a browser.
  const closing = (label: string, panels: readonly PanelNode[]): MenuItem => {
    const ids = panels.filter((c) => c.closable !== false).map((c) => c.id)
    return { label, run: () => requestClose(ids), disabled: locked || stack.closable === false || ids.length === 0 }
  }
  const several = (label: string, panels: readonly PanelNode[]): MenuItem =>
    closing(label, panels.filter((c) => !c.pinned))
  const onEdge = edgeOf(state, stack.id) !== undefined

  switch (action) {
    case 'close': return closing(text('close', 'Close'), [panel])
    case 'closeOthers': return several(text('closeOthers', 'Close others'), tabs.filter((c) => c.id !== panel.id))
    case 'closeLeft': return several(text('closeLeft', 'Close to the left'), tabs.slice(0, at))
    case 'closeRight': return several(text('closeRight', 'Close to the right'), tabs.slice(at + 1))
    case 'closeAll': return several(text('closeAll', 'Close all'), tabs)
    case 'maximize': {
      const isMaximized = state.maximizedNodeId === stack.id
      return {
        label: isMaximized ? text('restore', 'Restore') : text('maximize', 'Maximize'),
        disabled: onEdge || stack.maximizable === false,
        run: () => engine.dispatch(isMaximized ? { type: 'restore' } : { type: 'maximize', nodeId: stack.id }),
      }
    }
    case 'float': {
      const floating = state.floating.find((g) => g.root.id === stack.id)
      // The only tab of a window cannot float any more than it does.
      if (floating && tabs.length === 1) {
        return { label: text('dock', 'Dock'), disabled: locked, run: () => engine.dispatch({ type: 'dockNode', nodeId: panel.id }) }
      }
      return {
        label: text('float', 'Float'),
        disabled: locked || panel.floatable === false,
        run: () => engine.dispatch({ type: 'floatNode', nodeId: panel.id }),
      }
    }
    case 'popOut': return { label: text('popOut', 'Pop out'), disabled: locked || !popOut, run: () => popOut?.(panel.id) }
    case 'pin': return {
      label: text('pin', 'Pin'),
      checked: panel.pinned === true,
      run: () => engine.dispatch({ type: 'updatePanel', nodeId: panel.id, patch: { pinned: !panel.pinned } }),
    }
    case 'splitRight':
    case 'splitDown': return {
      label: action === 'splitRight' ? text('splitRight', 'Split right') : text('splitDown', 'Split down'),
      disabled: locked || onEdge || tabs.length === 1 || panel.movable === false || stack.locked === 'no-drop',
      run: () => engine.dispatch({
        type: 'moveNode', sourceId: panel.id, targetId: stack.id,
        position: action === 'splitRight' ? 'right' : 'bottom',
      }),
    }
  }
}
