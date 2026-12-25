import { describe, it, expect, test } from 'vitest'
import { findNode, getPath, generateId, collectIds, isHidden, limitsOf, removeNode, getParent } from '../src/tree'
import type { LayoutNode } from '../src/types'

const tree: LayoutNode = {
  id: 'root', type: 'row',
  children: [
    { id: 'stack1', type: 'stack', children: [
      { id: 'comp1', type: 'panel', panelType: 'chart', panelState: {}, title: 'Chart' },
      { id: 'comp2', type: 'panel', panelType: 'table', panelState: {}, title: 'Table' },
    ], activeIndex: 0 },
    { id: 'stack2', type: 'stack', children: [
      { id: 'comp3', type: 'panel', panelType: 'log', panelState: {}, title: 'Log' },
    ], activeIndex: 0 },
  ],
  sizes: [1, 1],
}

describe('findNode', () => {
  it('finds root node', () => { expect(findNode(tree, 'root')?.id).toBe('root') })
  it('finds deeply nested node', () => { expect(findNode(tree, 'comp2')?.id).toBe('comp2') })
  it('returns undefined for missing id', () => { expect(findNode(tree, 'nope')).toBeUndefined() })
})

describe('getPath', () => {
  it('returns path from root to node', () => { expect(getPath(tree, 'comp2')).toEqual(['root', 'stack1', 'comp2']) })
  it('returns empty array for missing id', () => { expect(getPath(tree, 'nope')).toEqual([]) })
})

describe('getParent', () => {
  it('finds the immediate parent of a deeply nested node', () => {
    expect(getParent(tree, 'comp2')?.id).toBe('stack1')
  })

  it('returns null for the root node', () => {
    expect(getParent(tree, 'root')).toBeNull()
  })

  it('returns null for a missing id', () => {
    expect(getParent(tree, 'nope')).toBeNull()
  })

  it('finds a top-level child parent', () => {
    expect(getParent(tree, 'stack2')?.id).toBe('root')
  })
})

describe('collectIds', () => {
  it('collects all ids in tree', () => {
    const ids = collectIds(tree)
    expect(ids).toEqual(new Set(['root', 'stack1', 'stack2', 'comp1', 'comp2', 'comp3']))
  })
})

describe('generateId', () => {
  it('returns a string', () => { expect(typeof generateId()).toBe('string') })
  it('returns unique values', () => { expect(generateId()).not.toBe(generateId()) })
})

test('removeNode before active tab keeps the same tab active', () => {
  const stack = { id: 's', type: 'stack', activeIndex: 1, children: [
    { id: 'a', type: 'panel', panelType: 'x', panelState: {}, title: 'A' },
    { id: 'b', type: 'panel', panelType: 'x', panelState: {}, title: 'B' },
    { id: 'c', type: 'panel', panelType: 'x', panelState: {}, title: 'C' },
  ] } as any
  const r = removeNode(stack, 'a') as any
  expect(r.children[r.activeIndex].id).toBe('b') // not c
})

test('removeNode realigns minSizes with survivors', () => {
  const row = { id: 'r', type: 'row', sizes: [1,1,1], minSizes: [100,200,300], children: [
    { id:'a', type:'stack', activeIndex:0, children:[] },
    { id:'b', type:'stack', activeIndex:0, children:[] },
    { id:'c', type:'stack', activeIndex:0, children:[] },
  ] } as any
  const r = removeNode(row, 'a') as any
  expect(r.minSizes).toEqual([200, 300])
})

describe('the space of a node that leaves', () => {
  const stack = (id: string, more = {}) => ({ id, type: 'stack', activeIndex: 0, children: [], ...more })
  const a = stack('a'), b = stack('b'), c = stack('c'), d = stack('d')
  const without = (id: string, sizes: number[], children: object[], units?: string[]) => {
    const { sizes: left, units: unitsLeft } = removeNode({ id: 'r', type: 'row', sizes, units, children } as any, id) as any
    return units ? left.map((s: number, i: number) => `${s}${unitsLeft[i]}`) : left
  }

  it('goes to the neighbour before it, else to the one after it', () => {
    expect(without('c', [1, 3, 2, 5], [a, b, c, d])).toEqual([1, 5, 5])
    expect(without('a', [1, 3, 2, 5], [a, b, c, d])).toEqual([4, 2, 5])
  })

  it('goes to the main area, wherever that is', () => {
    expect(without('b', [1, 3, 2, 5], [a, b, c, stack('d', { fill: true })])).toEqual([1, 2, 8])
    const column = { id: 'col', type: 'column', sizes: [1, 1], children: [c, stack('d', { fill: true })] }
    expect(without('b', [1, 3, 2], [a, b, column])).toEqual([1, 5])
  })

  it('never changes a px or % size', () => {
    expect(without('c', [1, 200, 2, 30], [a, stack('b', { fill: true }), c, d], ['fr', 'px', 'fr', '%'])).toEqual(['3fr', '200px', '30%'])
    expect(without('b', [1, 200, 2], [a, b, c], ['fr', 'px', 'fr'])).toEqual(['1fr', '2fr'])
    expect(without('a', [1, 200], [a, b], ['fr', 'px'])).toEqual(['200px'])
  })

  it('is neither given to a hidden node nor left by one, so nothing else jumps', () => {
    const hidden = stack('b', { hidden: true })
    expect(without('c', [1, 3, 2, 5], [a, hidden, c, d])).toEqual([3, 3, 5])
    expect(without('b', [1, 3, 2, 5], [a, hidden, c, d])).toEqual([1, 2, 5])
  })
})

describe('limits and hidden nodes', () => {
  const panel = (more = {}) => ({ id: 'p', type: 'panel', panelType: 'x', panelState: {}, title: '', ...more })
  const stack = (...children: object[]) => ({ id: 's', type: 'stack', activeIndex: 0, children })
  const box = (type: string, children: object[], more = {}) => ({ id: 'b', type, children, sizes: children.map(() => 1), ...more })
  const limits = (node: object, axis: 'width' | 'height' = 'width') => {
    const { min, max } = limitsOf(node as LayoutNode, axis, 5)
    return [min, max]
  }
  const hidden = stack(panel({ hidden: true, minWidth: 900 }))
  const narrow = stack(panel({ minWidth: 100, maxWidth: 400 }), panel({ minWidth: 150 }), panel({ maxWidth: 300 }))

  it('a node is hidden if it is, or if everything in it is', () => {
    const seen = [stack(), stack(panel(), panel({ hidden: true })), hidden, { ...stack(panel()), hidden: true }, box('row', [hidden, hidden]), box('row', [hidden, stack()])]
    expect(seen.map((node) => isHidden(node as LayoutNode))).toEqual([false, false, true, true, true, false])
  })

  it('a stack takes the strictest limits of its tabs, and the maximum is never below the minimum', () => {
    expect(limits(narrow)).toEqual([150, 300])
    expect(limits(narrow, 'height')).toEqual([0, Infinity])
    expect(limits(stack(panel({ minWidth: 500, maxWidth: 200 })))).toEqual([500, 500])
    expect(limits(stack())).toEqual([0, Infinity])
  })

  it('a row adds up what is visible with its splitters, and combines it with its own limits', () => {
    expect(limits(box('row', [narrow, hidden, narrow]))).toEqual([305, 605])
    expect(limits(box('row', [narrow, stack(panel())], { minSizes: [200, 50], maxSizes: [250, 0] }))).toEqual([255, Infinity])
    expect(limits(box('row', [narrow, stack(panel())], { minSizes: [200, 50], maxSizes: [250, 80] }))).toEqual([255, 335])
  })

  it('across its direction the strictest child counts, and not the sizes of its tracks', () => {
    expect(limits(box('column', [narrow, stack(panel({ minWidth: 200, maxWidth: 900 }))], { minSizes: [700, 0], maxSizes: [10, 0] }))).toEqual([200, 300])
  })
})
