import type { LayoutConfig, PanelNodeConfig } from '@dockista/core'
import '@dockista/dom/base.css'
import '@dockista/theme/dark.css'

const panel = (id: string): PanelNodeConfig => ({ type: 'panel', id, panelType: 'text', title: id })

/** The layout the framework pages start with. */
export const twoStacks: LayoutConfig = {
  root: {
    type: 'row',
    id: 'root',
    children: [
      { type: 'stack', id: 's1', children: [panel('a'), panel('b')] },
      { type: 'stack', id: 's2', children: [panel('c')] },
    ],
  },
}
