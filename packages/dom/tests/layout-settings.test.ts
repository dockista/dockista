import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createDomRenderer } from '../src/renderer'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig, LayoutSettings } from '@dockista/core'
import { flushEngine } from './helpers'
import css from '../src/base.css?raw'

// wires the 4 previously-dead LayoutSettings options (types.ts:56-60)
// into real renderer/drag-system behavior. DEFAULT_SETTINGS (defaults.ts) stays:
// showHeaders: true, constrainDrag: true, tabReorder: true,
// headerPosition: 'top' -- every test that doesn't explicitly override a setting
// exercises that default and must keep its behavior.

// happy-dom does no real layout -- stub getBoundingClientRect per element so
// calculateDropZones/clamping has real geometry to work with (same helper shape as
// drag-system.test.ts's stubRect).
function stubRect(el: HTMLElement, rect: { x: number; y: number; width: number; height: number }): void {
  el.getBoundingClientRect = () =>
    ({
      x: rect.x, y: rect.y, width: rect.width, height: rect.height,
      top: rect.y, left: rect.x, right: rect.x + rect.width, bottom: rect.y + rect.height,
      toJSON() { return this },
    }) as DOMRect
}

const twoTabStackConfig: LayoutConfig = {
  root: {
    type: 'stack', id: 's', activeIndex: 0,
    children: [
      { type: 'panel', id: 'c1', panelType: 'a', title: 'A' },
      { type: 'panel', id: 'c2', panelType: 'b', title: 'B' },
    ],
  },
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

describe('LayoutSettings: showHeaders', () => {
  let container: HTMLElement
  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })
  afterEach(() => {
    container.remove()
  })

  it('showHeaders:false renders no .dk-header/.dk-tab, but content stays present and correctly shown/hidden', () => {
    const engine = createLayoutEngine({ ...twoTabStackConfig, settings: { showHeaders: false } })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    expect(container.querySelector('.dk-header')).toBeNull()
    expect(container.querySelector('.dk-tab')).toBeNull()

    const c1 = container.querySelector('[data-panel-id="c1"]') as HTMLElement
    const c2 = container.querySelector('[data-panel-id="c2"]') as HTMLElement
    expect(c1).toBeTruthy()
    expect(c2).toBeTruthy()
    expect(c1.hidden).toBe(false) // active tab (activeIndex 0)
    expect(c2.hidden).toBe(true)

    renderer.unmount()
  })

  it('showHeaders:true (default) still renders the header exactly as before', () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    expect(container.querySelector('.dk-header')).toBeTruthy()
    expect(container.querySelectorAll('.dk-tab').length).toBe(2)

    renderer.unmount()
  })
})

describe('LayoutSettings: headerPosition', () => {
  let container: HTMLElement
  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })
  afterEach(() => {
    container.remove()
  })

  it("defaults to dk-header-top when headerPosition is not set", () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const stack = container.querySelector('[data-node-id="s"]') as HTMLElement
    expect(stack.classList.contains('dk-header-top')).toBe(true)
    expect(stack.classList.contains('dk-header-bottom')).toBe(false)

    renderer.unmount()
  })

  it("headerPosition:'bottom' sets dk-header-bottom (not dk-header-top) on the stack element", () => {
    const engine = createLayoutEngine({ ...twoTabStackConfig, settings: { headerPosition: 'bottom' } })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const stack = container.querySelector('[data-node-id="s"]') as HTMLElement
    expect(stack.classList.contains('dk-header-bottom')).toBe(true)
    expect(stack.classList.contains('dk-header-top')).toBe(false)

    renderer.unmount()
  })

  it('the position class is still applied after an in-place patch', async () => {
    const engine = createLayoutEngine({ ...twoTabStackConfig, settings: { headerPosition: 'bottom' } })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    // A tab switch keeps childIds unchanged -> hits the in-place patch path,
    // not a full rebuild. The position class must survive that path too.
    engine.dispatch({ type: 'setActivePanel', stackId: 's', panelId: 'c2' })
    await flushEngine()

    const stack = container.querySelector('[data-node-id="s"]') as HTMLElement
    expect(stack.classList.contains('dk-header-bottom')).toBe(true)

    renderer.unmount()
  })

  it('base.css flips the visual order for dk-header-bottom via flex-direction: column-reverse', () => {
    expect(css).toMatch(/\.dk-stack\.dk-header-bottom\s*\{[^}]*flex-direction:\s*column-reverse/)
    // Not the headers of a layout inside a panel.
    expect(css).not.toMatch(/\.dk-header-bottom\s+\.dk-header\b/)
  })
})

describe('LayoutSettings: tabReorder', () => {
  let container: HTMLElement
  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })
  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }))
    document.body.querySelectorAll('.dk-drag-proxy').forEach((el) => el.remove())
    container.remove()
  })

  it('tabReorder:false: a tab pointerdown+move starts no drag (no proxy) and a pointerup dispatches no moveNode', async () => {
    const engine = createLayoutEngine({ ...twoTabStackConfig, settings: { tabReorder: false } })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))

    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy()

    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 20, clientY: 0 }))
    await flushEngine()
    expect(dispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'moveNode' }))

    renderer.unmount()
  })

  it('tabReorder:false: a click still activates the tab and focuses its panel', () => {
    const engine = createLayoutEngine({ ...twoTabStackConfig, settings: { tabReorder: false } })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab2 = container.querySelector('[data-tab-panel="c2"]') as HTMLElement
    tab2.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }))
    tab2.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect(engine.getState().root).toMatchObject({ activeIndex: 1 })
    expect(engine.getState().focusedNodeId).toBe('c2')

    renderer.unmount()
  })

  it('tabReorder:true (default) still allows a tab drag to start (regression check)', () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))

    expect(document.body.querySelector('.dk-drag-proxy')).toBeTruthy()

    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 20, clientY: 0 }))
    renderer.unmount()
  })
})

describe('LayoutSettings: constrainDrag', () => {
  let container: HTMLElement
  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })
  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }))
    document.body.querySelectorAll('.dk-drag-proxy').forEach((el) => el.remove())
    container.remove()
  })

  it('constrainDrag:true (default) clamps the drag proxy to the root rect; releasing outside still cancels', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const rootEl = renderer.getRootElement()!
    stubRect(rootEl, { x: 0, y: 0, width: 400, height: 200 })
    const stack2El = container.querySelector('[data-node-id="s2"]') as HTMLElement
    stubRect(stack2El, { x: 200, y: 0, width: 200, height: 200 })

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    // Way outside the root's stubbed 400x200 bounds.
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 9000, clientY: 9000 }))
    const proxy = document.body.querySelector('.dk-drag-proxy') as HTMLElement
    expect(proxy).toBeTruthy()
    await flushEngine()

    // Clamped to the root's bottom-right corner (400, 200) + the proxy's fixed 10px
    // offset -- NOT the raw (9000, 9000) position.
    expect(proxy.style.left).toBe('410px')
    expect(proxy.style.top).toBe('210px')

    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 9000, clientY: 9000 }))
    await flushEngine()

    // The clamped proxy is only where the label is drawn. The pointer itself is outside, and
    // that is the way to cancel a drag with the mouse.
    expect(dispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'moveNode' }))

    renderer.unmount()
  })

  it('constrainDrag:false leaves the drag proxy unclamped, following the raw pointer position', async () => {
    const engine = createLayoutEngine({ ...twoStackRowConfig, settings: { constrainDrag: false } })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const rootEl = renderer.getRootElement()!
    stubRect(rootEl, { x: 0, y: 0, width: 400, height: 200 })
    const stack2El = container.querySelector('[data-node-id="s2"]') as HTMLElement
    stubRect(stack2El, { x: 200, y: 0, width: 200, height: 200 })

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 9000, clientY: 9000 }))
    const proxy = document.body.querySelector('.dk-drag-proxy') as HTMLElement
    expect(proxy).toBeTruthy()
    await flushEngine()

    // Unclamped: raw pointer + the fixed 10px offset, well past the root's bounds.
    expect(proxy.style.left).toBe('9010px')
    expect(proxy.style.top).toBe('9010px')

    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 9000, clientY: 9000 }))
    await flushEngine()
    expect(dispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'moveNode' }))

    renderer.unmount()
  })
})

describe('setSettings on an open layout', () => {
  it('applies every setting to the stacks that are already there and keeps the panels', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const stack = container.querySelector('[data-node-id="s"]')!
    const content = container.querySelector('[data-panel-id="c1"]')
    const set = (settings: Partial<LayoutSettings>): void => {
      engine.dispatch({ type: 'setSettings', settings })
      engine.flush()
    }
    // The label of a tab that is dragged to 9000/9000, if it can be dragged.
    const dragTab = async (): Promise<string | undefined> => {
      container.querySelector('[data-tab-panel="c1"]')!
        .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
      document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 9000, clientY: 9000 }))
      await flushEngine()
      const left = document.querySelector<HTMLElement>('.dk-drag-proxy')?.style.left
      document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 9000, clientY: 9000 }))
      return left
    }
    stubRect(renderer.getRootElement()!, { x: 0, y: 0, width: 400, height: 200 })

    set({ headerPosition: 'bottom' })
    expect(stack.classList.contains('dk-header-bottom')).toBe(true)
    set({ showHeaders: false })
    expect(container.querySelector('.dk-header')).toBeNull()
    set({ showHeaders: true })
    expect(container.querySelectorAll('.dk-tab')).toHaveLength(2)

    expect(await dragTab()).toBe('410px')
    set({ constrainDrag: false })
    expect(await dragTab()).toBe('9010px')
    set({ tabReorder: false })
    expect(await dragTab()).toBeUndefined()
    set({ tabReorder: true })
    expect(await dragTab()).toBe('9010px')

    expect(container.querySelector('[data-node-id="s"]')).toBe(stack)
    expect(container.querySelector('[data-panel-id="c1"]')).toBe(content)
    renderer.unmount()
    container.remove()
  })
})
