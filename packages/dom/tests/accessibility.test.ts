import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createDomRenderer } from '../src/renderer'
import { applyTabA11y } from '../src/accessibility'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig, RowNode, StackNode } from '@dockista/core'
import { flushEngine, stubPanes } from './helpers'

describe('accessibility', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  it('tabs container has role=tablist', () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', children: [{ type: 'panel', panelType: 'a', title: 'A' }] },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    expect(container.querySelector('.dk-tabs')?.getAttribute('role')).toBe('tablist')
    renderer.unmount()
  })

  it('each tab has role=tab and aria-selected', () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', children: [
        { type: 'panel', panelType: 'a', title: 'A' },
        { type: 'panel', panelType: 'b', title: 'B' },
      ]},
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const tabs = container.querySelectorAll('.dk-tab')
    expect(tabs[0].getAttribute('role')).toBe('tab')
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')
    expect(tabs[1].getAttribute('aria-selected')).toBe('false')
    renderer.unmount()
  })

  it('content area has role=tabpanel', () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', children: [{ type: 'panel', panelType: 'a', title: 'A' }] },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    expect(container.querySelector('.dk-content')?.getAttribute('role')).toBe('tabpanel')
    renderer.unmount()
  })

  it('splitter has role=separator and aria-orientation', () => {
    const engine = createLayoutEngine({
      root: { type: 'row', children: [
        { type: 'stack', children: [{ type: 'panel', panelType: 'a' }] },
        { type: 'stack', children: [{ type: 'panel', panelType: 'b' }] },
      ], sizes: [1, 1] },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const splitter = container.querySelector('.dk-splitter')
    expect(splitter?.getAttribute('role')).toBe('separator')
    // The line between two columns is vertical.
    expect(splitter?.getAttribute('aria-orientation')).toBe('vertical')
    renderer.unmount()
  })

  // role=separator that is focusable SHOULD expose value semantics
  // (aria-valuemin/max/now) and a label, or a screen reader announces bare "separator".
  it('splitter exposes aria-valuemin/valuemax/aria-label and an initial aria-valuenow on mount', () => {
    const engine = createLayoutEngine({
      root: { type: 'row', children: [
        { type: 'stack', children: [{ type: 'panel', panelType: 'a' }] },
        { type: 'stack', children: [{ type: 'panel', panelType: 'b' }] },
      ], sizes: [1, 1] },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const splitter = container.querySelector('.dk-splitter') as HTMLElement
    expect(splitter.getAttribute('aria-valuemin')).toBe('0')
    expect(splitter.getAttribute('aria-valuemax')).toBe('100')
    expect(splitter.getAttribute('aria-label')).toBeTruthy()
    expect(splitter.getAttribute('aria-valuenow')).toBe('50') // equal [1,1] split
    renderer.unmount()
  })

  it('aria-valuenow reflects the preceding pane percentage after a keyboard-driven resize', async () => {
    const engine = createLayoutEngine({
      root: { type: 'row', id: 'r1', sizes: [1, 1], children: [
        { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] },
        { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b' }] },
      ] },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const rowEl = container.querySelector('.dk-row') as HTMLElement
    stubPanes(rowEl, [150, 150])

    const splitter = container.querySelector('.dk-splitter') as HTMLElement
    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await flushEngine()

    // step = 0.01 * totalFr(2) = 0.02 -> newSizes = [1.02, 0.98] -> round(1.02/2*100) = 51
    expect(splitter.getAttribute('aria-valuenow')).toBe('51')

    renderer.unmount()
  })

  it('aria-valuenow reflects the preceding pane percentage after a pointer-driven resize', async () => {
    const engine = createLayoutEngine({
      root: { type: 'row', id: 'r1', sizes: [1, 1], children: [
        { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] },
        { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b' }] },
      ] },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const rowEl = container.querySelector('.dk-row') as HTMLElement
    stubPanes(rowEl, [150, 150])

    const splitter = container.querySelector('.dk-splitter') as HTMLElement
    splitter.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 30, clientY: 0 }))
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    await flushEngine()

    // frDelta = (30/300)*2 = 0.2fr -> newSizes = [1.2, 0.8] -> round(1.2/2*100) = 60
    expect(splitter.getAttribute('aria-valuenow')).toBe('60')

    renderer.unmount()
  })
})

// keyboard users could navigate/activate tabs and close them
//, but relocating a panel to another stack was pointer-only (drag-system.ts).
// Ctrl+Arrow on a focused tab now dispatches the SAME moveNode command a drag-drop onto
// the adjacent stack's tab strip would, so the moved component keeps its id.
describe('Ctrl+Arrow moves a focused tab to the adjacent stack', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  const rowOfTwoStacksConfig: LayoutConfig = {
    root: {
      type: 'row', id: 'root', sizes: [1, 1],
      children: [
        { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
        { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b', title: 'B' }] },
      ],
    },
  }

  it('Ctrl+ArrowRight dispatches moveNode into the next sibling stack, and the component keeps its id', async () => {
    const engine = createLayoutEngine(rowOfTwoStacksConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.focus()
    tab1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', ctrlKey: true, bubbles: true }))

    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'moveNode', sourceId: 'c1', targetId: 's2', position: 'tab' }),
    )

    await flushEngine()

    // s1 had only c1, so it became empty and was pruned from the tree by the move —
    // the row collapses to its one surviving stack, s2, now holding both components.
    // c1 kept its SAME id: it didn't get recreated as a new node.
    const root = engine.getState().root as RowNode
    expect(root.children.length).toBe(1)
    const s2 = root.children[0] as StackNode
    expect(s2.id).toBe('s2')
    expect(s2.children.map((c) => c.id)).toEqual(['c2', 'c1'])

    renderer.unmount()
  })

  it('Ctrl+ArrowRight on the LAST stack (no adjacent sibling) is a no-op: no moveNode dispatched', () => {
    const engine = createLayoutEngine(rowOfTwoStacksConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab2 = container.querySelector('[data-tab-panel="c2"]') as HTMLElement
    tab2.focus()
    tab2.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', ctrlKey: true, bubbles: true }))

    expect(dispatchSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'moveNode' }),
    )
    // Still exactly one tab in each stack — nothing crashed or split.
    expect(container.querySelectorAll('[data-tab-panel]').length).toBe(2)

    renderer.unmount()
  })

  it('plain ArrowRight (no Ctrl) still only navigates tabs — never dispatches moveNode', async () => {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'a', title: 'A' },
          { type: 'panel', id: 'c2', panelType: 'b', title: 'B' },
        ],
      },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.focus()
    tab1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await flushEngine()

    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'setActivePanel' }),
    )
    expect(dispatchSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'moveNode' }),
    )

    renderer.unmount()
  })
})

// the tab close control and the maximize/restore control were plain
// unfocusable <span>s with no role/aria-label — keyboard/screen-reader users could not
// close or maximize/restore a panel. Both are now real <button type="button">s.
describe('tab controls are real buttons with aria-labels', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  it('the close control is a <button type="button"> with an aria-label naming the tab, but no tab stop of its own', () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', children: [{ type: 'panel', panelType: 'a', title: 'Alpha' }] },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const closeBtn = container.querySelector('.dk-tab__close') as HTMLButtonElement
    expect(closeBtn.tagName).toBe('BUTTON')
    expect(closeBtn.getAttribute('type')).toBe('button')
    // Delete on the tab closes it as well.
    expect(closeBtn.getAttribute('tabindex')).toBe('-1')
    expect(closeBtn.getAttribute('aria-label')).toContain('Alpha')

    renderer.unmount()
  })

  it('the maximize control is a tabbable <button> with aria-label="Maximize", flipping to "Restore" once maximized', async () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const maxBtn = container.querySelector('.dk-controls button') as HTMLButtonElement
    expect(maxBtn.tagName).toBe('BUTTON')
    expect(maxBtn.getAttribute('type')).toBe('button')
    expect(maxBtn.getAttribute('tabindex')).not.toBe('-1')
    expect(maxBtn.getAttribute('aria-label')).toBe('Maximize')

    engine.dispatch({ type: 'maximize', nodeId: 's1' })
    await flushEngine()

    expect(maxBtn.getAttribute('aria-label')).toBe('Restore')

    renderer.unmount()
  })
})

// applyTabA11y's id fallback used to concatenate the FULL panelId
// (`dk-panel-<id>`) onto `dk-tab-`, producing `dk-tab-dk-panel-<id>` — never matching
// the renderer's actual tab id (`dk-tab-<id>`, set explicitly in renderer.ts). Fixed
// to strip the `dk-panel-` prefix so the fallback agrees with the renderer.
describe('applyTabA11y id fallback produces dk-tab-<id>', () => {
  it('a tab with no pre-set id gets dk-tab-<id>, not dk-tab-dk-panel-<id>', () => {
    const tab = document.createElement('div')
    applyTabA11y(tab, 'dk-panel-x', true)
    expect(tab.id).toBe('dk-tab-x')
  })

  it('does not override an id the caller already set', () => {
    const tab = document.createElement('div')
    tab.id = 'custom-id'
    applyTabA11y(tab, 'dk-panel-x', true)
    expect(tab.id).toBe('custom-id')
  })
})

// tab keyboard nav (Arrow/Enter from 2.4, Delete from 6.1, Ctrl+Arrow from
// 6.3) lacked Home/End. Home jumps focus+activation to the FIRST tab, End to the
// LAST — same focus()+onActivate flow the Arrow keys already use.
describe('Home/End keyboard nav jumps to first/last tab', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  const threeTabConfig: LayoutConfig = {
    root: {
      type: 'stack', id: 's1',
      children: [
        { type: 'panel', id: 'c1', panelType: 'a', title: 'A' },
        { type: 'panel', id: 'c2', panelType: 'b', title: 'B' },
        { type: 'panel', id: 'c3', panelType: 'c', title: 'C' },
      ],
    },
  }

  it('Home focuses and activates the first tab from a middle tab', async () => {
    const engine = createLayoutEngine(threeTabConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab2 = container.querySelector('[data-tab-panel="c2"]') as HTMLElement
    tab2.focus()
    tab2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
    await flushEngine()

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    expect(document.activeElement).toBe(tab1)
    expect(tab1.getAttribute('aria-selected')).toBe('true')

    renderer.unmount()
  })

  it('End focuses and activates the last tab from the first tab', async () => {
    const engine = createLayoutEngine(threeTabConfig)
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.focus()
    tab1.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    await flushEngine()

    const tab3 = container.querySelector('[data-tab-panel="c3"]') as HTMLElement
    expect(document.activeElement).toBe(tab3)
    expect(tab3.getAttribute('aria-selected')).toBe('true')

    renderer.unmount()
  })
})

// Delete/Backspace on a focused tab must close it — through the SAME
// path the mouse close-button click uses, so closable and the canClose veto
// are honored exactly as they are for a click (no raw removeNode dispatch here).
describe('Delete key closes a focused tab via the shared close path', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  it('Delete on a focused closable tab dispatches removeNode for that component', () => {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'a', title: 'A' },
          { type: 'panel', id: 'c2', panelType: 'b', title: 'B' },
        ],
      },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.focus()
    tab1.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))

    expect(dispatchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'removeNode', nodeId: 'c1' }),
    )

    renderer.unmount()
  })

  it('Delete on a focused NON-closable tab does not dispatch removeNode', () => {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'a', title: 'A', closable: false },
          { type: 'panel', id: 'c2', panelType: 'b', title: 'B' },
        ],
      },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.focus()
    tab1.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))

    expect(dispatchSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'removeNode' }),
    )
    expect(container.querySelector('[data-tab-panel="c1"]')).toBeTruthy()

    renderer.unmount()
  })

  it('Delete honors a canClose veto the same way the close button does', () => {
    const canClose = vi.fn(() => false)
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'a', title: 'A' },
          { type: 'panel', id: 'c2', panelType: 'b', title: 'B' },
        ],
      },
    })
    const renderer = createDomRenderer({ canClose })
    renderer.mount(container, engine)

    const tab1 = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
    tab1.focus()
    tab1.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))

    expect(canClose).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-tab-panel="c1"]')).toBeTruthy()

    renderer.unmount()
  })
})
