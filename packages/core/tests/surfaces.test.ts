import { beforeEach, describe, expect, it } from 'vitest'
import { createLayoutEngine, deserialize, repairLayout, serialize } from '../src'
import type { LayoutCommand, LayoutConfig, LayoutEngine, PanelNode, RowNode, StackNode } from '../src'

const panel = (id: string, more = {}) => ({ type: 'panel' as const, id, panelType: 'x', title: id, ...more })
const layout: LayoutConfig = {
  root: {
    type: 'row', id: 'row', sizes: [1, 1],
    children: [
      { type: 'stack', id: 'left', children: [panel('a'), panel('b')] },
      { type: 'stack', id: 'right', children: [panel('c'), panel('d')] },
    ],
  },
}

let engine: LayoutEngine
const run = (...commands: LayoutCommand[]) => commands.forEach((c) => engine.dispatch(c))
const state = () => engine.getState()
const stackOf = (panelId: string) => engine.getParent(panelId) as StackNode
const tabs = (stack: StackNode) => stack.children.map((c) => c.id)
const floats = () => state().floating.map((g) => (g.root.type === 'stack' ? tabs(g.root) : g.root.type))
const reload = () => expect(serialize(deserialize(JSON.parse(JSON.stringify(serialize(state())))))).toEqual(serialize(state()))

beforeEach(() => { engine = createLayoutEngine(layout) })

describe('floating groups', () => {
  it('takes a tab or a whole stack out and docks it back without losing its state', () => {
    const before = engine.findNode('c')
    run({ type: 'floatNode', nodeId: 'c', bounds: { x: 10, y: 20, width: 300, height: 200 } })
    expect(floats()).toEqual([['c']])
    expect(state().floating[0]).toMatchObject({ x: 10, y: 20, width: 300, height: 200 })
    expect(tabs(engine.findNode('right') as StackNode)).toEqual(['d'])
    expect(engine.findNode('c')).toBe(before)
    run({ type: 'floatNode', nodeId: 'left' })
    expect(state().root).toMatchObject({ children: [{ id: 'right' }] })
    reload()
    run({ type: 'moveNode', sourceId: 'c', targetId: 'right', position: 'tab', index: 0 })
    expect(floats()).toEqual([['a', 'b']])
    expect(tabs(stackOf('c'))).toEqual(['c', 'd'])
  })

  it('splits, resizes and changes panels inside a floating group', () => {
    run({ type: 'floatNode', nodeId: 'c' }, { type: 'moveNode', sourceId: 'd', targetId: 'c', position: 'right' })
    const row = state().floating[0].root
    expect(row).toMatchObject({ type: 'row', children: [{ children: [{ id: 'c' }] }, { children: [{ id: 'd' }] }] })
    run({ type: 'resizeNode', nodeId: row.id, sizes: [3, 1] }, { type: 'setPanelTitle', nodeId: 'd', title: 'D' })
    expect(state().floating[0].root).toMatchObject({ sizes: [3, 1] })
    expect(engine.findNode('d')).toMatchObject({ title: 'D' })
    run({ type: 'removeNode', nodeId: 'c' })
    expect(floats()).toEqual([['d']])
    run({ type: 'removeNode', nodeId: 'd' })
    expect(state().floating).toEqual([])
  })

  it('keeps the stacking order, and moves and closes a group by its id', () => {
    run({ type: 'floatNode', nodeId: 'a' }, { type: 'floatNode', nodeId: 'c' })
    const [first] = state().floating
    run({ type: 'bringToFront', nodeId: 'a' })
    expect(floats()).toEqual([['c'], ['a']])
    run({ type: 'setFloatingBounds', groupId: first.id, bounds: { x: 5, width: NaN } })
    expect(state().floating[1]).toMatchObject({ x: 5, y: 40, width: 400 })
    const same = state()
    run({ type: 'setFloatingBounds', groupId: first.id, bounds: { x: 5 } }, { type: 'bringToFront', nodeId: first.id })
    expect(state()).toBe(same)
    run({ type: 'removeNode', nodeId: first.id })
    expect(floats()).toEqual([['c']])
  })

  it('refuses a panel that must not float and closing a protected one', () => {
    run({ type: 'updatePanel', nodeId: 'a', patch: { floatable: false } })
    const same = state()
    run({ type: 'floatNode', nodeId: 'a' }, { type: 'floatNode', nodeId: 'left' })
    expect(state()).toBe(same)
    run({ type: 'floatNode', nodeId: 'c' }, { type: 'updatePanel', nodeId: 'c', patch: { closable: false } })
    run({ type: 'removeNode', nodeId: state().floating[0].id })
    expect(floats()).toEqual([['c']])
  })

  it('can float everything and dock into the empty layout again', () => {
    run({ type: 'floatNode', nodeId: 'row' })
    expect(state().root).toBeNull()
    expect(floats()).toEqual(['row'])
    run({ type: 'moveNode', sourceId: 'd', targetId: 'none', position: 'tab' })
    expect(tabs(state().root as StackNode)).toEqual(['d'])
    const only = state()
    run({ type: 'moveNode', sourceId: 'd', targetId: 'none', position: 'left' })
    expect(state()).toBe(only)
    run({ type: 'removeNode', nodeId: 'd' })
    run({ type: 'addPanel', targetId: 'none', position: 'tab', panel: { id: 'n', panelType: 'x' } })
    run({ type: 'moveNode', sourceId: 'a', targetId: 'n', position: 'left' })
    expect(state().root).toMatchObject({ type: 'row' })
    reload()
  })
})

describe('docking back', () => {
  it('returns a tab to its index and a whole stack to its place and size', () => {
    run({ type: 'resizeNode', nodeId: 'row', sizes: [3, 1] })
    run({ type: 'floatNode', nodeId: 'a' }, { type: 'floatNode', nodeId: 'right' })
    run({ type: 'dockNode', nodeId: 'a' })
    expect(tabs(stackOf('a'))).toEqual(['a', 'b'])
    run({ type: 'dockNode', nodeId: state().floating[0].id })
    const { children, sizes } = state().root as RowNode
    expect(children.map((c) => c.id)).toEqual(['left', 'right'])
    expect(sizes[0] / sizes[1]).toBeCloseTo(3)
    expect(state().floating).toEqual([])
  })

  describe('sizes', () => {
    const three = (sizes: number[], more = {}, last = {}) => {
      engine = createLayoutEngine({
        root: { type: 'row', id: 'row', sizes, ...more, children: ['x', 'y', 'z'].map((id) => ({ type: 'stack', id, children: [panel(`p${id}`)], ...(id === 'z' ? last : {}) })) },
      })
    }
    const row = () => state().root as RowNode
    const order = () => row().children.map((c) => (c as StackNode).children[0].id).join()

    it('come back, and only one neighbour lends its space', () => {
      three([2, 1, 5])
      run({ type: 'floatNode', nodeId: 'y' })
      expect(row().sizes).toEqual([3, 5])
      reload()
      run({ type: 'dockNode', nodeId: 'y' })
      expect(row().sizes).toEqual([2, 1, 5])

      three([2, 1, 5], { minSizes: [0, 80, 0], maxSizes: [0, 300, 0] }, { fill: true })
      run({ type: 'floatNode', nodeId: 'py' })
      expect(row()).toMatchObject({ sizes: [2, 6], minSizes: [0, 0], maxSizes: [0, 0] })
      run({ type: 'dockNode', nodeId: 'py' })
      expect(row()).toMatchObject({ sizes: [2, 1, 5], minSizes: [0, 80, 0], maxSizes: [0, 300, 0] })
    })

    it('come back in any order when several nodes were floating', () => {
      three([2, 1, 5])
      run({ type: 'floatNode', nodeId: 'y' }, { type: 'floatNode', nodeId: 'z' })
      expect(row().sizes).toEqual([8])
      run({ type: 'dockNode', nodeId: 'y' })
      expect(row().sizes).toEqual([7, 1])
      run({ type: 'dockNode', nodeId: 'z' })
      expect(row().children.map((c, i) => [c.id, row().sizes[i]]).sort()).toEqual([['x', 2], ['y', 1], ['z', 5]])
    })

    it('share what the neighbour has when it has become smaller', () => {
      three([1, 3, 4])
      run({ type: 'floatNode', nodeId: 'y' }, { type: 'resizeNode', nodeId: 'row', sizes: [2, 6] }, { type: 'dockNode', nodeId: 'y' })
      expect(row().sizes).toEqual([0.5, 1.5, 6])
      expect(order()).toBe('px,py,pz')
    })

    it('have the old ratio in a new column, if the old one is gone', () => {
      three([1, 1, 1])
      run({ type: 'moveNode', sourceId: 'z', targetId: 'y', position: 'bottom' })
      const column = () => row().children[1] as RowNode
      run({ type: 'resizeNode', nodeId: column().id, sizes: [0.2, 0.3] }, { type: 'floatNode', nodeId: 'z' })
      expect(order()).toBe('px,py')
      run({ type: 'dockNode', nodeId: 'z' })
      expect(column()).toMatchObject({ type: 'column', children: [{ id: 'y' }, { id: 'z' }] })
      expect(column().sizes[1] / column().sizes[0]).toBeCloseTo(1.5)
    })
  })

  it('goes to the right of the layout if its old neighbour is gone or floats, too', () => {
    run({ type: 'floatNode', nodeId: 'left' }, { type: 'floatNode', nodeId: 'c' }, { type: 'floatNode', nodeId: 'right' })
    expect(state().root).toBeNull()
    run({ type: 'dockNode', nodeId: 'c' })
    expect(tabs(state().root as StackNode)).toEqual(['c'])
    run({ type: 'dockNode', nodeId: 'a' })
    expect(state().root).toMatchObject({ type: 'row', children: [{ children: [{ id: 'c' }] }, { id: 'left' }] })
    reload()
  })

  it('keeps an anchor with its number and drops it with a new one', () => {
    run({ type: 'floatNode', nodeId: 'a', bounds: { x: 20, anchorX: 'right', y: 10 } })
    const { id } = state().floating[0]
    run({ type: 'setFloatingBounds', groupId: id, bounds: { width: 250 } })
    expect(state().floating[0]).toMatchObject({ x: 20, anchorX: 'right', width: 250 })
    reload()
    run({ type: 'setFloatingBounds', groupId: id, bounds: { x: 30 } })
    expect(state().floating[0].anchorX).toBeUndefined()
  })
})

describe('adding and moving', () => {
  it('can leave the open tab open, wherever the new one goes', () => {
    run({ type: 'addPanel', targetId: 'left', position: 'tab', index: 0, activate: false, panel: { id: 'n', panelType: 'x' } })
    expect(tabs(stackOf('a'))).toEqual(['n', 'a', 'b'])
    expect(stackOf('a').children[stackOf('a').activeIndex].id).toBe('a')
    run({ type: 'moveNode', sourceId: 'c', targetId: 'left', position: 'tab', activate: false })
    expect(stackOf('a').children[stackOf('a').activeIndex].id).toBe('a')
  })

  it('gives a new or moved pane the size it asks for', () => {
    run({ type: 'addPanel', targetId: 'left', position: 'left', size: { size: 200, unit: 'px' }, panel: { id: 'n', panelType: 'x' } })
    expect(state().root).toMatchObject({ sizes: [200, 1, 1], units: ['px', 'fr', 'fr'] })
    run({ type: 'moveNode', sourceId: 'c', targetId: 'right', position: 'right', size: { size: 90, unit: 'px' } })
    expect(state().root).toMatchObject({ sizes: [200, 1, 1, 90] })
  })

  it('ends maximizing when something opens behind the maximized stack, and only then', () => {
    run({ type: 'maximize', nodeId: 'left' })
    run({ type: 'addPanel', targetId: 'right', position: 'tab', activate: false, panel: { id: 'n', panelType: 'x' } })
    run({ type: 'setActivePanel', stackId: 'left', panelId: 'b' }, { type: 'floatNode', nodeId: 'd' })
    run({ type: 'addPanel', targetId: 'd', position: 'tab', panel: { id: 'm', panelType: 'x' } })
    expect(state().maximizedNodeId).toBe('left')
    run({ type: 'setActivePanel', stackId: 'right', panelId: 'n' })
    expect(state().maximizedNodeId).toBeNull()
  })
})

describe('edge areas', () => {
  it('appears with its first panel and disappears with its last', () => {
    run({ type: 'moveToEdge', nodeId: 'a', edge: 'left', size: 180 })
    expect(state().edges.left).toMatchObject({ size: 180, collapsed: false })
    run({ type: 'moveToEdge', nodeId: 'right', edge: 'left' })
    expect(tabs(state().edges.left!.stack)).toEqual(['a', 'c', 'd'])
    reload()
    run({ type: 'moveNode', sourceId: state().edges.left!.stack.id, targetId: 'left', position: 'right' })
    expect(state().edges).toEqual({})
    expect(tabs(stackOf('a'))).toEqual(['a', 'c', 'd'])
  })

  it('stays if it is meant to, also when its whole stack is dragged out', () => {
    run({ type: 'setEdge', edge: 'bottom', area: { size: 200 } }, { type: 'moveToEdge', nodeId: 'a', edge: 'bottom' })
    const area = state().edges.bottom!.stack.id
    run({ type: 'moveNode', sourceId: area, targetId: 'right', position: 'bottom' })
    expect(tabs(state().edges.bottom!.stack)).toEqual([])
    expect(stackOf('a')).not.toHaveProperty('keepEmpty', true)
    run({ type: 'removeNode', nodeId: 'a' })
    expect(engine.getParent('c')).toMatchObject({ id: 'right' })
    reload()
  })

  it('never splits: a drop on any side becomes a tab, and a row is refused', () => {
    run({ type: 'moveToEdge', nodeId: 'a', edge: 'right' })
    const { id } = state().edges.right!.stack
    run({ type: 'moveNode', sourceId: 'c', targetId: id, position: 'left' })
    expect(tabs(state().edges.right!.stack)).toEqual(['a', 'c'])
    const same = state()
    run({ type: 'splitNode', nodeId: id, into: 'row', ratio: 0.5 }, { type: 'maximize', nodeId: id })
    run({ type: 'moveNode', sourceId: 'row', targetId: id, position: 'tab' })
    expect(state()).toBe(same)
  })

  it('collapses, changes size within reason, and is only removed if nothing in it is protected', () => {
    run({ type: 'moveToEdge', nodeId: 'a', edge: 'top' })
    run({ type: 'setEdge', edge: 'top', area: { collapsed: true, autoHide: true } })
    run({ type: 'setEdge', edge: 'top', area: { size: -5 } })
    expect(state().edges.top).toMatchObject({ size: 240, collapsed: true, autoHide: true })
    run({ type: 'updatePanel', nodeId: 'a', patch: { closable: false } }, { type: 'setEdge', edge: 'top', area: null })
    expect(state().edges.top).toBeDefined()
    run({ type: 'updatePanel', nodeId: 'a', patch: { closable: undefined } }, { type: 'setEdge', edge: 'top', area: null })
    expect(state().edges).toEqual({})
  })
})

describe('pinned tabs and tab groups', () => {
  const four: LayoutConfig = { root: { type: 'stack', id: 's', activeIndex: 2, children: ['a', 'b', 'c', 'd'].map((id) => panel(id)) } }
  const s = () => engine.findNode('s') as StackNode
  const active = () => s().children[s().activeIndex].id
  beforeEach(() => { engine = createLayoutEngine(four) })

  it('keeps pinned tabs in front, whatever is inserted where, and the same tab active', () => {
    run({ type: 'updatePanel', nodeId: 'd', patch: { pinned: true } })
    expect(tabs(s())).toEqual(['d', 'a', 'b', 'c'])
    expect(active()).toBe('c')
    run({ type: 'moveNode', sourceId: 'b', targetId: 's', position: 'tab', index: 0 })
    expect(tabs(s())).toEqual(['d', 'b', 'a', 'c'])
    expect(active()).toBe('b')
    reload()
  })

  it('keeps a group together, moves it as a whole and drops it when it is empty', () => {
    run({ type: 'groupPanels', panelIds: ['a', 'c'], group: { id: 'g', title: 'G', color: 'blue', data: { n: [1] } } })
    expect(tabs(s())).toEqual(['a', 'c', 'b', 'd'])
    run({ type: 'moveNode', sourceId: 'g', targetId: 's', position: 'tab' })
    expect(tabs(s())).toEqual(['b', 'd', 'a', 'c'])
    run({ type: 'moveNode', sourceId: 'g', targetId: 's', position: 'right' })
    expect(tabs(s())).toEqual(['b', 'd'])
    expect(s().groups).toBeUndefined()
    expect(stackOf('a')).toMatchObject({ groups: [{ id: 'g', title: 'G', color: 'blue' }] })
    reload()
    run({ type: 'removeNode', nodeId: 'g' })
    expect(engine.findNode('a')).toBeUndefined()
  })

  it('lets a tab join a group between its tabs and leave it by moving away', () => {
    run({ type: 'groupPanels', panelIds: ['a', 'b'], group: { id: 'g' } })
    run({ type: 'moveNode', sourceId: 'd', targetId: 's', position: 'tab', index: 1 })
    expect(tabs(s())).toEqual(['a', 'd', 'b', 'c'])
    expect(engine.findNode('d')).toMatchObject({ groupId: 'g' })
    run({ type: 'moveNode', sourceId: 'a', targetId: 's', position: 'tab' })
    expect(tabs(s())).toEqual(['d', 'b', 'c', 'a'])
    expect((engine.findNode('a') as PanelNode).groupId).toBeUndefined()
    // Within the group it stays a member, also at its end.
    run({ type: 'moveNode', sourceId: 'd', targetId: 's', position: 'tab', index: 1 })
    expect(tabs(s())).toEqual(['b', 'd', 'c', 'a'])
    expect(engine.findNode('d')).toMatchObject({ groupId: 'g' })
  })

  it('never hides the active tab in a collapsed group', () => {
    run({ type: 'groupPanels', panelIds: ['b', 'c'], group: { id: 'g' } })
    run({ type: 'updateStack', nodeId: 's', patch: { groups: [{ id: 'g', title: '', collapsed: true }] } })
    expect(active()).toBe('d')
    run({ type: 'setActivePanel', stackId: 's', panelId: 'b' })
    expect(active()).toBe('b')
    expect(s().groups).toEqual([{ id: 'g', title: '' }])
  })

  it('keeps a collapsed group collapsed when it moves, and opens it for a panel that joins', () => {
    const g = { id: 'g', title: '', collapsed: true }
    run({ type: 'groupPanels', panelIds: ['b', 'c'], group: g })
    expect(active()).toBe('d')
    run({ type: 'moveNode', sourceId: 'd', targetId: 's', position: 'right' }, { type: 'moveNode', sourceId: 'g', targetId: 'd', position: 'tab' })
    const right = () => stackOf('d')
    expect(right()).toMatchObject({ activeIndex: 0, groups: [g] })
    run({ type: 'addPanel', targetId: 'd', position: 'tab', index: 2, panel: { id: 'n', panelType: 'x' } })
    expect(tabs(right())).toEqual(['d', 'b', 'n', 'c'])
    expect(right().activeIndex).toBe(2)
    expect(right().groups![0].collapsed).toBeUndefined()
  })
})

describe('options', () => {
  it('drops unknown values and keeps the rest', () => {
    const { root } = deserialize({ root: { type: 'stack', id: 's', locked: 'maybe' as never, header: 'left', children: [panel('a', { pinned: 'yes', icon: 'star', foo: 1 })] } })
    expect(root).toEqual({ id: 's', type: 'stack', activeIndex: 0, header: 'left', children: [{ id: 'a', type: 'panel', panelType: 'x', title: 'a', panelState: {}, icon: 'star' }] })
  })

  it('changes settings and reports nothing when they stay the same', () => {
    run({ type: 'setSettings', settings: { locked: true } })
    expect(state().settings).toMatchObject({ locked: true, showHeaders: true })
    const same = state()
    run({ type: 'setSettings', settings: { locked: true } }, { type: 'updateStack', nodeId: 'left', patch: { locked: undefined } })
    expect(state()).toBe(same)
  })

  it('keeps an empty stack that is meant to stay, and rescues what it can from a damaged file', () => {
    run({ type: 'updateStack', nodeId: 'left', patch: { keepEmpty: true } }, { type: 'removeNode', nodeId: 'a' }, { type: 'removeNode', nodeId: 'b' })
    expect(engine.findNode('left')).toMatchObject({ children: [] })
    const damaged = { ...serialize(state()), floating: [{ x: 1 }, { root: { type: 'stack', children: [panel('f')] } }], edges: { left: { stack: { type: 'row' } } } }
    const { config, problems } = repairLayout(damaged)
    expect(problems).toHaveLength(2)
    expect(config.floating).toHaveLength(1)
    expect(() => deserialize(damaged as never)).toThrow()
  })
})
