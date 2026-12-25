import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { calculateDropZones, findClosestZone } from '../src/drop-zones'
import { createDomRenderer } from '../src/renderer'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig } from '@dockista/core'
import { flushEngine } from './helpers'
import css from '../src/base.css?raw'

// happy-dom does no real layout — stub getBoundingClientRect per element so
// calculateDropZones has real geometry to work with.
function stubRect(el: HTMLElement, rect: { x: number; y: number; width: number; height: number }): void {
  el.getBoundingClientRect = () =>
    ({
      x: rect.x, y: rect.y, width: rect.width, height: rect.height,
      top: rect.y, left: rect.x, right: rect.x + rect.width, bottom: rect.y + rect.height,
      toJSON() { return this },
    }) as DOMRect
}

describe('calculateDropZones', () => {
  it('creates 5 zones for a rect', () => {
    const rect = { x: 0, y: 0, width: 200, height: 200 } as DOMRect
    const zones = calculateDropZones('node1', rect)
    expect(zones.length).toBe(5)
    expect(zones.map(z => z.position).sort()).toEqual(['bottom', 'left', 'right', 'tab', 'top'])
  })
})

describe('findClosestZone', () => {
  it('returns tab zone for center point', () => {
    const rect = { x: 0, y: 0, width: 200, height: 200 } as DOMRect
    const zones = calculateDropZones('node1', rect)
    const result = findClosestZone(zones, 100, 100)
    expect(result?.position).toBe('tab')
  })

  it('returns left zone for left-edge point', () => {
    const rect = { x: 0, y: 0, width: 200, height: 200 } as DOMRect
    const zones = calculateDropZones('node1', rect)
    const result = findClosestZone(zones, 10, 100)
    expect(result?.position).toBe('left')
  })

  // a point in the gap between two zones (e.g. over a splitter track between two
  // stacks) previously fell through the "strictly inside" check on every zone and
  // returned null -- a silent no-op drop. It must now fall back to the nearest zone by
  // clamped-rect distance.
  it('returns the nearest zone by clamped-rect distance when the point is in a gap between zones', () => {
    const zones = [
      { nodeId: 'n1', position: 'right', x: 0, y: 0, width: 50, height: 50 },
      { nodeId: 'n2', position: 'left', x: 100, y: 0, width: 50, height: 50 },
    ] as const
    // (60, 25) is in the gap (x: 50-100). Distance to n1's right edge = 10, to n2's
    // left edge = 40 -- n1 is nearer.
    expect(findClosestZone([...zones], 60, 25)?.nodeId).toBe('n1')
    // Symmetric case nearer n2.
    expect(findClosestZone([...zones], 90, 25)?.nodeId).toBe('n2')
  })

  it('returns null only when there are no zones at all', () => {
    expect(findClosestZone([], 10, 10)).toBeNull()
  })
})

const twoStackRowConfig: LayoutConfig = {
  root: {
    type: 'row', id: 'root', sizes: [1, 1],
    children: [
      { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
      { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b', title: 'B' }] },
    ],
  },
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

describe('active drag survives a mid-drag structural change', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    // Release any (virtual) pointer left held down by a failed assertion so document
    // listeners don't leak into the next test.
    document.dispatchEvent(new PointerEvent('pointerup'))
    document.body.querySelectorAll('.dk-drag-proxy').forEach((el) => el.remove())
  })

  it('keeps the drag proxy and document listeners alive across a structural dispatch mid-drag, then completes the drop', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const stack2El = container.querySelector('[data-node-id="s2"]') as HTMLElement
    stubRect(stack2El, { x: 300, y: 0, width: 200, height: 200 })

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0 }))
    // buttons: 1 -- a real held-primary-button move; matches what the lost-button
    // safety (added in 3.2) checks for, so this drag must be allowed to proceed.
    document.dispatchEvent(new PointerEvent('pointermove', { buttons: 1, clientX: 20, clientY: 0 })) // past DRAG_THRESHOLD

    const proxy = document.body.querySelector('.dk-drag-proxy')
    expect(proxy).toBeTruthy()

    // Mid-drag structural change: add a tab to s2 -> childIds change -> structureChanged
    // = true in renderer.ts. Pre-fix, render()'s `structureChanged || !dragSystem` check
    // unconditionally called rebuildDragSystem(), which destroy()s the live drag system —
    // removing the proxy and the document pointermove/pointerup listeners out from under
    // the user's still-held-down pointer.
    engine.dispatch({
      type: 'addPanel',
      targetId: 's2', position: 'tab', panel: { panelType: 'c', title: 'C' },
    })
    await flushEngine()

    // The ORIGINAL proxy element must still be the one in the DOM (not torn down, not
    // replaced by a new drag system's fresh proxy on some later interaction).
    expect(document.body.querySelector('.dk-drag-proxy')).toBe(proxy)

    // Document listeners still live: a further move updates the proxy position through
    // the ORIGINAL handler (a torn-down drag system's listeners were removeEventListener'd
    // and would leave the proxy frozen, or the proxy would already be gone).
    document.dispatchEvent(new PointerEvent('pointermove', { buttons: 1, clientX: 50, clientY: 30 }))
    await flushEngine()
    expect((proxy as HTMLElement).style.left).toBe('60px')
    expect((proxy as HTMLElement).style.top).toBe('40px')

    // Drop inside s2's 'tab' zone (x:[350,450], y:[50,150] for the 300,0,200,200 rect)
    // completes the ORIGINAL drag session end-to-end.
    document.dispatchEvent(new PointerEvent('pointerup', { clientX: 400, clientY: 100 }))
    await flushEngine()

    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy()
    const s2Tabs = Array.from(container.querySelectorAll('[data-node-id="s2"] .dk-tab')) as HTMLElement[]
    expect(s2Tabs.some((t) => t.dataset.tabPanel === 'c1')).toBe(true)

    renderer.unmount()
  })
})

describe('pointer capture on tab drag start', () => {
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

  it('sets pointer capture on the tab with the pointerdown event pointerId', () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const setCaptureSpy = vi.spyOn(tab1, 'setPointerCapture')

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 7, clientX: 0, clientY: 0 }))

    expect(setCaptureSpy).toHaveBeenCalledWith(7)

    renderer.unmount()
  })

  it('releases pointer capture on pointerup', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const releaseCaptureSpy = vi.spyOn(tab1, 'releasePointerCapture')

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 3, clientX: 0, clientY: 0 }))
    // pointerId must match the pointerdown's (3) -- pointerId filtering ignores a
    // pointerup whose pointerId doesn't match the pointer that started the drag.
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 3, clientX: 0, clientY: 0 }))
    await flushEngine()

    expect(releaseCaptureSpy).toHaveBeenCalledWith(3)

    renderer.unmount()
  })
})

describe('drop zones are restricted to the maximized stack', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointerup'))
    document.body.querySelectorAll('.dk-drag-proxy').forEach((el) => el.remove())
  })

  it('excludes a non-maximized stack from drop zones even when its rect overlaps the drop point', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    engine.dispatch({ type: 'maximize', nodeId: 's1' })
    await flushEngine()

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const stack1El = container.querySelector('[data-node-id="s1"]') as HTMLElement
    const stack2El = container.querySelector('[data-node-id="s2"]') as HTMLElement
    // s2's rect is stubbed to exactly cover the point we're about to drop on. If
    // collectZones() were not maximized-aware, the drop would land in s2 — so a
    // failed drop here proves the RESTRICTION kept s2 out, not mere geometry.
    stubRect(stack1El, { x: 0, y: 0, width: 200, height: 200 })
    stubRect(stack2El, { x: 300, y: 0, width: 200, height: 200 })

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { buttons: 1, clientX: 20, clientY: 0 }))
    expect(document.body.querySelector('.dk-drag-proxy')).toBeTruthy()

    // (400, 100) sits in s2's 'tab' zone (x:[350,450], y:[50,150]) were s2 included,
    // but s1 is maximized so only s1's zones (x:[0,200], y:[0,200]) should exist.
    document.dispatchEvent(new PointerEvent('pointerup', { clientX: 400, clientY: 100 }))
    await flushEngine()

    // No zone matched (point is outside s1's zones and s2 is excluded) -> no moveNode
    // dispatched -> both stacks keep their original single tab.
    const s2Tabs = Array.from(container.querySelectorAll('[data-node-id="s2"] .dk-tab')) as HTMLElement[]
    expect(s2Tabs.map((t) => t.dataset.tabPanel)).toEqual(['c2'])
    const c1Stack = container.querySelector('[data-tab-panel="c1"]')?.closest('[data-node-id]')
    expect(c1Stack?.getAttribute('data-node-id')).toBe('s1')

    renderer.unmount()
  })
})

describe('drag cancellation and pointerId filtering', () => {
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

  it('Escape mid-drag aborts: proxy removed, document listeners removed, no moveNode dispatched', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const addSpy = vi.spyOn(document, 'addEventListener')
    const removeSpy = vi.spyOn(document, 'removeEventListener')

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    expect(document.body.querySelector('.dk-drag-proxy')).toBeTruthy()
    // Escape/keydown listener must be live from drag start, not added lazily later.
    expect(addSpy.mock.calls.map((c) => c[0])).toEqual(
      expect.arrayContaining(['pointermove', 'pointerup', 'pointercancel', 'keydown']),
    )

    const dispatchSpy = vi.spyOn(engine, 'dispatch')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushEngine()

    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy()
    expect(dispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'moveNode' }))
    // Every listener added at drag start must be torn down by cleanup() -- no leak.
    expect(removeSpy.mock.calls.map((c) => c[0])).toEqual(
      expect.arrayContaining(['pointermove', 'pointerup', 'pointercancel', 'keydown']),
    )

    renderer.unmount()
  })

  it('window blur mid-drag aborts: proxy removed, no moveNode dispatched, blur listener removed', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const winAddSpy = vi.spyOn(window, 'addEventListener')
    const winRemoveSpy = vi.spyOn(window, 'removeEventListener')

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    expect(document.body.querySelector('.dk-drag-proxy')).toBeTruthy()
    expect(winAddSpy.mock.calls.map((c) => c[0])).toContain('blur')

    const dispatchSpy = vi.spyOn(engine, 'dispatch')
    window.dispatchEvent(new Event('blur'))
    await flushEngine()

    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy()
    expect(dispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'moveNode' }))
    expect(winRemoveSpy.mock.calls.map((c) => c[0])).toContain('blur')

    renderer.unmount()
  })

  it('ignores a pointermove from a pointerId other than the one that started the drag', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    const proxy = document.body.querySelector('.dk-drag-proxy') as HTMLElement
    expect(proxy).toBeTruthy()
    await flushEngine()
    const leftBefore = proxy.style.left
    const topBefore = proxy.style.top

    // A stray second pointer (id 2) moves far away -- must have zero effect on the
    // pointer-1 drag in progress.
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 2, buttons: 1, clientX: 500, clientY: 500 }))
    await flushEngine()

    expect(proxy.style.left).toBe(leftBefore)
    expect(proxy.style.top).toBe(topBefore)

    // The original pointer (id 1) still drives the drag through to a normal drop.
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 20, clientY: 0 }))
    await flushEngine()
    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy()

    renderer.unmount()
  })

  it('ignores a second pointerdown while a drag is already active', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const tab2 = container.querySelector('[data-tab-panel="c2"]') as HTMLElement

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    const proxy = document.body.querySelector('.dk-drag-proxy')
    expect(proxy).toBeTruthy()

    const setCaptureSpy = vi.spyOn(tab2, 'setPointerCapture')
    tab2.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 2, clientX: 300, clientY: 0 }))

    // Second pointerdown is a complete no-op: no capture taken, still exactly one
    // (the original) proxy live.
    expect(setCaptureSpy).not.toHaveBeenCalled()
    expect(document.body.querySelectorAll('.dk-drag-proxy').length).toBe(1)
    expect(document.body.querySelector('.dk-drag-proxy')).toBe(proxy)

    // The original pointer-1 drag is still the live session and completes normally.
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 20, clientY: 0 }))
    await flushEngine()
    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy()

    renderer.unmount()
  })

  it('treats buttons === 0 on pointermove as a lost button and aborts the drag', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    expect(document.body.querySelector('.dk-drag-proxy')).toBeTruthy()

    // The primary button was released without a pointerup ever reaching us (e.g.
    // released over an iframe or another window) -- the next move correctly reports
    // buttons === 0, which must abort the stuck drag.
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 0, clientX: 40, clientY: 0 }))
    await flushEngine()

    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy()
    expect(dispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'moveNode' }))

    renderer.unmount()
  })
})

describe('pointerdown on the close icon does not start a drag', () => {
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

  it('does not take pointer capture, create a proxy, or set drag state when pointerdown targets .dk-tab__close', () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const closeBtn = tab1.querySelector('.dk-tab__close') as HTMLElement
    expect(closeBtn).toBeTruthy()
    const setCaptureSpy = vi.spyOn(tab1, 'setPointerCapture')

    closeBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0 }))
    // Even a move past the drag threshold must not start a drag -- there is no active
    // session for it to promote.
    document.dispatchEvent(new PointerEvent('pointermove', { buttons: 1, clientX: 20, clientY: 0 }))

    expect(setCaptureSpy).not.toHaveBeenCalled()
    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy()

    renderer.unmount()
  })

  it('still closes the tab via the click handler after a pointerdown+click on the close icon', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const closeBtn = tab1.querySelector('.dk-tab__close') as HTMLElement

    // Real user interaction: pointerdown then click, both targeting the close icon.
    closeBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0 }))
    closeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushEngine()

    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'removeNode', nodeId: 'c1' }),
    )

    renderer.unmount()
  })
})

describe('zones recompute inside the throttled move frame, not only at drag start', () => {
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

  it('shows the drop indicator over a stack created after drag start once the move frame recomputes zones', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const stack1El = container.querySelector('[data-node-id="s1"]') as HTMLElement
    const stack2El = container.querySelector('[data-node-id="s2"]') as HTMLElement
    stubRect(stack1El, { x: 0, y: 0, width: 200, height: 200 })
    stubRect(stack2El, { x: 300, y: 0, width: 200, height: 200 })

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { buttons: 1, clientX: 20, clientY: 0 }))
    expect(document.body.querySelector('.dk-drag-proxy')).toBeTruthy()

    // Mid-drag structural change: split s2 to the right, creating a brand-new stack
    // that did not exist -- and so cannot be in any zone set captured only at drag
    // start -- when the drag began.
    engine.dispatch({
      type: 'addPanel',
      targetId: 's2', position: 'right', panel: { panelType: 'c', title: 'C' },
    })
    await flushEngine()

    const newStackEl = Array.from(container.querySelectorAll('.dk-stack')).find(
      (el) => !['s1', 's2'].includes((el as HTMLElement).dataset.nodeId || ''),
    ) as HTMLElement
    expect(newStackEl).toBeTruthy()
    stubRect(newStackEl, { x: 600, y: 0, width: 200, height: 200 })

    // Move into the new stack's 'tab' zone (x: 650-750, y: 50-150) and let the
    // rAF-throttled move frame process it.
    document.dispatchEvent(new PointerEvent('pointermove', { buttons: 1, clientX: 700, clientY: 100 }))
    await flushEngine()

    const indicator = document.body.querySelector('.dk-drop-indicator') as HTMLElement
    expect(indicator.classList.contains('dk-drop-indicator--visible')).toBe(true)
    // The center ('tab') zone previews the FULL panel, so the indicator covers the
    // whole new stack (x 600, width 200, full height). Only reachable if the move frame
    // re-queried the DOM and picked up the new stack -- the stale drag-start zone set
    // (s1 previews top out at x 100, s2 at x 400) cannot produce x 600.
    expect(indicator.style.left).toBe('600px')
    expect(indicator.style.top).toBe('0px')
    expect(indicator.style.width).toBe('200px')
    expect(indicator.style.height).toBe('200px')

    renderer.unmount()
  })
})

describe('drag threshold', () => {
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

  it('a move within DRAG_THRESHOLD does not create a proxy, and the following pointerup dispatches no moveNode', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    // 3px < DRAG_THRESHOLD (5) -- jitter, not a drag.
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 3, clientY: 0 }))

    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy()
    expect(document.body.classList.contains('dk-dragging-tab')).toBe(false)

    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 3, clientY: 0 }))
    await flushEngine()

    expect(dispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'moveNode' }))

    renderer.unmount()
  })

  it('a move past DRAG_THRESHOLD creates the drag proxy', () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy() // not yet -- still at pointerdown

    // 6px > DRAG_THRESHOLD (5).
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 6, clientY: 0 }))

    expect(document.body.querySelector('.dk-drag-proxy')).toBeTruthy()
    expect(document.body.classList.contains('dk-dragging-tab')).toBe(true)

    renderer.unmount()
  })
})

describe('drop dispatches the exact zone', () => {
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

  it('drop over a valid zone dispatches moveNode with that exact source/target/position', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const stack2El = container.querySelector('[data-node-id="s2"]') as HTMLElement
    stubRect(stack2El, { x: 300, y: 0, width: 200, height: 200 })

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    expect(document.body.querySelector('.dk-drag-proxy')).toBeTruthy()

    // (310, 100) sits in s2's LEFT zone (x:[300,350], y:[0,200]), not its tab zone --
    // proves the DISPATCHED payload carries the actual resolved zone, not just "a" zone.
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 310, clientY: 100 }))
    await flushEngine()

    expect(dispatchSpy).toHaveBeenCalledWith({
      origin: 'user',
      type: 'moveNode',
      sourceId: 'c1', targetId: 's2', position: 'left',
    })
    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy()

    renderer.unmount()
  })
})

describe('RTL drop zones invert before/after vs LTR', () => {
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

  it('the same visual-left drop point resolves to "right" under RTL -- the LTR right-zone\'s logical position', async () => {
    const stubbed = { x: 300, y: 0, width: 200, height: 200 }

    // LTR control: identical setup/geometry/drop-point to "drop dispatches the exact
    // zone" above -- (310, 100) sits in s2's visual-left zone (x:[300,350]) and
    // resolves to position:'left'.
    const ltrEngine = createLayoutEngine(twoStackRowConfig)
    const ltrRenderer = createDomRenderer()
    ltrRenderer.mount(container, ltrEngine)
    const ltrDispatchSpy = vi.spyOn(ltrEngine, 'dispatch')
    const ltrTab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    stubRect(container.querySelector('[data-node-id="s2"]') as HTMLElement, stubbed)

    ltrTab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 310, clientY: 100 }))
    await flushEngine()

    expect(ltrDispatchSpy).toHaveBeenCalledWith({
      origin: 'user',
      type: 'moveNode',
      sourceId: 'c1', targetId: 's2', position: 'left',
    })
    ltrRenderer.unmount()
    container.remove()

    // RTL: fresh container/engine, the SAME visual geometry and the SAME screen drop
    // point (310, 100) -- only `direction: rtl` differs.
    container = document.createElement('div')
    document.body.appendChild(container)
    container.style.direction = 'rtl'
    const rtlEngine = createLayoutEngine(twoStackRowConfig)
    const rtlRenderer = createDomRenderer()
    rtlRenderer.mount(container, rtlEngine)
    const rtlDispatchSpy = vi.spyOn(rtlEngine, 'dispatch')
    const rtlTab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    stubRect(container.querySelector('[data-node-id="s2"]') as HTMLElement, stubbed)

    rtlTab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 310, clientY: 100 }))
    await flushEngine()

    // Under RTL, a row's DOM-before child renders on the visual RIGHT (grid items flow
    // right-to-left) -- so the same visual-left screen point must now resolve to
    // 'right' (isBefore=false, source placed AFTER target in commands.ts), the exact
    // logical position that produced the LTR *right*-zone's behavior above. Proves the
    // mapping was inverted, not merely changed to something else.
    expect(rtlDispatchSpy).toHaveBeenCalledWith({
      origin: 'user',
      type: 'moveNode',
      sourceId: 'c1', targetId: 's2', position: 'right',
    })

    rtlRenderer.unmount()
  })
})

describe('pointercancel aborts rather than drops', () => {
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

  it('pointercancel over a valid zone does NOT dispatch moveNode, and cleans up the proxy + document listeners', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const stack2El = container.querySelector('[data-node-id="s2"]') as HTMLElement
    stubRect(stack2El, { x: 300, y: 0, width: 200, height: 200 })

    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    expect(document.body.querySelector('.dk-drag-proxy')).toBeTruthy()

    const removeSpy = vi.spyOn(document, 'removeEventListener')
    // The pointer sits squarely inside s2's tab zone (x:[350,450], y:[50,150]) when
    // cancelled -- if pointercancel wrongly shared onPointerUp's dispatch path, this
    // would complete a drop. A cancelled pointer must abort instead.
    document.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, clientX: 400, clientY: 100 }))
    await flushEngine()

    expect(dispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'moveNode' }))
    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy()
    expect(document.body.classList.contains('dk-dragging-tab')).toBe(false)
    expect(removeSpy.mock.calls.map((c) => c[0])).toEqual(
      expect.arrayContaining(['pointermove', 'pointerup', 'pointercancel', 'keydown']),
    )

    renderer.unmount()
  })

  it('a normal pointerup over the same zone still drops normally (pointercancel fix must not break pointerup)', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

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

describe('renderer.unmount() mid-drag detaches document listeners', () => {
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

  it('tearing the renderer down mid-drag removes the proxy and every document/window listener the drag added', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))
    expect(document.body.querySelector('.dk-drag-proxy')).toBeTruthy()
    expect(document.body.classList.contains('dk-dragging-tab')).toBe(true)

    const docRemoveSpy = vi.spyOn(document, 'removeEventListener')
    const winRemoveSpy = vi.spyOn(window, 'removeEventListener')

    renderer.unmount()

    expect(document.body.querySelector('.dk-drag-proxy')).toBeFalsy()
    expect(document.body.classList.contains('dk-dragging-tab')).toBe(false)
    expect(docRemoveSpy.mock.calls.map((c) => c[0])).toEqual(
      expect.arrayContaining(['pointermove', 'pointerup', 'pointercancel', 'keydown']),
    )
    expect(winRemoveSpy.mock.calls.map((c) => c[0])).toContain('blur')

    // No live drag system left to react -- a further pointerup must be a total no-op.
    const dispatchSpy = vi.spyOn(engine, 'dispatch')
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 400, clientY: 100 }))
    expect(dispatchSpy).not.toHaveBeenCalled()
  })
})

describe('tab click dispatches setActivePanel', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointerup'))
    container?.remove()
  })

  it('clicking an inactive tab dispatches setActivePanel with its panelId and activates it', async () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab2 = container.querySelector('[data-tab-panel="c2"]') as HTMLElement
    expect(tab2.classList.contains('dk-tab--active')).toBe(false)

    // Real click, delegated through the tabs container's listener -- pointerdown alone
    // (as a drag start) must not be enough; this is the click path.
    tab2.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushEngine()

    expect(dispatchSpy).toHaveBeenCalledWith({
      origin: 'user',
      type: 'setActivePanel',
      stackId: 's', panelId: 'c2',
    })
    expect(tab2.classList.contains('dk-tab--active')).toBe(true)

    renderer.unmount()
  })
})

describe('tab drag uses the tab-specific body drag class', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointerup'))
    document.body.querySelectorAll('.dk-drag-proxy').forEach((el) => el.remove())
    document.body.classList.remove('dk-dragging-tab', 'dk-dragging-splitter')
    container?.remove()
  })

  it('adds dk-dragging-tab (not dk-dragging-splitter) once the drag threshold is crossed, and removes it on pointerup', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 20, clientY: 0 }))

    expect(document.body.classList.contains('dk-dragging-tab')).toBe(true)
    expect(document.body.classList.contains('dk-dragging-splitter')).toBe(false)

    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 20, clientY: 0 }))
    await flushEngine()

    expect(document.body.classList.contains('dk-dragging-tab')).toBe(false)

    renderer.unmount()
  })

  it('the iframe pointer-events shield in base.css still covers a tab drag', () => {
    // The drag shield must keep working once dk-dragging splits into two
    // classes -- assert the compiled selector text still matches the class a
    // tab drag actually sets on body.
    expect(css).toMatch(/body\.dk-dragging-tab\s+iframe[\s\S]*?\{[^}]*pointer-events:\s*none/)
  })
})
