import { describe, test, expect, vi } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig } from '@dockista/core'
import { createDomRenderer } from '../src/renderer'
import { flushEngine, observePanels } from './helpers'

const twoTabStackConfig: LayoutConfig = {
  root: {
    type: 'stack',
    id: 's',
    activeIndex: 0,
    children: [
      { type: 'panel', id: 'c1', panelType: 'a', title: 'A' },
      { type: 'panel', id: 'c2', panelType: 'b', title: 'B' },
    ],
  },
}

const twoStackConfig: LayoutConfig = {
  root: {
    type: 'row',
    id: 'root',
    sizes: [1, 1],
    children: [
      { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
      { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b', title: 'B' }] },
    ],
  },
}

describe('content element lifetime', () => {
  test('tab switch preserves the content element and its DOM/state', async () => {
    const engine = createLayoutEngine(twoTabStackConfig) // stack 's' with tabs c1 (active), c2
    const renderer = createDomRenderer()
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    const c1El = container.querySelector('[data-panel-id="c1"]') as HTMLElement
    c1El.dataset.live = 'sentinel' // simulate live component state

    engine.dispatch({ type: 'setActivePanel', stackId: 's', panelId: 'c2' })
    await flushEngine()

    const c1Again = container.querySelector('[data-panel-id="c1"]') as HTMLElement
    expect(c1Again).toBe(c1El)               // SAME element, not recreated
    expect(c1Again.dataset.live).toBe('sentinel') // state survived
    expect(c1Again.hidden).toBe(true)         // just hidden

    renderer.unmount()
  })

  test('a panel factory runs once per panel, not per tab switch', async () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    const mounts: string[] = []
    observePanels(renderer, ['a', 'b'], { onMount: (_el, node) => mounts.push(node.id) })
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)
    engine.dispatch({ type: 'setActivePanel', stackId: 's', panelId: 'c2' })
    await flushEngine()
    engine.dispatch({ type: 'setActivePanel', stackId: 's', panelId: 'c1' })
    await flushEngine()
    expect(mounts.filter((id) => id === 'c1')).toHaveLength(1)

    renderer.unmount()
  })

  test('tab switch patches active-tab state in place instead of rebuilding the header', async () => {
    const engine = createLayoutEngine(twoTabStackConfig) // stack 's' with tabs c1 (active), c2
    const renderer = createDomRenderer()
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    const headerBefore = container.querySelector('.dk-header')
    const tab1Before = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const tab2Before = container.querySelector('[data-tab-panel="c2"]') as HTMLElement
    expect(tab1Before.classList.contains('dk-tab--active')).toBe(true)
    expect(tab2Before.classList.contains('dk-tab--active')).toBe(false)

    engine.dispatch({ type: 'setActivePanel', stackId: 's', panelId: 'c2' })
    await flushEngine()

    // (a) Identity preserved: header and both tab elements are the SAME nodes as
    // before the switch — proves no full rebuild happened.
    expect(container.querySelector('.dk-header')).toBe(headerBefore)
    const tab1After = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const tab2After = container.querySelector('[data-tab-panel="c2"]') as HTMLElement
    expect(tab1After).toBe(tab1Before)
    expect(tab2After).toBe(tab2Before)

    // (b) Active class + aria-selected moved to the newly-active tab.
    expect(tab1After.classList.contains('dk-tab--active')).toBe(false)
    expect(tab1After.getAttribute('aria-selected')).toBe('false')
    expect(tab2After.classList.contains('dk-tab--active')).toBe(true)
    expect(tab2After.getAttribute('aria-selected')).toBe('true')

    // (c) Content visibility followed the new activeChild.
    const c1Content = container.querySelector('[data-panel-id="c1"]') as HTMLElement
    const c2Content = container.querySelector('[data-panel-id="c2"]') as HTMLElement
    expect(c1Content.hidden).toBe(true)
    expect(c2Content.hidden).toBe(false)

    renderer.unmount()
  })

  test('moveNode reparents the same content element', async () => {
    const engine = createLayoutEngine(twoStackConfig) // s1:[c1], s2:[c2]
    const renderer = createDomRenderer()
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)
    const c1El = container.querySelector('[data-panel-id="c1"]')
    engine.dispatch({ type: 'moveNode', sourceId: 'c1', targetId: 's2', position: 'tab' })
    await flushEngine()
    expect(container.querySelector('[data-panel-id="c1"]')).toBe(c1El) // reused

    renderer.unmount()
  })

  // A moveNode reparents the SAME content element
  // (asserted above) -- it must not also dispose the panel it moves, since the element
  // is reused, not destroyed. Regression guard: this must stay passing.
  test('moveNode does NOT dispose the reparented panel', async () => {
    const engine = createLayoutEngine(twoStackConfig) // s1:[c1], s2:[c2]
    const renderer = createDomRenderer()
    const unmountCb = vi.fn()
    observePanels(renderer, ['a', 'b'], { onUnmount: unmountCb })
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    engine.dispatch({ type: 'moveNode', sourceId: 'c1', targetId: 's2', position: 'tab' })
    await flushEngine()

    expect(unmountCb).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'c1' }))
    // c1 is still live in the tree (moved, not removed) -- confirms this isn't
    // vacuously true because c1 was never mounted in the first place.
    expect(container.querySelector('[data-panel-id="c1"]')).toBeTruthy()

    renderer.unmount()
  })

  // a factory registered AFTER mount() has already run must still see every panel of
  // its type that is already live -- registerPanel replays for each existing content
  // element, so registration order vs. mount order does not matter.
  test('a late registerPanel replays for already-mounted panels', () => {
    const engine = createLayoutEngine(twoTabStackConfig) // s: [c1, c2]
    const renderer = createDomRenderer()
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    const mounts: string[] = []
    observePanels(renderer, ['a', 'b'], { onMount: (_el, node) => mounts.push(node.id) })

    expect(mounts.sort()).toEqual(['c1', 'c2'])

    renderer.unmount()
  })
})
