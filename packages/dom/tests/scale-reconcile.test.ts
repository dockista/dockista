import { describe, test, expect } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig, PanelNodeConfig, StackNodeConfig, ColumnNodeConfig } from '@dockista/core'
import { createDomRenderer } from '../src/renderer'
import { flushEngine, observePanels } from './helpers'

// regression guard for the persistent-content-element fix (persistent content elements,
// once-per-lifetime mount/unmount) at scale. A 2-3 panel fixture can't catch a
// reconcile bug that only shows up once the tree/child-count is large enough to
// exercise every row/column/stack branch repeatedly -- this fixture is ~100
// components deep/wide across all three container types.

const COLUMNS = 10
const STACKS_PER_COLUMN = 2
const TABS_PER_STACK = 5
const COMPONENT_COUNT = COLUMNS * STACKS_PER_COLUMN * TABS_PER_STACK // 100
/** Every panel in the fixture shares one type; the counters key off node id, not type. */
const SCALE_PANEL_TYPES = ['widget'] as const

/** Deep/wide fixture: a root row of COLUMNS columns, each column holding
 * STACKS_PER_COLUMN stacks, each stack holding TABS_PER_STACK component tabs.
 * COMPONENT_COUNT (100) components total, spanning all three container node
 * types (row/column/stack) -- wide (10 columns) and stacked (2x5 tabs each). */
function buildScaleFixture(): { config: LayoutConfig; componentIds: string[] } {
  const componentIds: string[] = []
  const columns: ColumnNodeConfig[] = []
  for (let c = 0; c < COLUMNS; c++) {
    const stacks: StackNodeConfig[] = []
    for (let s = 0; s < STACKS_PER_COLUMN; s++) {
      const comps: PanelNodeConfig[] = []
      for (let i = 0; i < TABS_PER_STACK; i++) {
        const id = `co-${c}-${s}-${i}`
        componentIds.push(id)
        comps.push({ type: 'panel', id, panelType: 'widget', title: id })
      }
      stacks.push({ type: 'stack', id: `st-${c}-${s}`, activeIndex: 0, children: comps })
    }
    columns.push({ type: 'column', id: `col-${c}`, sizes: stacks.map(() => 1), children: stacks })
  }
  return {
    config: { root: { type: 'row', id: 'root-row', sizes: columns.map(() => 1), children: columns } },
    componentIds,
  }
}

/** Mounts a fresh engine+renderer on the scale fixture with mount/unmount
 * counters keyed by component id, so a test can assert exactly how many times
 * (if any) each id got an extra callback after a later dispatch. */
function mountScaleFixture() {
  const { config, componentIds } = buildScaleFixture()
  const engine = createLayoutEngine(config)
  const renderer = createDomRenderer()
  const mountCounts = new Map<string, number>()
  const unmountCounts = new Map<string, number>()
  observePanels(renderer, SCALE_PANEL_TYPES, {
    onMount: (_el, node) => mountCounts.set(node.id, (mountCounts.get(node.id) ?? 0) + 1),
    onUnmount: (_el, node) => unmountCounts.set(node.id, (unmountCounts.get(node.id) ?? 0) + 1),
  })
  const container = document.createElement('div')
  document.body.appendChild(container)
  renderer.mount(container, engine)
  return { engine, renderer, container, componentIds, mountCounts, unmountCounts }
}

function totalCalls(counts: Map<string, number>): number {
  let total = 0
  for (const n of counts.values()) total += n
  return total
}

/** Snapshots the persistent content element for every component id, keyed by id
 * -- captured BEFORE a mutating dispatch so later tests can assert `===`
 * identity survives it (a real reuse assertion, not a tautology). */
function captureElements(container: HTMLElement, componentIds: string[]): Map<string, HTMLElement> {
  const map = new Map<string, HTMLElement>()
  for (const id of componentIds) {
    map.set(id, container.querySelector(`[data-panel-id="${id}"]`) as HTMLElement)
  }
  return map
}

describe('scale reconcile stability (100-component regression guard)', () => {
  test('mounting the fixture fires exactly one mount per component, zero unmounts', () => {
    const { container, componentIds, mountCounts, unmountCounts, renderer } = mountScaleFixture()
    expect(componentIds).toHaveLength(COMPONENT_COUNT)
    expect(container.querySelectorAll('.dk-content')).toHaveLength(COMPONENT_COUNT)
    expect(totalCalls(mountCounts)).toBe(COMPONENT_COUNT)
    expect(totalCalls(unmountCounts)).toBe(0)
    for (const id of componentIds) expect(mountCounts.get(id)).toBe(1)
    renderer.unmount()
  })

  test('resizeNode at scale fires zero additional mount/unmount and reuses every content element', async () => {
    const { engine, container, componentIds, mountCounts, unmountCounts, renderer } = mountScaleFixture()
    const elementsBefore = captureElements(container, componentIds)
    const mountTotalBefore = totalCalls(mountCounts)

    // Resize the root row: shrink the first column, grow the last -- a pure
    // resize, no structural change (same child ids, same order, same tabs).
    const newSizes = Array.from({ length: COLUMNS }, (_, i) => (i === 0 ? 0.5 : i === COLUMNS - 1 ? 1.5 : 1))
    engine.dispatch({ type: 'resizeNode', nodeId: 'root-row', sizes: newSizes })
    await flushEngine()

    // ZERO additional mount/unmount callbacks -- content is reused, not recreated.
    expect(totalCalls(mountCounts)).toBe(mountTotalBefore)
    expect(totalCalls(unmountCounts)).toBe(0)

    // Every content element is the SAME instance as before the resize.
    for (const id of componentIds) {
      expect(container.querySelector(`[data-panel-id="${id}"]`)).toBe(elementsBefore.get(id))
    }
    expect(container.querySelectorAll('.dk-content')).toHaveLength(COMPONENT_COUNT)

    renderer.unmount()
  })

  test('setActivePanel at scale fires zero spurious mount/unmount and reuses every content element', async () => {
    const { engine, container, componentIds, mountCounts, unmountCounts, renderer } = mountScaleFixture()
    const elementsBefore = captureElements(container, componentIds)
    const mountTotalBefore = totalCalls(mountCounts)

    // Switch the active tab in one stack (st-0-0: co-0-0-0 .. co-0-0-4).
    engine.dispatch({ type: 'setActivePanel', stackId: 'st-0-0', panelId: 'co-0-0-3' })
    await flushEngine()

    expect(totalCalls(mountCounts)).toBe(mountTotalBefore)
    expect(totalCalls(unmountCounts)).toBe(0)
    for (const id of componentIds) {
      expect(container.querySelector(`[data-panel-id="${id}"]`)).toBe(elementsBefore.get(id))
    }
    expect(container.querySelectorAll('.dk-content')).toHaveLength(COMPONENT_COUNT)

    // Sanity: the switch actually took effect -- not a vacuous no-op assertion.
    expect((elementsBefore.get('co-0-0-3') as HTMLElement).hidden).toBe(false)
    expect((elementsBefore.get('co-0-0-0') as HTMLElement).hidden).toBe(true)

    renderer.unmount()
  })

  test('moveNode at scale reparents the same element with no mount/unmount for the moved component', async () => {
    const { engine, container, componentIds, mountCounts, unmountCounts, renderer } = mountScaleFixture()
    const elementsBefore = captureElements(container, componentIds)
    const mountTotalBefore = totalCalls(mountCounts)
    const movedId = 'co-0-0-0'
    const movedEl = elementsBefore.get(movedId)!

    // Move a component from stack st-0-0 into a distant stack st-9-1 (opposite
    // corner of the fixture) as a new tab -- reparents across the whole tree.
    engine.dispatch({ type: 'moveNode', sourceId: movedId, targetId: 'st-9-1', position: 'tab' })
    await flushEngine()

    // No mount/unmount at all -- the tree still has 100 live components, just one
    // reparented -- the guarantee (moveNode reuses, never remounts).
    expect(totalCalls(mountCounts)).toBe(mountTotalBefore)
    expect(totalCalls(unmountCounts)).toBe(0)
    expect(unmountCounts.get(movedId)).toBeUndefined()

    // The moved component's element is the SAME instance, now living under its
    // new stack.
    const movedAfter = container.querySelector(`[data-panel-id="${movedId}"]`) as HTMLElement
    expect(movedAfter).toBe(movedEl)
    expect(movedAfter.closest('.dk-stack')?.getAttribute('data-node-id')).toBe('st-9-1')

    // Every OTHER component's element is untouched too.
    for (const id of componentIds) {
      if (id === movedId) continue
      expect(container.querySelector(`[data-panel-id="${id}"]`)).toBe(elementsBefore.get(id))
    }
    expect(container.querySelectorAll('.dk-content')).toHaveLength(COMPONENT_COUNT)

    renderer.unmount()
  })
})
