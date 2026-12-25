import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createDomRenderer } from '../src/renderer'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig } from '@dockista/core'
import { flushEngine } from './helpers'

// dragging a tab over another tab's HEADER area computes an insertion
// index (not just "which stack"). A same-stack drop reorders in place; a
// different-stack drop inserts at that index. Both route through the SAME
// moveNode({..., index}) core primitive (core), which splices into the
// target stack's children at that index -- see commands.test.ts for the core-level
// coverage. This file exercises the DOM drag-system side: computing the right index
// from real pointer geometry over real (stubbed) tab rects.

function stubRect(el: HTMLElement, rect: { x: number; y: number; width: number; height: number }): void {
  el.getBoundingClientRect = () =>
    ({
      x: rect.x, y: rect.y, width: rect.width, height: rect.height,
      top: rect.y, left: rect.x, right: rect.x + rect.width, bottom: rect.y + rect.height,
      toJSON() { return this },
    }) as DOMRect
}

const threeTabStackConfig: LayoutConfig = {
  root: {
    type: 'stack', id: 's', activeIndex: 0,
    children: [
      { type: 'panel', id: 'c1', panelType: 'a', title: 'A' },
      { type: 'panel', id: 'c2', panelType: 'b', title: 'B' },
      { type: 'panel', id: 'c3', panelType: 'c', title: 'C' },
    ],
  },
}

const twoStackRowConfig: LayoutConfig = {
  root: {
    type: 'row', id: 'root', sizes: [1, 1],
    children: [
      { type: 'stack', id: 's1', children: [
        { type: 'panel', id: 'c1', panelType: 'a', title: 'A' },
      ] },
      { type: 'stack', id: 's2', children: [
        { type: 'panel', id: 'c2', panelType: 'b', title: 'B' },
        { type: 'panel', id: 'c3', panelType: 'c', title: 'C' },
      ] },
    ],
  },
}

describe('tab reorder via drag', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointerup'))
    document.body.querySelectorAll('.dk-drag-proxy').forEach((el) => el.remove())
    container?.remove()
  })

  it('dropping on the right half of a later tab in the SAME stack reorders it in place, preserving id', async () => {
    const engine = createLayoutEngine(threeTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const tab2 = container.querySelector('[data-tab-panel="c2"]') as HTMLElement
    // c2's tab spans x:[100,200] -- its right half is x:[150,200].
    stubRect(tab2, { x: 100, y: 0, width: 100, height: 30 })

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    expect(document.body.querySelector('.dk-drag-proxy')).toBeTruthy()

    // (180, 15) is on the RIGHT half of c2's tab -- drop AFTER c2, landing between
    // c2 and c3 in the post-removal [c2, c3] array (index 1).
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 180, clientY: 15 }))
    await flushEngine()

    expect(dispatchSpy).toHaveBeenCalledWith({
      origin: 'user',
      type: 'moveNode',
      sourceId: 'c1', targetId: 's', position: 'tab', index: 1,
    })

    const tabs = Array.from(container.querySelectorAll('.dk-tab')) as HTMLElement[]
    expect(tabs.map((t) => t.dataset.tabPanel)).toEqual(['c2', 'c1', 'c3'])
    // Identity preserved: still the same tab element's data attribute, not a
    // regenerated id -- node identity sacred.
    expect(container.querySelector('[data-panel-id="c1"]')).toBeTruthy()

    renderer.unmount()
  })

  it('dropping on the left half of a tab in the SAME stack inserts BEFORE it', async () => {
    const engine = createLayoutEngine(threeTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const tab2 = container.querySelector('[data-tab-panel="c2"]') as HTMLElement
    stubRect(tab2, { x: 100, y: 0, width: 100, height: 30 })

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))

    // (110, 15) is on the LEFT half of c2's tab -- drop BEFORE c2 (index 0 of the
    // post-removal [c2, c3] array) -- a pure no-op re-insertion at the front, proving
    // the left/right split resolves to the correct side.
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 110, clientY: 15 }))
    await flushEngine()

    expect(dispatchSpy).toHaveBeenCalledWith({
      origin: 'user',
      type: 'moveNode',
      sourceId: 'c1', targetId: 's', position: 'tab', index: 0,
    })

    renderer.unmount()
  })

  it('dropping on a tab in a DIFFERENT stack inserts at the computed index there', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement // in s1
    const tab3 = container.querySelector('[data-tab-panel="c3"]') as HTMLElement // in s2, second tab
    // c3's tab spans x:[400,500] -- left half x:[400,450].
    stubRect(tab3, { x: 400, y: 0, width: 100, height: 30 })

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))

    // (410, 15): left half of c3's tab -- c1 (from a DIFFERENT stack, so s2's own
    // tabs aren't renumbered) lands at index 1, i.e. BEFORE c3 -- between c2 and c3.
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 410, clientY: 15 }))
    await flushEngine()

    expect(dispatchSpy).toHaveBeenCalledWith({
      origin: 'user',
      type: 'moveNode',
      sourceId: 'c1', targetId: 's2', position: 'tab', index: 1,
    })

    const s2Tabs = Array.from(container.querySelectorAll('[data-node-id="s2"] .dk-tab')) as HTMLElement[]
    expect(s2Tabs.map((t) => t.dataset.tabPanel)).toEqual(['c2', 'c1', 'c3'])

    renderer.unmount()
  })

  it('a drop on the coarse content-center zone (not over any tab) still appends, with no index (legacy behavior unchanged)', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const stack2El = container.querySelector('[data-node-id="s2"]') as HTMLElement
    stubRect(stack2El, { x: 300, y: 0, width: 200, height: 200 })
    // Tabs in s2 are NOT stubbed (default zero rect), so the drop below can only
    // resolve through calculateDropZones' coarse 'tab' center zone.

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))

    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 400, clientY: 100 }))
    await flushEngine()

    expect(dispatchSpy).toHaveBeenCalledWith({
      origin: 'user',
      type: 'moveNode',
      sourceId: 'c1', targetId: 's2', position: 'tab', // no `index` key
    })

    renderer.unmount()
  })
})

// RTL is scoped OUT of the per-tab reorder zone/index computation --
// resolveDropIndex's "before midpoint = insert before" rule is an LTR-only assumption.
// An earlier change established the RTL pattern used for the coarse drop zones and the
// splitter drag math: under RTL a row's DOM-before child renders on the visual RIGHT
// (grid items flow right-to-left), so the same visual-left/right split must invert.
describe('tab reorder respects RTL', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointerup'))
    document.body.querySelectorAll('.dk-drag-proxy').forEach((el) => el.remove())
    container?.remove()
  })

  it('LTR control: dropping on the RIGHT half of c2 inserts AFTER it', async () => {
    const engine = createLayoutEngine(threeTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const tab2 = container.querySelector('[data-tab-panel="c2"]') as HTMLElement
    stubRect(tab2, { x: 100, y: 0, width: 100, height: 30 })

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    // (180, 15): right half of c2's tab -- LTR: insert AFTER c2 (index 1).
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 180, clientY: 15 }))
    await flushEngine()

    expect(dispatchSpy).toHaveBeenCalledWith({
      origin: 'user',
      type: 'moveNode',
      sourceId: 'c1', targetId: 's', position: 'tab', index: 1,
    })

    renderer.unmount()
  })

  it('RTL: the SAME screen point (right half of c2) mirrors to insert BEFORE it -- the LTR left-half result', async () => {
    container.style.direction = 'rtl'
    const engine = createLayoutEngine(threeTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const tab2 = container.querySelector('[data-tab-panel="c2"]') as HTMLElement
    // Identical geometry/drop point to the LTR control above -- only direction differs.
    stubRect(tab2, { x: 100, y: 0, width: 100, height: 30 })

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    // Same (180, 15) screen point as the LTR control -- under RTL this must resolve
    // to the OPPOSITE side (insert BEFORE c2, index 0), the exact mirror.
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 180, clientY: 15 }))
    await flushEngine()

    expect(dispatchSpy).toHaveBeenCalledWith({
      origin: 'user',
      type: 'moveNode',
      sourceId: 'c1', targetId: 's', position: 'tab', index: 0,
    })

    renderer.unmount()
  })
})
