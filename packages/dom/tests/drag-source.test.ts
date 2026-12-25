import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createDomRenderer } from '../src/renderer'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig } from '@dockista/core'
import { flushEngine } from './helpers'

// external drag sources -- renderer.createDragSource(el, panelConfig)
// makes an app-provided element (e.g. a palette item) a drag source. Dragging it runs
// the SAME drop-zone hit-testing as a tab drag; on drop over a zone it dispatches
// addPanel with that zone's target/position and the given panelConfig, adding
// a brand-new component (fresh id — node identity sacred, nothing else is touched).

function stubRect(el: HTMLElement, rect: { x: number; y: number; width: number; height: number }): void {
  el.getBoundingClientRect = () =>
    ({
      x: rect.x, y: rect.y, width: rect.width, height: rect.height,
      top: rect.y, left: rect.x, right: rect.x + rect.width, bottom: rect.y + rect.height,
      toJSON() { return this },
    }) as DOMRect
}

const twoStackRowConfig: LayoutConfig = {
  root: {
    type: 'row', id: 'root', sizes: [1, 1],
    children: [
      { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
      { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b', title: 'B' }] },
    ],
  },
}

describe('renderer.createDragSource', () => {
  let container: HTMLElement
  let paletteEl: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    paletteEl = document.createElement('div')
    paletteEl.textContent = 'Chart'
    document.body.appendChild(paletteEl)
  })

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointerup'))
    document.body.querySelectorAll('.dk-drag-proxy').forEach((el) => el.remove())
    paletteEl?.remove()
    container?.remove()
  })

  it('dropping the source over a stack zone dispatches addPanel with that config + zone target/position, and a new component appears with a fresh id', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const source = renderer.createDragSource(paletteEl, { panelType: 'chart', title: 'Chart' })

    const stack2El = container.querySelector('[data-node-id="s2"]') as HTMLElement
    stubRect(stack2El, { x: 300, y: 0, width: 200, height: 200 })

    paletteEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 })) // past threshold
    expect(document.body.querySelector('.dk-drag-proxy')).toBeTruthy()

    // (310, 100) sits in s2's LEFT zone (x:[300,350], y:[0,200]).
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 310, clientY: 100 }))
    await flushEngine()

    expect(dispatchSpy).toHaveBeenCalledWith({
      origin: 'user',
      type: 'addPanel',
      targetId: 's2', position: 'left', panel: { panelType: 'chart', title: 'Chart' },
    })
    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy()

    // A brand-new chart component landed in the tree, with a fresh id distinct from
    // every pre-existing node.
    const chartTabs = Array.from(container.querySelectorAll('.dk-tab')) as HTMLElement[]
    const chartTab = chartTabs.find((t) => t.textContent?.includes('Chart'))
    expect(chartTab).toBeTruthy()
    const newId = chartTab!.dataset.tabPanel
    expect(newId).toBeTruthy()
    expect(['c1', 'c2']).not.toContain(newId)

    // Existing nodes unaffected.
    expect(container.querySelector('[data-tab-panel="c1"]')).toBeTruthy()
    expect(container.querySelector('[data-tab-panel="c2"]')).toBeTruthy()

    source.destroy()
    renderer.unmount()
  })

  it('accepts a factory function and calls it to build the component on drop', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    let calls = 0
    const factory = vi.fn(() => {
      calls += 1
      return { panelType: 'chart', title: `Chart ${calls}` }
    })
    renderer.createDragSource(paletteEl, factory)

    const stack2El = container.querySelector('[data-node-id="s2"]') as HTMLElement
    stubRect(stack2El, { x: 300, y: 0, width: 200, height: 200 })

    paletteEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 400, clientY: 100 })) // s2's tab zone
    await flushEngine()

    expect(factory).toHaveBeenCalledTimes(1)
    const chartTabs = Array.from(container.querySelectorAll('.dk-tab')) as HTMLElement[]
    expect(chartTabs.some((t) => t.textContent?.includes('Chart 1'))).toBe(true)

    renderer.unmount()
  })

  it('dropping outside any zone is a no-op: no addPanel dispatched, no new component', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    renderer.createDragSource(paletteEl, { panelType: 'chart', title: 'Chart' })

    // No stack rects are stubbed to cover the drop point, and there are no other
    // stacks -- but findClosestZone always resolves to the nearest zone by distance,
    // so route the drop far outside the mounted root entirely by giving the root's
    // stacks a rect that can't be near the drop point AND asserting zero zones exist
    // is impractical (there are always zones once stacks exist). Instead: unmount
    // every stack via an empty layout so collectZones() finds none at all.
    engine.dispatch({ origin: 'user', type: 'removeNode', nodeId: 's1' })
    engine.dispatch({ type: 'removeNode', nodeId: 's2' })
    await flushEngine()
    expect(container.querySelectorAll('.dk-stack').length).toBe(0)

    paletteEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 999, clientY: 999 }))
    await flushEngine()

    expect(dispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'addPanel' }))

    renderer.unmount()
  })

  it('an empty layout takes the panel wherever it is dropped, but not outside', async () => {
    const engine = createLayoutEngine({ root: null })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    renderer.createDragSource(paletteEl, { id: 'new', panelType: 'chart' })
    stubRect(renderer.getRootElement()!, { x: 0, y: 0, width: 400, height: 200 })
    const dropAt = async (clientX: number, clientY: number) => {
      paletteEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 300 }))
      document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 300 }))
      document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX, clientY }))
      await flushEngine()
    }

    await dropAt(30, 300)
    expect(engine.getState().root).toBeNull()
    await dropAt(30, 30)
    expect(engine.getState().root).toMatchObject({ type: 'stack', children: [{ id: 'new' }] })

    renderer.unmount()
  })

  it('a throwing factory ends the drag and is reported', async () => {
    const onError = vi.fn()
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer({ onError })
    renderer.mount(container, engine)
    renderer.createDragSource(paletteEl, () => { throw new Error('boom') })
    stubRect(container.querySelector('[data-node-id="s2"]') as HTMLElement, { x: 300, y: 0, width: 200, height: 200 })

    paletteEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 400, clientY: 100 }))

    expect(document.body.querySelector('.dk-drag-proxy')).toBeNull()
    expect(document.body.classList.contains('dk-dragging-tab')).toBe(false)
    expect(onError).toHaveBeenCalledWith('s2', expect.objectContaining({ message: 'boom' }))

    renderer.unmount()
  })

  it('destroy() detaches the source: a subsequent drag does nothing', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const stack2El = container.querySelector('[data-node-id="s2"]') as HTMLElement
    stubRect(stack2El, { x: 300, y: 0, width: 200, height: 200 })

    const source = renderer.createDragSource(paletteEl, { panelType: 'chart', title: 'Chart' })
    source.destroy()

    paletteEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy() // no drag ever started

    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 310, clientY: 100 }))
    await flushEngine()

    expect(dispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'addPanel' }))
    const chartTabs = Array.from(container.querySelectorAll('.dk-tab')) as HTMLElement[]
    expect(chartTabs.some((t) => t.textContent?.includes('Chart'))).toBe(false)

    renderer.unmount()
  })

  it('does not break the tab-drag path: an existing tab drag still dispatches moveNode', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    renderer.createDragSource(paletteEl, { panelType: 'chart', title: 'Chart' })

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const stack2El = container.querySelector('[data-node-id="s2"]') as HTMLElement
    stubRect(stack2El, { x: 300, y: 0, width: 200, height: 200 })

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 400, clientY: 100 }))
    await flushEngine()

    expect(dispatchSpy).toHaveBeenCalledWith({
      origin: 'user',
      type: 'moveNode',
      sourceId: 'c1', targetId: 's2', position: 'tab',
    })

    renderer.unmount()
  })
})

describe('drag sources and the life of the renderer', () => {
  let container: HTMLElement
  let source: HTMLElement
  beforeEach(() => {
    container = document.createElement('div')
    source = document.createElement('div')
    document.body.append(container, source)
  })
  afterEach(() => {
    container.remove()
    source.remove()
  })

  const pointer = (target: EventTarget, type: string, x: number) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: 50 }))
  function dropSource(): void {
    pointer(source, 'pointerdown', 500)
    pointer(document, 'pointermove', 100)
    pointer(document, 'pointerup', 100)
  }
  const emptyLayout = { root: null }

  it('making an element a source again replaces its panel', () => {
    const engine = createLayoutEngine(emptyLayout)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    stubRect(renderer.getRootElement()!, { x: 0, y: 0, width: 400, height: 200 })
    const add = vi.spyOn(engine, 'dispatch')
    renderer.createDragSource(source, { panelType: 'old' })
    const latest = renderer.createDragSource(source, { panelType: 'new' })
    dropSource()
    expect(add.mock.calls.map(([c]) => c.type === 'addPanel' && c.panel.panelType)).toEqual(['new'])

    latest.destroy()
    engine.dispatch({ type: 'loadLayout', config: emptyLayout })
    add.mockClear()
    dropSource()
    expect(add).not.toHaveBeenCalled()
    renderer.unmount()
  })

  it('unmounting during a tab drag leaves no second drag system behind', () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.createDragSource(source, { panelType: 'new' })
    renderer.mount(container, engine)
    pointer(container.querySelector('[data-tab-panel="c1"]')!, 'pointerdown', 0)
    pointer(document, 'pointermove', 100)
    // Has to wait for the end of the drag before the new tab can be dragged.
    engine.dispatch({ type: 'addPanel', targetId: 's2', position: 'tab', panel: { panelType: 'b' } })
    engine.flush()
    renderer.unmount()

    const next = createLayoutEngine(emptyLayout)
    renderer.mount(container, next)
    pointer(source, 'pointerdown', 500)
    pointer(document, 'pointermove', 100)
    expect(document.querySelectorAll('.dk-drag-proxy')).toHaveLength(1)
    pointer(document, 'pointerup', 100)
    renderer.unmount()
  })
})
