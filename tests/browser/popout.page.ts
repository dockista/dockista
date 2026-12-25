// The main window and the popped-out windows load this same page. The URL sets it up:
//   layout   one of the layouts below
//   persist  keep the windows open when the main window is reloaded
//   delay    the main window starts this many ms late, as a real app does
//   timeout  parentTimeoutMs in the popped-out windows
import { createLayoutEngine, serialize } from '@dockista/core'
import type { LayoutConfig, LayoutEngine, LayoutNodeConfig, PanelNodeConfig, SizeSpec } from '@dockista/core'
import { edges, floating } from '@dockista/dom'
import type { PanelFactory } from '@dockista/dom'
import { createPopout, initPopoutChild } from '@dockista/popout'
import '@dockista/dom/base.css'
import '@dockista/theme/dark.css'
import '@dockista/theme/light.css'

const panel = (id: string, extra = {}): PanelNodeConfig => ({ type: 'panel', id, panelType: 'text', title: id, ...extra })
const stack = (...ids: string[]): LayoutNodeConfig => ({ type: 'stack', id: `stack-${ids[0]}`, children: ids.map((id) => panel(id)) })
const box = (type: 'row' | 'column', id: string, sizes: (number | SizeSpec)[], ...children: LayoutNodeConfig[]): LayoutNodeConfig =>
  ({ type, id, sizes, children })

const layouts: Record<string, LayoutNodeConfig> = {
  three: box('row', 'root', [1, 1, 1], stack('a'), stack('b'), stack('c')),
  // a beside b over c.
  split: box('row', 'root', [2, 1], stack('a'), box('column', 'col', [3, 1], stack('b'), stack('c'))),
  // Every shape at once: tabs, a fixed width, a row in a column in a row.
  mixed: box('row', 'root', [{ size: 200, unit: 'px' }, 3, 1],
    stack('a', 'b', 'c'),
    box('column', 'col', [2, 1], stack('d'), box('row', 'inner', [1, 2], stack('e'), stack('f'))),
    stack('g')),
  locked: box('row', 'root', [1, 1], stack('a'), { type: 'stack', id: 'stack-b', children: [panel('b', { closable: false })] }),
}

const params = new URLSearchParams(location.search)
const container = document.getElementById('app')!

// Shows an input for `panelState.text` and writes changes back, in both windows alike.
const text: PanelFactory = (el, node) => {
  const input = document.createElement('input')
  input.value = (node.panelState as { text?: string }).text ?? ''
  input.oninput = () => engine.dispatch({ type: 'setPanelState', nodeId: node.id, state: { text: input.value } })
  el.append(`Content of ${node.id}`, input)
}

let engine: LayoutEngine
const popoutErrors: unknown[] = []
const child = initPopoutChild({
  container,
  panels: { text },
  parentTimeoutMs: Number(params.get('timeout') ?? 15_000),
})
if (child) {
  engine = child.engine
  Object.assign(window, { engine, child })
} else {
  setTimeout(() => {
    const saved = localStorage.getItem('layout')
    engine = createLayoutEngine(saved ? JSON.parse(saved) as LayoutConfig : { root: layouts[params.get('layout') ?? 'three'] })
    const popout = createPopout(engine, { persistInstanceId: params.has('persist'), whenBlocked: 'float', onPopoutError: (...error) => popoutErrors.push(error), renderer: { features: [edges(), floating()] } })
    // The simplest autosave there is. It does not know about popped-out windows.
    engine.subscribe((state) => localStorage.setItem('layout', JSON.stringify(serialize(state))))
    popout.renderer.registerPanel('text', text)
    popout.renderer.mount(container, engine)
    Object.assign(window, { engine, popout, popoutErrors })
  }, Number(params.get('delay') ?? 0))
}
