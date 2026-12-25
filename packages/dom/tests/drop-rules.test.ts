import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutEngine, LayoutNodeConfig } from '@dockista/core'
import { dropRules } from '../src/drop-rules'
import type { DropRules } from '../src/drop-rules'
import type { DragInfo, DropTarget, FeatureContext, FeatureInstance } from '../src/feature'

const stack = (id: string, ...panels: string[]): LayoutNodeConfig => ({
  type: 'stack', id, children: panels.map((p) => ({ type: 'panel', id: p, panelType: 'x' })),
})
let engine: LayoutEngine
let feature: FeatureInstance
const event = new PointerEvent('pointermove')
const drag = (nodeId: string | null): DragInfo => ({ nodeId, x: 0, y: 0, event })

function start(rules: DropRules, root: LayoutNodeConfig): void {
  engine = createLayoutEngine({ root })
  feature = dropRules(rules)({ engine } as FeatureContext)
}
afterEach(() => engine.destroy())

describe('dropRules', () => {
  it('asks canDrag with the panels that would move', () => {
    const canDrag = vi.fn((ids: readonly string[]) => !ids.includes('b'))
    start({ canDrag }, stack('s', 'a', 'b', 'c'))
    engine.dispatch({ type: 'groupPanels', panelIds: ['b', 'c'], group: { id: 'g' } })
    expect(['a', 'g', 's', null].map((id) => feature.canDrag!(drag(id)))).toEqual([true, false, false, true])
    expect(canDrag.mock.calls).toEqual([[['a'], event], [['b', 'c'], event], [['a', 'b', 'c'], event], [[], event]])
    start({}, stack('s', 'a'))
    expect(feature.canDrag!(drag('a'))).toBe(true)
  })

  it('resolveDrop keeps, changes or forbids a target', () => {
    const target: DropTarget = { targetId: 's', position: 'left' }
    const other: DropTarget = { targetId: 's', position: 'tab' }
    const resolveDrop = vi.fn<NonNullable<DropRules['resolveDrop']>>()
    start({ resolveDrop }, stack('s', 'a'))
    expect(feature.adjustDrop!(target, drag('a'))).toBe(target)
    resolveDrop.mockReturnValue(other)
    expect(feature.adjustDrop!(target, drag('a'))).toBe(other)
    resolveDrop.mockReturnValue(null)
    expect(feature.adjustDrop!(target, drag('a'))).toBeNull()
  })

  it.each([
    ['a panel from another stack', 'x1', 4],
    ['a panel that is alone in this row', 'd', 3],
    ['something new', null, 4],
  ])('sizing equal gives %s an equal share', (_name, nodeId, count) => {
    start({ sizing: 'equal' }, { type: 'row', id: 'r', children: [stack('s1', 'a', 'x1'), stack('s2', 'b'), stack('s3', 'd')] })
    const target = feature.adjustDrop!({ targetId: 'b', position: 'right' }, drag(nodeId))!
    engine.dispatch(nodeId === null
      ? { type: 'addPanel', panel: { panelType: 'x' }, ...target }
      : { type: 'moveNode', sourceId: nodeId, ...target })
    const { root } = engine.getState()
    if (root?.type !== 'row') throw new Error('no row')
    expect(root.children).toHaveLength(count)
    expect(root.sizes[2] / root.sizes.reduce((a, b) => a + b)).toBeCloseTo(1 / count)
  })

  it('sizing equal leaves tabs, a new row and a given size alone, and half is the default', () => {
    const root: LayoutNodeConfig = { type: 'row', id: 'r', sizes: [3, 1], children: [stack('s1', 'a', 'c'), stack('s2', 'b')] }
    start({ sizing: 'equal' }, root)
    const same = (target: DropTarget): void => expect(feature.adjustDrop!(target, drag('a'))).toEqual(target)
    same({ targetId: 's2', position: 'tab' })
    same({ targetId: 's2', position: 'top' })
    same({ targetId: 'r', position: 'left', size: 0.5 })
    expect(feature.adjustDrop!({ targetId: 's2', position: 'left' }, drag('a'))).toEqual({ targetId: 's2', position: 'left', size: 2 })
    start({}, root)
    same({ targetId: 's2', position: 'left' })
  })
})
