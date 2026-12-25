import { describe, test, expect, beforeEach, afterEach } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig, StackNode } from '@dockista/core'
import { createDomRenderer } from '../src/renderer'
import { flushEngine } from './helpers'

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

const twoStackRowConfig: LayoutConfig = {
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

describe('keyboard tab navigation survives activation', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  // Regression guard: before in-place header patching, the
  // FIRST ArrowRight worked (tab wasn't rebuilt yet) but the second failed because
  // the first activation's header rebuild destroyed the tab that .focus() had just
  // been called on. Tab switches patch in place, so this should
  // already pass — kept here as the regression test for that behavior.
  test('ArrowRight advances activeIndex and keeps DOM focus on the newly active tab across repeated presses', async () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.focus()
    expect(document.activeElement).toBe(tab1)

    tab1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await flushEngine()

    const tab2 = container.querySelector('[data-tab-panel="c2"]') as HTMLElement
    expect(tab2.classList.contains('dk-tab--active')).toBe(true)
    expect(document.activeElement).toBe(tab2) // first press: passed even pre-2.3
    expect((engine.getState().root as StackNode).activeIndex).toBe(1)

    tab2.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await flushEngine()

    expect(tab1.classList.contains('dk-tab--active')).toBe(true)
    expect(document.activeElement).toBe(tab1) // second press: this is the regression
    expect(document.activeElement).not.toBe(document.body)
    expect((engine.getState().root as StackNode).activeIndex).toBe(0)

    renderer.unmount()
  })
})

describe('click focuses splitter/tabs', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    // pointerdown handlers register document-level pointermove/pointerup listeners;
    // release the (virtual) button so they don't leak into the next test.
    document.dispatchEvent(new PointerEvent('pointerup'))
  })

  test('pointerdown on a splitter focuses it', () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const splitter = container.querySelector('.dk-splitter') as HTMLElement
    expect(document.activeElement).not.toBe(splitter)

    splitter.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0 }))

    expect(document.activeElement).toBe(splitter)

    renderer.unmount()
  })

  test('pointerdown on a tab focuses it', () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    expect(document.activeElement).not.toBe(tab)

    tab.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0 }))

    expect(document.activeElement).toBe(tab)

    renderer.unmount()
  })
})

// focus model — pointerdown on a panel/tab
// dispatches focusPanel, and the renderer reflects it as .dk-focused on the
// containing stack and .dk-tab--focused on the tab.
describe('focus model', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    document.dispatchEvent(new PointerEvent('pointerup'))
  })

  test('pointerdown on a tab dispatches focusPanel for that tab', async () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab2 = container.querySelector('[data-tab-panel="c2"]') as HTMLElement
    tab2.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0 }))
    await flushEngine()

    expect(engine.getState().focusedNodeId).toBe('c2')

    renderer.unmount()
  })

  test('pointerdown on panel content dispatches focusPanel for that panel', async () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const content = container.querySelector('[data-panel-id="c1"]') as HTMLElement
    content.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0 }))
    await flushEngine()

    expect(engine.getState().focusedNodeId).toBe('c1')

    renderer.unmount()
  })

  test('applies .dk-focused to the stack containing the focused component, and removes it from others', async () => {
    const engine = createLayoutEngine(twoStackRowConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    engine.dispatch({ type: 'focusPanel', nodeId: 'c1' })
    await flushEngine()

    const s1 = container.querySelector('[data-node-id="s1"]') as HTMLElement
    const s2 = container.querySelector('[data-node-id="s2"]') as HTMLElement
    expect(s1.classList.contains('dk-focused')).toBe(true)
    expect(s2.classList.contains('dk-focused')).toBe(false)

    engine.dispatch({ type: 'focusPanel', nodeId: 'c2' })
    await flushEngine()

    expect(s1.classList.contains('dk-focused')).toBe(false)
    expect(s2.classList.contains('dk-focused')).toBe(true)

    renderer.unmount()
  })

  test('applies .dk-tab--focused to the focused component tab, and removes it from others', async () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    engine.dispatch({ type: 'focusPanel', nodeId: 'c1' })
    await flushEngine()

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const tab2 = container.querySelector('[data-tab-panel="c2"]') as HTMLElement
    expect(tab1.classList.contains('dk-tab--focused')).toBe(true)
    expect(tab2.classList.contains('dk-tab--focused')).toBe(false)

    engine.dispatch({ type: 'focusPanel', nodeId: 'c2' })
    await flushEngine()

    expect(tab1.classList.contains('dk-tab--focused')).toBe(false)
    expect(tab2.classList.contains('dk-tab--focused')).toBe(true)

    renderer.unmount()
  })

  // A focus-only change must not force a full header rebuild (childIds are
  // unchanged) — it patches .dk-tab--focused in place, so tab element identity
  // (and the drag system attached to it) survives.
  test('focus change patches .dk-tab--focused in place without rebuilding the header', async () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1Before = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    const headerBefore = tab1Before.closest('.dk-header')

    engine.dispatch({ type: 'focusPanel', nodeId: 'c1' })
    await flushEngine()

    const tab1After = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    expect(tab1After).toBe(tab1Before)
    expect(tab1After.closest('.dk-header')).toBe(headerBefore)
    expect(tab1After.classList.contains('dk-tab--focused')).toBe(true)

    renderer.unmount()
  })
})

describe('focus restoration after a full header rebuild', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  test('closing the focused tab moves focus to the new active tab, not body', async () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.focus()
    expect(document.activeElement).toBe(tab1)

    // childIds changes (c1 removed) -> full header rebuild, old tab1 element destroyed.
    engine.dispatch({ type: 'removeNode', nodeId: 'c1' })
    await flushEngine()

    const tab2 = container.querySelector('[data-tab-panel="c2"]') as HTMLElement
    expect(tab2).toBeTruthy()
    expect(document.activeElement).toBe(tab2)
    expect(document.activeElement).not.toBe(document.body)

    renderer.unmount()
  })

  test('a header rebuild does not steal focus when it was outside this stack', async () => {
    const engine = createLayoutEngine(twoTabStackConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const outside = document.createElement('button')
    document.body.appendChild(outside)
    outside.focus()
    expect(document.activeElement).toBe(outside)

    // childIds changes (c3 added) -> full header rebuild, but focus was never in
    // this stack's header, so it must not be redirected onto the new tab.
    engine.dispatch({
      type: 'addPanel',
      targetId: 's', position: 'tab', panel: { panelType: 'c', title: 'C' },
    })
    await flushEngine()

    expect(document.activeElement).toBe(outside)

    renderer.unmount()
    outside.remove()
  })
})
