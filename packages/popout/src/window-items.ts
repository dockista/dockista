import type { PanelNode } from '@dockista/core'
import type { MenuItem } from '@dockista/dom'
import type { WindowTarget } from './channel'

export interface WindowItemsText {
  /** `{window}` stands for the title of the window. */
  move?: string
  main?: string
}

/** Entries for the menu of a tab that move it to another window. The first argument is what
 * `createPopout` or `initPopoutChild` returned:
 * `contextMenu({ items: (panel) => [...DEFAULT_TAB_MENU, ...windowItems(popout, panel)] })`. */
export function windowItems(
  popout: { windows(): WindowTarget[]; move(panelId: string, target: string | null): void } | null,
  panel: PanelNode,
  { move = 'Move to {window}', main = 'Move to the main window' }: WindowItemsText = {},
): MenuItem[] {
  // In the main window that one is not a place to go.
  const targets = popout?.windows().filter(({ nodeId }) => nodeId !== null || !('open' in popout)) ?? []
  return targets.map(({ nodeId, title }) => ({
    label: nodeId === null ? main : move.replace('{window}', () => title),
    disabled: panel.movable === false,
    run: () => popout!.move(panel.id, nodeId),
  }))
}
