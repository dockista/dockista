import { describe, test, expect } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig, PanelNode } from '@dockista/core'
import { createDomRenderer } from '../src/renderer'
import { flushEngine } from './helpers'

const twoTabStackConfig: LayoutConfig = {
  root: {
    type: 'stack',
    id: 's',
    activeIndex: 0,
    children: [
      { type: 'panel', id: 'c1', panelType: 'a', title: 'A', panelState: { count: 1 } },
      { type: 'panel', id: 'c2', panelType: 'b', title: 'B', panelState: { count: 1 } },
    ],
  },
}

describe('PanelHandle.update', () => {
  test("fires once when a mounted panel's panelState changes, with the content element and new node", async () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    const updates: { el: HTMLElement; node: PanelNode }[] = []
    renderer.registerPanel('a', (el) => ({ update: (node) => updates.push({ el, node }) }))
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    const c1El = container.querySelector('[data-panel-id="c1"]') as HTMLElement

    engine.dispatch({ type: 'setPanelState', nodeId: 'c1', state: { count: 2 } })
    await flushEngine()

    expect(updates).toHaveLength(1)
    expect(updates[0].el).toBe(c1El) // same content element, node identity sacred
    expect(updates[0].node.id).toBe('c1')
    expect((updates[0].node.panelState as { count: number }).count).toBe(2) // NEW node

    renderer.unmount()
  })

  test('does not fire for an unrelated unchanged panel', async () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    const updates: string[] = []
    // Registered for BOTH types, so "c2 never updates" is a real assertion rather than
    // an artifact of c2's type having no factory at all.
    renderer.registerPanel('a', () => ({ update: (node) => updates.push(node.id) }))
    renderer.registerPanel('b', () => ({ update: (node) => updates.push(node.id) }))
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    engine.dispatch({ type: 'setPanelState', nodeId: 'c1', state: { count: 2 } })
    await flushEngine()

    expect(updates).toEqual(['c1'])
    expect(updates).not.toContain('c2')

    renderer.unmount()
  })

  test('does not fire on initial mount', async () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    const updates: string[] = []
    renderer.registerPanel('a', () => ({ update: (node) => updates.push(node.id) }))
    renderer.registerPanel('b', () => ({ update: (node) => updates.push(node.id) }))
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)
    await flushEngine()

    expect(updates).toHaveLength(0)

    renderer.unmount()
  })
})
