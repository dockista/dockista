import { describe, it, expect } from 'vitest'
import { enforceInvariants } from '../src/invariants'
import type { LayoutState } from '../src/types'
import { DEFAULT_SETTINGS } from '../src/defaults'

const settings = DEFAULT_SETTINGS

describe('enforceInvariants', () => {
  it('collapses single-child row (non-root)', () => {
    const state: LayoutState = {
      root: {
        id: 'r1', type: 'row',
        children: [
          {
            id: 'r2', type: 'row',
            children: [
              { id: 's1', type: 'stack', children: [{ id: 'c1', type: 'panel', panelType: 'a', panelState: {}, title: 'A' }], activeIndex: 0 },
            ],
            sizes: [1],
          },
          { id: 's2', type: 'stack', children: [{ id: 'c2', type: 'panel', panelType: 'b', panelState: {}, title: 'B' }], activeIndex: 0 },
        ],
        sizes: [1, 1],
      },
      settings, floating: [], edges: {}, maximizedNodeId: null, focusedNodeId: null,
    }
    const result = enforceInvariants(state)
    const root = result.root as any
    expect(root.children[0].id).toBe('s1')
  })

  it('preserves single-child row at root', () => {
    const state: LayoutState = {
      root: {
        id: 'r1', type: 'row',
        children: [
          { id: 's1', type: 'stack', children: [{ id: 'c1', type: 'panel', panelType: 'a', panelState: {}, title: 'A' }], activeIndex: 0 },
        ],
        sizes: [1],
      },
      settings, floating: [], edges: {}, maximizedNodeId: null, focusedNodeId: null,
    }
    const result = enforceInvariants(state)
    expect(result.root!.type).toBe('row')
  })

  it('normalizes sizes array length to match children', () => {
    const state: LayoutState = {
      root: {
        id: 'r1', type: 'row',
        children: [
          { id: 's1', type: 'stack', children: [{ id: 'c1', type: 'panel', panelType: 'a', panelState: {}, title: 'A' }], activeIndex: 0 },
          { id: 's2', type: 'stack', children: [{ id: 'c2', type: 'panel', panelType: 'b', panelState: {}, title: 'B' }], activeIndex: 0 },
        ],
        sizes: [1, 2, 3],
      },
      settings, floating: [], edges: {}, maximizedNodeId: null, focusedNodeId: null,
    }
    const result = enforceInvariants(state)
    expect((result.root as any).sizes.length).toBe(2)
  })

  it('rejects non-component children in stacks by filtering them out', () => {
    const state: LayoutState = {
      root: {
        id: 's1', type: 'stack',
        children: [
          { id: 'c1', type: 'panel', panelType: 'a', panelState: {}, title: 'A' },
          { id: 'r1', type: 'row', children: [], sizes: [] } as any,
        ],
        activeIndex: 0,
      },
      settings, floating: [], edges: {}, maximizedNodeId: null, focusedNodeId: null,
    }
    const result = enforceInvariants(state)
    expect((result.root as any).children.length).toBe(1)
    expect((result.root as any).children[0].type).toBe('panel')
  })

  it('clamps activeIndex within bounds', () => {
    const state: LayoutState = {
      root: {
        id: 's1', type: 'stack',
        children: [{ id: 'c1', type: 'panel', panelType: 'a', panelState: {}, title: 'A' }],
        activeIndex: 5,
      },
      settings, floating: [], edges: {}, maximizedNodeId: null, focusedNodeId: null,
    }
    const result = enforceInvariants(state)
    expect((result.root as any).activeIndex).toBe(0)
  })

  it('auto-wraps a bare component child of a row into a stack', () => {
    const state: LayoutState = {
      root: {
        id: 'r1', type: 'row',
        children: [
          { id: 'c1', type: 'panel', panelType: 'a', panelState: {}, title: 'A' },
          { id: 's2', type: 'stack', children: [{ id: 'c2', type: 'panel', panelType: 'b', panelState: {}, title: 'B' }], activeIndex: 0 },
        ],
        sizes: [1, 1],
      },
      settings, floating: [], edges: {}, maximizedNodeId: null, focusedNodeId: null,
    }
    const root = enforceInvariants(state).root as any
    expect(root.children[0].type).toBe('stack')
    expect(root.children[0].children[0].id).toBe('c1')
  })

  it('drops a zero-child row container (non-root)', () => {
    const state: LayoutState = {
      root: {
        id: 'r1', type: 'row',
        children: [
          { id: 'r2', type: 'row', children: [], sizes: [] },
          { id: 's1', type: 'stack', children: [{ id: 'c1', type: 'panel', panelType: 'a', panelState: {}, title: 'A' }], activeIndex: 0 },
        ],
        sizes: [1, 1],
      },
      settings, floating: [], edges: {}, maximizedNodeId: null, focusedNodeId: null,
    }
    const root = enforceInvariants(state).root as any
    expect(root.children.length).toBe(1)
    expect(root.children[0].id).toBe('s1')
    expect(root.sizes.length).toBe(1)
  })

  it('flattens a same-orientation nested row', () => {
    const state: LayoutState = {
      root: {
        id: 'r1', type: 'row',
        children: [
          {
            id: 'r2', type: 'row',
            children: [
              { id: 's1', type: 'stack', children: [{ id: 'c1', type: 'panel', panelType: 'a', panelState: {}, title: 'A' }], activeIndex: 0 },
              { id: 's2', type: 'stack', children: [{ id: 'c2', type: 'panel', panelType: 'b', panelState: {}, title: 'B' }], activeIndex: 0 },
            ],
            sizes: [1, 1],
          },
          { id: 's3', type: 'stack', children: [{ id: 'c3', type: 'panel', panelType: 'c', panelState: {}, title: 'C' }], activeIndex: 0 },
        ],
        sizes: [2, 1],
      },
      settings, floating: [], edges: {}, maximizedNodeId: null, focusedNodeId: null,
    }
    const root = enforceInvariants(state).root as any
    expect(root.children.map((c: any) => c.id)).toEqual(['s1', 's2', 's3'])
    expect(root.sizes.length).toBe(3)
  })

  it('flattens a same-orientation nested row preserving proportions when wrapper fr !== sum(child fr)', () => {
    // Outer row sizes [1, 1]: child[0] (the wrapper) has fr 1, but its own
    // children sum to 1 + 1 = 2 — the non-degenerate case (wrapperSize !==
    // sum(grandchild fr)). Before flatten: s1 = s2 = 25% each, s3 = 50%.
    // Promoted grandchildren must be scaled by wrapperSize / sum(child fr)
    // = 1/2, so s1 = s2 = 1 * (1/2) = 0.5, while s3 keeps its fr of 1 —
    // final ratio 1 : 1 : 2, i.e. sizes [0.5, 0.5, 1].
    const state: LayoutState = {
      root: {
        id: 'r1', type: 'row',
        children: [
          {
            id: 'r2', type: 'row',
            children: [
              { id: 's1', type: 'stack', children: [{ id: 'c1', type: 'panel', panelType: 'a', panelState: {}, title: 'A' }], activeIndex: 0 },
              { id: 's2', type: 'stack', children: [{ id: 'c2', type: 'panel', panelType: 'b', panelState: {}, title: 'B' }], activeIndex: 0 },
            ],
            sizes: [1, 1],
          },
          { id: 's3', type: 'stack', children: [{ id: 'c3', type: 'panel', panelType: 'c', panelState: {}, title: 'C' }], activeIndex: 0 },
        ],
        sizes: [1, 1],
      },
      settings, floating: [], edges: {}, maximizedNodeId: null, focusedNodeId: null,
    }
    const root = enforceInvariants(state).root as any
    expect(root.children.map((c: any) => c.id)).toEqual(['s1', 's2', 's3'])
    expect(root.sizes).toEqual([0.5, 0.5, 1])
  })

  // the flatten-and-scale math above is fr-relative-weight math; a nested
  // same-orientation container carrying non-fr units must NOT be flattened into its
  // parent (would corrupt its absolute px/% sizes), and a legacy all-fr sibling
  // elsewhere in the tree must still get flattened exactly as before.
  it('does not flatten a same-orientation nested row that carries non-fr units', () => {
    const state: LayoutState = {
      root: {
        id: 'r1', type: 'row',
        children: [
          {
            id: 'r2', type: 'row',
            children: [
              { id: 's1', type: 'stack', children: [{ id: 'c1', type: 'panel', panelType: 'a', panelState: {}, title: 'A' }], activeIndex: 0 },
              { id: 's2', type: 'stack', children: [{ id: 'c2', type: 'panel', panelType: 'b', panelState: {}, title: 'B' }], activeIndex: 0 },
            ],
            sizes: [1, 100],
            units: ['fr', 'px'],
          },
          { id: 's3', type: 'stack', children: [{ id: 'c3', type: 'panel', panelType: 'c', panelState: {}, title: 'C' }], activeIndex: 0 },
        ],
        sizes: [2, 1],
      } as any,
      settings, floating: [], edges: {}, maximizedNodeId: null, focusedNodeId: null,
    }
    const root = enforceInvariants(state).root as any
    // r2 stays intact as a single child, NOT flattened into s1/s2/s3.
    expect(root.children.map((c: any) => c.id)).toEqual(['r2', 's3'])
    expect(root.children[0].sizes).toEqual([1, 100])
    expect(root.children[0].units).toEqual(['fr', 'px'])
  })

  it('preserves a row\'s own units array across an unrelated invariants pass', () => {
    const state: LayoutState = {
      root: {
        id: 'r1', type: 'row',
        children: [
          { id: 's1', type: 'stack', children: [{ id: 'c1', type: 'panel', panelType: 'a', panelState: {}, title: 'A' }], activeIndex: 0 },
          { id: 's2', type: 'stack', children: [{ id: 'c2', type: 'panel', panelType: 'b', panelState: {}, title: 'B' }], activeIndex: 0 },
        ],
        sizes: [1, 200],
        units: ['fr', 'px'],
      } as any,
      settings, floating: [], edges: {}, maximizedNodeId: null, focusedNodeId: null,
    }
    const root = enforceInvariants(state).root as any
    expect(root.sizes).toEqual([1, 200])
    expect(root.units).toEqual(['fr', 'px'])
  })
})

describe('minSizes when a nested row is flattened', () => {
  const stackNode = (id: string) => ({ id, type: 'stack' as const, children: [{ id: `p-${id}`, type: 'panel' as const, panelType: 'a', panelState: {}, title: 'A' }], activeIndex: 0 })
  const flatten = (inner: number[] | undefined, outer: number[] | undefined) => (enforceInvariants({
    root: {
      id: 'r1', type: 'row', sizes: [2, 1], minSizes: outer,
      children: [{ id: 'r2', type: 'row', children: [stackNode('s1'), stackNode('s2')], sizes: [1, 1], minSizes: inner }, stackNode('s3')],
    },
    settings, floating: [], edges: {}, maximizedNodeId: null, focusedNodeId: null,
  }).root as any).minSizes

  it('moves the inner values up with their panes', () => {
    expect(flatten([10, 20], undefined)).toEqual([10, 20, 0])
  })
  it('shares out the minimum of the nested row itself', () => {
    expect(flatten(undefined, [300, 80])).toEqual([150, 150, 80])
  })
  it('stays absent without any minimum', () => {
    expect(flatten(undefined, undefined)).toBeUndefined()
  })
  it('does the same with maximums, where 0 means none', () => {
    const maxSizes = (inner?: number[], outer?: number[]) => (enforceInvariants({
      root: {
        id: 'r1', type: 'row', sizes: [2, 1], maxSizes: outer,
        children: [{ id: 'r2', type: 'row', children: [stackNode('s1'), stackNode('s2')], sizes: [1, 1], maxSizes: inner }, stackNode('s3')],
      },
      settings, floating: [], edges: {}, maximizedNodeId: null, focusedNodeId: null,
    }).root as any).maxSizes
    expect(maxSizes([0, 20])).toEqual([0, 20, 0])
    expect(maxSizes([0, 20], [300, 80])).toEqual([150, 20, 80])
    expect(maxSizes()).toBeUndefined()
  })
})
