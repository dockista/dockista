import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createDomRenderer } from '../src/renderer'
import { createLayoutEngine } from '@dockista/core'
import { observePanels } from './helpers'

describe('renderer reconciliation (element reuse, patch-in-place)', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  it('reuses DOM elements across renders for same node IDs', async () => {
    const engine = createLayoutEngine({
      root: {
        type: 'row', id: 'r1', sizes: [1, 1],
        children: [
          { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b', title: 'B' }] },
        ],
      },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const rowBefore = container.querySelector('.dk-row')
    const stacksBefore = container.querySelectorAll('.dk-stack')

    // Trigger a re-render via resize (no structural change)
    engine.dispatch({ type: 'resizeNode', nodeId: 'r1', sizes: [1.5, 0.5] })
    await new Promise((r) => setTimeout(r, 0))

    const rowAfter = container.querySelector('.dk-row')
    const stacksAfter = container.querySelectorAll('.dk-stack')

    // Same DOM elements should be reused
    expect(rowAfter).toBe(rowBefore)
    expect(stacksAfter[0]).toBe(stacksBefore[0])
    expect(stacksAfter[1]).toBe(stacksBefore[1])

    renderer.unmount()
  })

  it('skips grid template write when template is unchanged', async () => {
    const engine = createLayoutEngine({
      root: {
        type: 'row', id: 'r1', sizes: [1, 1],
        children: [
          { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b', title: 'B' }] },
        ],
      },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const row = container.querySelector('.dk-row') as HTMLElement
    const originalTemplate = row.style.gridTemplateColumns

    // Spy on style setter
    const setter = vi.spyOn(row.style, 'gridTemplateColumns', 'set')

    // Dispatch setActivePanel — doesn't change sizes, so template should not be rewritten
    engine.dispatch({ type: 'setActivePanel', stackId: 's1', panelId: 'c1' })
    await new Promise((r) => setTimeout(r, 0))

    // Template should not have been re-set (value unchanged)
    expect(setter).not.toHaveBeenCalled()
    expect(row.style.gridTemplateColumns).toBe(originalTemplate)

    renderer.unmount()
  })

  it('skips stack header rebuild when fingerprint is unchanged', async () => {
    const engine = createLayoutEngine({
      root: {
        type: 'row', id: 'r1', sizes: [1, 1],
        children: [
          { type: 'stack', id: 's1', children: [
            { type: 'panel', id: 'c1', panelType: 'a', title: 'A' },
            { type: 'panel', id: 'c2', panelType: 'b', title: 'B' },
          ] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c3', panelType: 'c', title: 'C' }] },
        ],
      },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    // Get references to tab elements in s1
    const stack1 = container.querySelector('[data-node-id="s1"]') as HTMLElement
    const tabsBefore = stack1.querySelectorAll('.dk-tab')
    const headerBefore = stack1.querySelector('.dk-header')

    // Resize — doesn't change stack children or active index
    engine.dispatch({ type: 'resizeNode', nodeId: 'r1', sizes: [2, 1] })
    await new Promise((r) => setTimeout(r, 0))

    // Header should be same DOM element (not rebuilt)
    const headerAfter = stack1.querySelector('.dk-header')
    expect(headerAfter).toBe(headerBefore)

    // Tabs should be same DOM elements
    const tabsAfter = stack1.querySelectorAll('.dk-tab')
    expect(tabsAfter[0]).toBe(tabsBefore[0])

    renderer.unmount()
  })

  it('does not fire mount/unmount callbacks on re-render with no structural change', async () => {
    const engine = createLayoutEngine({
      root: {
        type: 'row', id: 'r1', sizes: [1, 1],
        children: [
          { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b', title: 'B' }] },
        ],
      },
    })
    const renderer = createDomRenderer()
    const mountCb = vi.fn()
    const unmountCb = vi.fn()
    observePanels(renderer, ['a', 'b'], { onMount: mountCb, onUnmount: unmountCb })
    renderer.mount(container, engine)

    // Initial mount fires for 2 components
    expect(mountCb).toHaveBeenCalledTimes(2)
    mountCb.mockClear()

    // Resize — no structural change
    engine.dispatch({ type: 'resizeNode', nodeId: 'r1', sizes: [1.5, 0.5] })
    await new Promise((r) => setTimeout(r, 0))

    // No mount/unmount should fire
    expect(mountCb).not.toHaveBeenCalled()
    expect(unmountCb).not.toHaveBeenCalled()

    renderer.unmount()
  })
})
