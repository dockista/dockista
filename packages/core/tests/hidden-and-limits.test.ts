import { describe, expect, it } from 'vitest'
import { createLayoutEngine } from '../src/engine'
import { createRecency } from '../src/recent'
import { limitsOf, splittersShown } from '../src/tree'
import type { LayoutConfig, LayoutNode, PanelNode, RowNode, StackNode } from '../src/types'

const panel = (id: string, extra = {}) => ({ type: 'panel' as const, id, panelType: 'x', ...extra })
const stack = (id: string, children: ReturnType<typeof panel>[], extra = {}) => ({ type: 'stack' as const, id, children, ...extra })
const start = (root: LayoutConfig['root']) => createLayoutEngine({ root })
const open = (engine: ReturnType<typeof start>, id = 's') => {
  const s = engine.findNode(id) as StackNode
  return s.children[s.activeIndex].id
}

it('reopening the last tab passes over one that the app has hidden', () => {
  const engine = start(stack('s', [panel('a'), panel('b'), panel('c')]))
  createRecency(engine, { reopenLast: true })
  for (const panelId of ['b', 'c']) { engine.dispatch({ type: 'setActivePanel', stackId: 's', panelId }); engine.flush() }
  engine.dispatch({ type: 'updatePanel', nodeId: 'b', patch: { hidden: true } })
  engine.dispatch({ type: 'removeNode', nodeId: 'c' })
  expect(open(engine)).toBe('a')
  expect((engine.findNode('b') as PanelNode).hidden).toBe(true)
})

it('a panel that replaces a closed one with the same id does not count as a refused closing', async () => {
  const engine = start(stack('s', [panel('a'), panel('c')], { activeIndex: 1 }))
  createRecency(engine, { reopenLast: true })
  engine.dispatch({ type: 'removeNode', nodeId: 'c' })
  engine.dispatch({ type: 'addPanel', targetId: 's', position: 'tab', panel: panel('c'), activate: false })
  await Promise.resolve()
  expect(open(engine)).toBe('a')
})

it('a hidden panel is not the open one while another only sits in a collapsed group', () => {
  const engine = start(stack('s', [panel('a', { groupId: 'g' }), panel('b')], { groups: [{ id: 'g', title: '', collapsed: true }], activeIndex: 1 }))
  engine.dispatch({ type: 'updatePanel', nodeId: 'b', patch: { hidden: true } })
  expect(open(engine)).toBe('a')
})

it('hiding the focused panel takes the focus from it', () => {
  const engine = start(stack('s', [panel('a'), panel('b')]))
  engine.dispatch({ type: 'focusPanel', nodeId: 'b' })
  engine.dispatch({ type: 'updatePanel', nodeId: 'b', patch: { hidden: true } })
  expect(engine.getState().focusedNodeId).toBeNull()
})

it('a hidden panel beside a maximized stack does not end maximizing', () => {
  const engine = start({ type: 'row', children: [stack('s', [panel('a')]), stack('t', [panel('b')])] })
  engine.dispatch({ type: 'maximize', nodeId: 's' })
  engine.dispatch({ type: 'addPanel', targetId: 't', position: 'right', panel: panel('h', { hidden: true }) })
  expect(engine.getState().maximizedNodeId).toBe('s')
})

it('hidden panes take no part when sizes are distributed', () => {
  const engine = start({ type: 'row', id: 'r', sizes: [4, 1, 1], children: [stack('s', [panel('a')], { hidden: true }), stack('t', [panel('b')]), stack('u', [panel('c')])] })
  const before = engine.getState()
  engine.dispatch({ type: 'distributeSizes', nodeId: 'r' })
  expect(engine.getState()).toBe(before)
})

it('a window docks beside its neighbour, also when the row or column around that has dissolved', () => {
  const engine = start({ type: 'column', id: 'root', children: [
    { type: 'row', id: 'r', children: [stack('sa', [panel('a')]), { type: 'column', id: 'c', children: [stack('sb', [panel('b')]), stack('se', [panel('e')])] }] },
    stack('sf', [panel('f')]),
  ] })
  engine.dispatch({ type: 'floatNode', nodeId: 'a' })
  engine.dispatch({ type: 'dockNode', nodeId: 'a' })
  const shape = (node: LayoutNode): string => node.type === 'panel' ? node.id : node.type === 'stack' ? (node.children[0].id) : `${node.type}(${(node as RowNode).children.map(shape)})`
  expect(shape(engine.getState().root!)).toBe('column(row(a,b),e,f)')
})

it('the open sections of an accordion need the room of all of them', () => {
  const engine = start(stack('s', [panel('a', { minHeight: 200, maxHeight: 300 }), panel('b', { minHeight: 200 }), panel('c', { minHeight: 900 })], { mode: 'accordion', open: ['a', 'b'] }))
  expect(limitsOf(engine.findNode('s')!, 'height', 4)).toEqual({ min: 400, max: Infinity })
})

describe('splittersShown', () => {
  // v: visible, h: hidden, s: snapped. The result has a | in front of each child with a splitter.
  it.each([
    ['vvv', 'v|v|v'], ['vhv', 'vh|v'], ['hvv', 'hv|v'], ['vsv', 'v|sv'], ['svv', 's|v|v'], ['vvs', 'v|v|s'],
    ['vssv', 'vs|sv'], ['ssv', 'ss|v'], ['vhs', 'vh|s'], ['vshv', 'v|shv'], ['shv', 'sh|v'], ['vs', 'v|s'], ['v', 'v'],
  ])('%s', (panes, expected) => {
    const all = [...panes]
    const shown = splittersShown(all.map((p) => p !== 'v'), all.map((p) => p === 's'))
    expect(all.map((p, i) => (shown[i] ? '|' : '') + p).join('')).toBe(expected)
  })
})
