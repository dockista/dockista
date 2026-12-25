import { describe, it, expect } from 'vitest'
import { deserialize, serialize } from '@dockista/core'
import type { LayoutConfig, LayoutNode, LayoutNodeConfig, LayoutState, SizeSpec, StackNode } from '@dockista/core'
import { findIn, findNode } from '@dockista/core/internal'
import { detach, dock, locate, panelIds, scratchTree } from '../src/location'
import type { Location, Tree } from '../src/location'

const panel = (id: string) => ({ type: 'panel' as const, id, panelType: 'text' })
const stack = (...ids: string[]): LayoutNodeConfig => ({ type: 'stack', id: `s-${ids[0]}`, children: ids.map(panel) })
const row = (id: string, sizes: (number | SizeSpec)[], ...children: LayoutNodeConfig[]): LayoutNodeConfig => ({ type: 'row', id, sizes, children })
const column = (id: string, sizes: (number | SizeSpec)[], ...children: LayoutNodeConfig[]): LayoutNodeConfig => ({ type: 'column', id, sizes, children })
const px = (size: number): SizeSpec => ({ size, unit: 'px' })

/** Structure, sizes and minimum sizes. Leaves out the ids of rows and columns and the active
 * tab, which differ after a panel was away. */
function shape(node: LayoutNode | null): string {
  if (!node) return 'empty'
  if (node.type === 'panel') return node.id
  if (node.type === 'stack') return `${node.id}{${node.children.map(shape).join()}}`
  const isFr = (i: number) => (node.units?.[i] ?? 'fr') === 'fr'
  const total = node.sizes.reduce((sum, s, i) => sum + (isFr(i) ? s : 0), 0)
  return `${node.type}(${node.children.map((c, i) => {
    const size = isFr(i) ? `${((node.sizes[i] / total) * 100).toFixed(2)}%` : `${node.sizes[i]}${node.units![i]}`
    return `${shape(c)}:${size}`
  }).join()})`
}

/** Pops nodes out of a layout and docks them back, as the popout manager does. */
function desk(root: LayoutNodeConfig) {
  const tree = scratchTree(deserialize({ root }))
  const out = new Map<string, { location: Location; config: LayoutConfig }>()
  const full = (): LayoutState => {
    const copy = scratchTree(tree.getState())
    for (const { location, config } of out.values()) dock(copy, location, config)
    return copy.getState()
  }
  return {
    tree,
    out,
    full,
    pop(id: string) {
      const node = findNode(tree.getState().root!, id)!
      const content: LayoutNode = node.type === 'panel' ? { id: `w-${id}`, type: 'stack', children: [node], activeIndex: 0 } : node
      const location = JSON.parse(JSON.stringify(locate(full(), id))) as Location
      const config = serialize({ ...tree.getState(), root: content })
      detach(tree, location, id)
      out.set(id, { location, config })
    },
    dock(id: string) {
      const { location, config } = out.get(id)!
      out.delete(id)
      dock(tree, location, config)
    },
    shape: () => shape(tree.getState().root),
  }
}

describe('docking back', () => {
  it.each([
    ['a stack between two others keeps all sizes', row('r', [3, 1, 2], stack('a'), stack('b'), stack('c')), ['b'], ['b']],
    ['fixed sizes stay with their stack', row('r', [px(240), 1, px(300)], stack('a'), stack('b'), stack('c')), ['a'], ['a']],
    ['one of two in a column, which disappears', row('r', [2, 1], stack('a'), column('col', [3, 1], stack('b'), stack('c'))), ['b'], ['b']],
    ['a fixed size in a column that disappears', row('r', [2, 1], stack('a'), column('col', [px(120), 1], stack('b'), stack('c'))), ['c'], ['c']],
    ['next to a row that was merged into the outer one', row('r', [1, 3], stack('a'), column('col', [2, 1], stack('b'), row('in', [1, 2], stack('c'), stack('d')))), ['b'], ['b']],
    ['neighbours in the order they left', row('r', [3, 1, 2], stack('a'), stack('b'), stack('c')), ['a', 'b'], ['a', 'b']],
    ['neighbours, the last one first', row('r', [3, 1, 2], stack('a'), stack('b'), stack('c')), ['b', 'c'], ['b', 'c']],
    ['everything', row('r', [3, 1], stack('a'), stack('b')), ['a', 'b'], ['a', 'b']],
    ['tabs in the order they left', row('r', [1, 1], stack('a', 'b', 'c'), stack('d')), ['a', 'b'], ['a', 'b']],
    ['all tabs of a stack', row('r', [1, 1], stack('a', 'b'), stack('d')), ['b', 'a'], ['b', 'a']],
    ['a whole column', row('r', [2, 1], stack('a'), column('col', [px(120), 1], stack('b'), stack('c', 'd'))), ['c'], ['c']],
  ])('%s', (_name, root, pops, docks) => {
    const d = desk(root)
    const before = d.shape()
    for (const id of pops) d.pop(id)
    expect(shape(d.full().root)).toBe(before)
    for (const id of docks) d.dock(id)
    expect(d.shape()).toBe(before)
  })

  it('restores the minimum sizes', () => {
    const d = desk({ type: 'row', id: 'r', minSizes: [100, 200, 0], sizes: [1, 1, 1], children: [stack('a'), stack('b'), stack('c')] })
    d.pop('b')
    d.dock('b')
    expect(d.tree.getState().root).toMatchObject({ minSizes: [100, 200, 0] })
  })

  it('keeps the size the user has given the rest in the meantime', () => {
    const d = desk(row('r', [2, 1], stack('a'), column('col', [1, 1], stack('b'), stack('c'))))
    d.pop('b')
    d.tree.dispatch({ type: 'resizeNode', nodeId: 'r', sizes: [1, 3] })
    d.dock('b')
    expect(d.shape()).toBe('row(s-a{a}:25.00%,column(s-b{b}:50.00%,s-c{c}:50.00%):75.00%)')
  })

  it('leaves out a panel that is in the layout already', () => {
    const d = desk(row('r', [1, 1], stack('a', 'b'), stack('c')))
    d.pop('s-a')
    d.tree.dispatch({ type: 'addPanel', targetId: 's-c', position: 'tab', panel: { id: 'a', panelType: 'text' } })
    d.dock('s-a')
    expect(d.shape()).toBe('row(s-a{b}:50.00%,s-c{c,a}:50.00%)')
  })

  it('finds a place when nothing around it is left', () => {
    const d = desk(row('r', [1, 1], stack('a'), stack('b')))
    d.pop('a')
    d.tree.dispatch({ type: 'loadLayout', config: { root: stack('x') } })
    d.dock('a')
    expect(d.shape()).toBe('s-x{x,a}')
  })

  it('restores any layout, in whatever order its panels leave and return', { timeout: 60_000 }, () => {
    for (let seed = 1; seed <= 100; seed++) {
      let state = seed * 7919
      const random = (n: number): number => {
        state = (state * 1103515245 + 12345) % 2147483648
        return Math.floor((state / 2147483648) * n)
      }
      const ids: string[] = []
      const newStack = (): LayoutNodeConfig => {
        const own = Array.from({ length: 1 + (random(3) === 0 ? random(3) : 0) }, (_, i) => `p${ids.length + i}`)
        ids.push(...own)
        return stack(...own)
      }
      const build = (type: 'row' | 'column', depth: number): LayoutNodeConfig => {
        const children = Array.from({ length: 2 + random(2) }, () =>
          (depth > 0 && random(2) === 0 ? build(type === 'row' ? 'column' : 'row', depth - 1) : newStack()))
        const sizes = children.map(() => (random(4) === 0 ? px(100 + 10 * random(9)) : 1 + random(5)))
        return { type, id: `${type}-${ids.length}-${depth}`, sizes, children }
      }
      const d = desk(build(random(2) ? 'row' : 'column', 3))
      const before = d.shape()
      const steps: string[] = []
      const check = (actual: string): void => expect(actual, `seed ${seed}: ${steps.join(', ')}`).toBe(before)
      for (let i = 0; i < 14; i++) {
        const id = ids[random(ids.length)]
        steps.push(`${d.out.has(id) ? 'dock' : 'pop'} ${id}`)
        if (d.out.has(id)) d.dock(id)
        else d.pop(id)
        check(shape(d.full().root))
      }
      for (const id of [...d.out.keys()].sort(() => random(3) - 1)) {
        steps.push(`dock ${id}`)
        d.dock(id)
      }
      check(d.shape())
    }
  })
})

describe('nodes outside of the main layout', () => {
  const panel = (id: string) => ({ type: 'panel' as const, id, panelType: 'x' })
  const load = () => scratchTree(deserialize({
    root: { type: 'stack', id: 's', children: [panel('a')] },
    floating: [{ id: 'f', root: { type: 'stack', id: 'w', children: [panel('b'), panel('c')] }, x: 10, y: 20, width: 300, height: 200 }],
    edges: { left: { stack: { type: 'stack', id: 'e', children: [panel('d')] }, size: 180 } },
  }))
  const takeOut = (tree: Tree, id: string) => {
    const location = locate(tree.getState(), id)
    const config = serialize({ ...tree.getState(), root: findIn(tree.getState(), id)!, floating: [], edges: {} })
    detach(tree, location, id)
    return () => dock(tree, JSON.parse(JSON.stringify(location)) as Location, config)
  }
  const ids = (node?: { children?: readonly { id: string }[] }) => node?.children?.map((c) => c.id)

  it('a tab goes back to its place in its window', () => {
    const tree = load()
    const back = takeOut(tree, 'b')
    expect(ids(tree.getState().floating[0].root as StackNode)).toEqual(['c'])
    back()
    expect(ids(tree.getState().floating[0].root as StackNode)).toEqual(['b', 'c'])
  })

  it('a window that is gone comes back with its position', () => {
    const tree = load()
    const back = takeOut(tree, 'w')
    expect(tree.getState().floating).toHaveLength(0)
    back()
    expect(tree.getState().floating[0]).toMatchObject({ x: 10, y: 20, width: 300, height: 200 })
    expect(ids(tree.getState().floating[0].root as StackNode)).toEqual(['b', 'c'])
    expect(panelIds(serialize(tree.getState()).root)).toEqual(['a'])
  })

  it('a panel goes back to its area at the rim, also when that has closed', () => {
    const tree = load()
    const back = takeOut(tree, 'd')
    expect(tree.getState().edges.left).toBeUndefined()
    back()
    expect(ids(tree.getState().edges.left!.stack)).toEqual(['d'])
    expect(panelIds(serialize(tree.getState()).root)).toEqual(['a'])
  })
})
