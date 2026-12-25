import { describe, it, expect, afterEach, vi } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig, RowNode } from '@dockista/core'
import { createDomRenderer } from '../src/renderer'
import { flushEngine, stubPanes } from './helpers'
import css from '../src/base.css?raw'

// Row [A,B,C] sizes [1,1,1], drawn 100px wide each. A pane without a minimum of its own
// keeps 32px, which is 0.32fr here.
const PANES = [100, 100, 100]
const FLOOR = 0.32

function threePaneRowConfig(minSizes?: number[]): LayoutConfig {
  return {
    root: {
      type: 'row', id: 'r1', sizes: [1, 1, 1], minSizes,
      children: [
        { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
        { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b', title: 'B' }] },
        { type: 'stack', id: 's3', children: [{ type: 'panel', id: 'c3', panelType: 'c', title: 'C' }] },
      ],
    },
  }
}

describe('splitter resize delta-clamp', () => {
  let container: HTMLElement

  afterEach(() => {
    // release the (virtual) pointer so document-level listeners from an aborted
    // drag don't leak into the next test.
    document.dispatchEvent(new PointerEvent('pointerup'))
    container?.remove()
  })

  function mount(config: LayoutConfig, panes = PANES) {
    container = document.createElement('div')
    document.body.appendChild(container)
    const engine = createLayoutEngine(config)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const rowEl = container.querySelector('.dk-row') as HTMLElement
    stubPanes(rowEl, panes)

    return { engine, renderer, rowEl }
  }

  function dragFirstSplitter(rowEl: HTMLElement, deltaPx: number): void {
    const splitter = rowEl.querySelector('.dk-splitter') as HTMLElement
    splitter.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: deltaPx, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
  }

  it('dragging the first splitter far past A\'s minimum conserves the pair sum and leaves C untouched', async () => {
    const { engine, renderer, rowEl } = mount(threePaneRowConfig())

    // 600px are far more than what A can give up.
    dragFirstSplitter(rowEl, -600)
    await flushEngine()

    const root = engine.getState().root as RowNode
    const [a, b, c] = root.sizes

    expect(c).toBeCloseTo(1, 10) // untouched sibling
    expect(a).toBeCloseTo(FLOOR, 10) // A clamped at the default floor
    expect(b).toBeCloseTo(2 - FLOOR, 10) // B absorbs EXACTLY what A gave up, not the full distance
    expect(a + b).toBeCloseTo(2, 10) // pair sum invariant
    expect(a + b + c).toBeCloseTo(3, 10) // total fr sum invariant

    renderer.unmount()
  })

  it('honors an explicit minSize (converted px->fr) instead of the default floor', async () => {
    // minSizes[0] = 60px -> 60/300 * 3fr = 0.6fr min for A.
    const { engine, renderer, rowEl } = mount(threePaneRowConfig([60]))

    dragFirstSplitter(rowEl, -600)
    await flushEngine()

    const root = engine.getState().root as RowNode
    const [a, b, c] = root.sizes

    expect(a).toBeCloseTo(0.6, 10) // clamped at minSize-derived fr, not the default
    expect(b).toBeCloseTo(1.4, 10) // B absorbs exactly what A gave up
    expect(c).toBeCloseTo(1, 10)
    expect(a + b).toBeCloseTo(2, 10)
    expect(a + b + c).toBeCloseTo(3, 10)

    renderer.unmount()
  })

  it('keeps a minimum and the drawn total when there is no room for both', async () => {
    // A needs 250 of the 300px, so B and C share the rest: 25px each, less than the 32px a
    // pane normally keeps.
    const config = threePaneRowConfig([250])
    const left = mount(config, [250, 25, 25])
    dragFirstSplitter(left.rowEl, -600)
    // Nothing to give up on either side. The sizes now say what was drawn.
    const drawn = (left.engine.getState().root as RowNode).sizes
    expect(drawn[0]).toBeCloseTo(2.5, 10)
    expect(drawn[1]).toBeCloseTo(0.25, 10)
    expect(drawn[2]).toBeCloseTo(0.25, 10)
    left.renderer.unmount()
    container.remove()

    // To the right B can still shrink a little, but not to nothing.
    const right = mount(config, [250, 25, 25])
    dragFirstSplitter(right.rowEl, 600)
    const [a, b, c] = (right.engine.getState().root as RowNode).sizes
    expect(b).toBeCloseTo((275 * 0.05) / 100, 10)
    expect(a + b).toBeCloseTo(2.75, 10)
    expect(c).toBeCloseTo(0.25, 10)
    right.renderer.unmount()
  })

  it('RTL: the same clientX drag mirrors its LTR result (A<->B swapped, C untouched)', async () => {
    // LTR control -- identical -600px drag to the "far past A's minimum" test above,
    // run again here inline so the RTL comparison below is self-contained.
    const ltr = mount(threePaneRowConfig())
    const ltrContainer = container
    dragFirstSplitter(ltr.rowEl, -600)
    await flushEngine()
    const ltrSizes = (ltr.engine.getState().root as RowNode).sizes
    expect(ltrSizes[0]).toBeCloseTo(FLOOR, 10) // A clamped at the floor
    expect(ltrSizes[1]).toBeCloseTo(2 - FLOOR, 10) // B absorbed what A gave up
    expect(ltrSizes[2]).toBeCloseTo(1, 10)
    ltr.renderer.unmount()
    ltrContainer.remove()

    // RTL: identical drag (same clientX delta), RTL container. A's DOM-before pane
    // renders on the visual RIGHT under RTL (grid items flow right-to-left), not the
    // left like LTR -- so the same leftward pointer movement now grows A and shrinks
    // B instead: the exact mirror of the LTR pair above.
    const rtl = mount(threePaneRowConfig())
    container.style.direction = 'rtl'
    dragFirstSplitter(rtl.rowEl, -600)
    await flushEngine()
    const rtlSizes = (rtl.engine.getState().root as RowNode).sizes
    expect(rtlSizes[0]).toBeCloseTo(2 - FLOOR, 10) // mirrors LTR's B
    expect(rtlSizes[1]).toBeCloseTo(FLOOR, 10) // mirrors LTR's A
    expect(rtlSizes[2]).toBeCloseTo(1, 10) // untouched sibling, same as LTR
    expect(rtlSizes[0] + rtlSizes[1]).toBeCloseTo(2, 10)

    rtl.renderer.unmount()
  })
})

// row [A(fr=1), B(fr=1), C(px=100)]: A and B are drawn 150px wide each.
const FIXED_PX = 100
const MIXED_PANES = [150, 150, FIXED_PX]

function mixedUnitsRowConfig(): LayoutConfig {
  return {
    root: {
      type: 'row', id: 'r1',
      sizes: [{ size: 1, unit: 'fr' }, { size: 1, unit: 'fr' }, { size: FIXED_PX, unit: 'px' }],
      children: [
        { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
        { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b', title: 'B' }] },
        { type: 'stack', id: 's3', children: [{ type: 'panel', id: 'c3', panelType: 'c', title: 'C' }] },
      ],
    },
  }
}

describe('splitter resize with mixed fr/px units', () => {
  let container: HTMLElement

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointerup'))
    container?.remove()
  })

  function mount(config: LayoutConfig) {
    container = document.createElement('div')
    document.body.appendChild(container)
    const engine = createLayoutEngine(config)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const rowEl = container.querySelector('.dk-row') as HTMLElement
    stubPanes(rowEl, MIXED_PANES)

    return { engine, renderer, rowEl }
  }

  function dragSplitter(rowEl: HTMLElement, splitterOrdinal: number, deltaPx: number): void {
    const splitter = rowEl.querySelectorAll('.dk-splitter')[splitterOrdinal] as HTMLElement
    splitter.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: deltaPx, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
  }

  it('a splitter between two fr items keeps their pair-sum invariant and leaves the px sibling untouched', async () => {
    const { engine, renderer, rowEl } = mount(mixedUnitsRowConfig())

    // Same -600px drag as in the all-fr test above: A(fr) is clamped at 32 of its 150px,
    // B(fr) absorbs exactly what A gave up. C is not a neighbour of this splitter -- it must
    // come out at its literal 100, untouched.
    dragSplitter(rowEl, 0, -600)
    await flushEngine()

    const root = engine.getState().root as RowNode
    const [a, b, c] = root.sizes

    expect(a).toBeCloseTo(32 / 150, 10)
    expect(b).toBeCloseTo(2 - 32 / 150, 10)
    expect(a + b).toBeCloseTo(2, 10) // pair-sum invariant among the fr items
    expect(c).toBe(100) // px sibling: literal size, byte-for-byte untouched
    expect(root.units).toEqual(['fr', 'fr', 'px'])

    renderer.unmount()
  })

  it('a splitter beside a px item moves, and each item keeps its unit', async () => {
    const { engine, renderer, rowEl } = mount(mixedUnitsRowConfig())

    // B(150px) gives 50px to C(100px). A stays 150px wide: 150 of the 250px left for A and B.
    dragSplitter(rowEl, 1, -50)

    const root = engine.getState().root as RowNode
    expect(root.sizes[0]).toBeCloseTo((150 / 250) * 2, 10)
    expect(root.sizes[1]).toBeCloseTo((100 / 250) * 2, 10)
    expect(root.sizes[2]).toBeCloseTo(150, 10)
    expect(root.units).toEqual(['fr', 'fr', 'px'])

    renderer.unmount()
  })
})

// Every splitter can move, so every one has a value. Sizes in different units cannot be
// compared, so there it comes from what is drawn.
describe('aria-valuenow follows every change', () => {
  let container: HTMLElement

  afterEach(() => container?.remove())

  function mount(config: LayoutConfig) {
    container = document.createElement('div')
    document.body.appendChild(container)
    const engine = createLayoutEngine(config)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const rowEl = container.querySelector('.dk-row') as HTMLElement
    const values = () => Array.from(rowEl.querySelectorAll('.dk-splitter')).map((el) => el.getAttribute('aria-valuenow'))
    return { engine, renderer, rowEl, values }
  }

  it('after resizeNode, for the splitters beside the changed one as well', async () => {
    const { engine, renderer, values } = mount(threePaneRowConfig())
    expect(values()).toEqual(['50', '50'])
    engine.dispatch({ type: 'resizeNode', nodeId: 'r1', sizes: [1, 3, 1] })
    await flushEngine()
    expect(values()).toEqual(['25', '75'])
    renderer.unmount()
  })

  it('from the drawn sizes beside a px item, and again when the units change', async () => {
    const { engine, renderer, rowEl, values } = mount(mixedUnitsRowConfig())
    const splitters = rowEl.querySelectorAll('.dk-splitter')
    stubPanes(rowEl, MIXED_PANES)
    engine.dispatch({ type: 'resizeNode', nodeId: 'r1', sizes: [1.5, 1.5, 100] })
    await flushEngine()
    expect(values()).toEqual(['50', '60'])
    expect(rowEl.querySelector('[aria-disabled]')).toBeNull()

    engine.dispatch({ type: 'resizeNode', nodeId: 'r1', sizes: [1, 1, { size: 3, unit: 'fr' }] })
    await flushEngine()
    expect(values()).toEqual(['50', '25'])
    expect(Array.from(rowEl.querySelectorAll('.dk-splitter'))).toEqual(Array.from(splitters))
    renderer.unmount()
  })
})

describe('splitter pointerdown guards', () => {
  let container: HTMLElement

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointerup'))
    container?.remove()
  })

  function mount(config: LayoutConfig) {
    container = document.createElement('div')
    document.body.appendChild(container)
    const engine = createLayoutEngine(config)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const rowEl = container.querySelector('.dk-row') as HTMLElement
    stubPanes(rowEl, PANES)

    return { engine, renderer, rowEl }
  }

  it('ignores a non-primary-button pointerdown: no resize dispatch, no dragging class', async () => {
    const { engine, renderer, rowEl } = mount(threePaneRowConfig())
    const splitter = rowEl.querySelector('.dk-splitter') as HTMLElement

    // Right-click (button 2) should not start a resize drag.
    splitter.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2, pointerId: 1, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: -600, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    await flushEngine()

    const root = engine.getState().root as RowNode
    expect(root.sizes).toEqual([1, 1, 1]) // untouched — no resize happened
    expect(splitter.classList.contains('dk-splitter--dragging')).toBe(false)
    expect(document.body.classList.contains('dk-dragging-splitter')).toBe(false)

    renderer.unmount()
  })

  it('sets pointer capture on primary-button pointerdown and releases it on pointerup', async () => {
    const { renderer, rowEl } = mount(threePaneRowConfig())
    const splitter = rowEl.querySelector('.dk-splitter') as HTMLElement
    const setCaptureSpy = vi.spyOn(splitter, 'setPointerCapture')
    const releaseCaptureSpy = vi.spyOn(splitter, 'releasePointerCapture')

    splitter.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 5, clientX: 0, clientY: 0 }))
    expect(setCaptureSpy).toHaveBeenCalledWith(5)

    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 5 }))
    await flushEngine()
    expect(releaseCaptureSpy).toHaveBeenCalledWith(5)

    renderer.unmount()
  })
})

describe('splitter drag uses the splitter-specific body drag class', () => {
  let container: HTMLElement

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointerup'))
    document.body.classList.remove('dk-dragging-tab', 'dk-dragging-splitter')
    container?.remove()
  })

  function mount(config: LayoutConfig) {
    container = document.createElement('div')
    document.body.appendChild(container)
    const engine = createLayoutEngine(config)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const rowEl = container.querySelector('.dk-row') as HTMLElement
    stubPanes(rowEl, PANES)

    return { engine, renderer, rowEl }
  }

  it('adds dk-dragging-splitter (not dk-dragging-tab) on pointerdown, and removes it on pointerup', async () => {
    const { renderer, rowEl } = mount(threePaneRowConfig())
    const splitter = rowEl.querySelector('.dk-splitter') as HTMLElement

    splitter.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0 }))

    expect(document.body.classList.contains('dk-dragging-splitter')).toBe(true)
    expect(document.body.classList.contains('dk-dragging-tab')).toBe(false)

    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    await flushEngine()

    expect(document.body.classList.contains('dk-dragging-splitter')).toBe(false)

    renderer.unmount()
  })

  it('the iframe pointer-events shield in base.css still covers a splitter drag', () => {
    // The drag shield must keep working once dk-dragging splits into two
    // classes -- assert the compiled selector text still matches the class a
    // splitter drag actually sets on body.
    expect(css).toMatch(/body\.dk-dragging-splitter\s+iframe[\s\S]*?\{[^}]*pointer-events:\s*none/)
  })
})

describe('one splitter drag', () => {
  let container: HTMLElement

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointerup'))
    container?.remove()
  })

  function mount() {
    container = document.createElement('div')
    document.body.appendChild(container)
    const engine = createLayoutEngine(threePaneRowConfig())
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const rowEl = container.querySelector('.dk-row') as HTMLElement
    stubPanes(rowEl, PANES)
    const splitter = rowEl.querySelector('.dk-splitter') as HTMLElement
    const sizes = () => (engine.getState().root as RowNode).sizes
    return { engine, renderer, rowEl, splitter, sizes }
  }
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
  const send = (target: EventTarget, type: string, clientX: number, pointerId = 1) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId, clientX, clientY: 0 }))

  it('is drawn in the frame that follows the pointer, not one later', async () => {
    const { renderer, rowEl, splitter } = mount()
    const before = rowEl.style.gridTemplateColumns
    send(splitter, 'pointerdown', 0)
    send(document, 'pointermove', 30)
    await frame()
    expect(rowEl.style.gridTemplateColumns).not.toBe(before)
    renderer.unmount()
  })

  it('returns to its start after it was pulled past a minimum and back', async () => {
    const { renderer, splitter, sizes } = mount()
    send(splitter, 'pointerdown', 0)
    send(document, 'pointermove', 500)
    await frame()
    expect(sizes()[1]).toBeCloseTo(FLOOR, 10)
    send(document, 'pointermove', 80)
    await frame()
    expect(sizes()[1]).toBeCloseTo(FLOOR, 10) // the pointer is still past the minimum
    send(document, 'pointermove', 0)
    send(document, 'pointerup', 0)
    expect(sizes()[0]).toBeCloseTo(1, 10)
    expect(sizes()[1]).toBeCloseTo(1, 10)
    renderer.unmount()
  })

  for (const [name, abort] of [
    ['Escape', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))],
    ['pointercancel', () => send(document, 'pointercancel', 0)],
  ] as const) {
    it(`${name} restores the sizes and ends the drag`, async () => {
      const { renderer, splitter, sizes } = mount()
      send(splitter, 'pointerdown', 0)
      send(document, 'pointermove', 30)
      await frame()
      expect(sizes()).not.toEqual([1, 1, 1])
      abort()
      expect(sizes()).toEqual([1, 1, 1])
      send(document, 'pointermove', 50)
      await frame()
      expect(sizes()).toEqual([1, 1, 1])
      expect(document.body.className).toBe('')
      renderer.unmount()
    })
  }

  it('ignores a second finger', async () => {
    const { renderer, splitter, sizes } = mount()
    send(splitter, 'pointerdown', 0, 1)
    send(document, 'pointermove', 60, 2)
    send(document, 'pointerup', 60, 2)
    await frame()
    expect(sizes()).toEqual([1, 1, 1])
    expect(splitter.classList.contains('dk-splitter--dragging')).toBe(true)
    renderer.unmount()
  })

  it('ends when the renderer is unmounted or the splitter is replaced', async () => {
    const first = mount()
    send(first.splitter, 'pointerdown', 0)
    expect(document.body.className).toContain('dk-dragging-splitter--horizontal')
    first.renderer.unmount()
    expect(document.body.className).toBe('')
    container.remove()

    const second = mount()
    send(second.splitter, 'pointerdown', 0)
    second.engine.dispatch({ type: 'removeNode', nodeId: 's3' })
    await flushEngine()
    expect(document.body.className).toBe('')
    second.renderer.unmount()
  })

  it('Home and End go to the limits, also from right to left', () => {
    for (const direction of ['ltr', 'rtl']) {
      const { renderer, splitter, sizes } = mount()
      container.style.direction = direction
      splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }))
      expect(sizes()[0]).toBeCloseTo(FLOOR, 10)
      splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }))
      expect(sizes()[1]).toBeCloseTo(FLOOR, 10)
      renderer.unmount()
      container.remove()
    }
  })
})

describe('a layout that changes while a splitter is dragged', () => {
  const stackOf = (id: string) => ({ type: 'stack' as const, id: `s-${id}`, children: [{ type: 'panel' as const, id, panelType: 't' }] })

  function startDrag() {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const engine = createLayoutEngine({ root: { type: 'row', id: 'r', children: [stackOf('a'), stackOf('b')] } })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    stubPanes(container.querySelector('.dk-row')!, [100, 100])
    const splitter = container.querySelector('.dk-splitter')!
    splitter.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0 }))
    const move = async (x: number) => {
      document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: x }))
      await flushEngine()
    }
    const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    const load = () => {
      engine.dispatch({
        type: 'loadLayout',
        config: { root: { type: 'row', id: 'r', sizes: [{ size: 250, unit: 'px' }, 1], children: [stackOf('c'), stackOf('d')] } },
      })
      engine.flush()
    }
    const sizes = () => (engine.getState().root as RowNode).sizes
    const end = () => { renderer.unmount(); container.remove() }
    return { engine, move, escape, load, sizes, end }
  }

  it('Escape does not put the old sizes into a new layout', async () => {
    const { move, escape, load, sizes, end } = startDrag()
    await move(20)
    load()
    escape()
    expect(sizes()).toEqual([250, 1])
    end()
  })

  it('moving on does not resize the new layout either', async () => {
    const { move, load, sizes, end } = startDrag()
    await move(20)
    load()
    await move(40)
    expect(sizes()).toEqual([250, 1])
    expect(document.body.classList.contains('dk-dragging-splitter')).toBe(false)
    end()
  })

  it('a new title does not end the drag', async () => {
    const { engine, move, escape, sizes, end } = startDrag()
    await move(20)
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'a', title: 'new' })
    engine.flush()
    await move(40)
    expect(sizes()[0]).toBeCloseTo(1.4, 10)
    escape()
    expect(sizes()).toEqual([1, 1])
    end()
  })
})
