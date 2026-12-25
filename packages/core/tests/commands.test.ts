import { describe, it, expect, test, vi } from 'vitest'
import { applyCommand } from '../src/commands'
import { deserialize, serialize } from '../src/serialization'
import { createLayoutEngine } from '../src/engine'
import type { LayoutCommand, LayoutState } from '../src/types'

function twoStackConfig() {
  return {
    root: {
      type: 'row' as const, id: 'r1',
      children: [
        { type: 'stack' as const, id: 's1', children: [
          { type: 'panel' as const, id: 'c1', panelType: 'chart', title: 'Chart' },
        ]},
        { type: 'stack' as const, id: 's2', children: [
          { type: 'panel' as const, id: 'c2', panelType: 'table', title: 'Table' },
        ]},
      ],
      sizes: [1, 1],
    },
  }
}

function makeState(): LayoutState {
  return deserialize({
    root: {
      type: 'row', id: 'r1',
      children: [
        { type: 'stack', id: 's1', children: [
          { type: 'panel', id: 'c1', panelType: 'chart', title: 'Chart' },
          { type: 'panel', id: 'c2', panelType: 'table', title: 'Table' },
        ]},
        { type: 'stack', id: 's2', children: [
          { type: 'panel', id: 'c3', panelType: 'log', title: 'Log' },
        ]},
      ],
      sizes: [1, 1],
    },
  })
}

describe('setActivePanel', () => {
  it('changes active tab by panelId', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'setActivePanel', stackId: 's1', panelId: 'c2' })
    const stack = next.root as any
    expect(stack.children[0].activeIndex).toBe(1)
  })

  it('is a no-op when panelId does not belong to the stack', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'setActivePanel', stackId: 's1', panelId: 'nope' })
    expect(next).toBe(state)
  })

  // setting the already-active panelId must not produce a new state reference —
  // the engine uses `next === state` to decide whether to notify subscribers.
  it('returns the identical state reference when panelId is already active', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'setActivePanel', stackId: 's1', panelId: 'c1' })
    expect(next).toBe(state)
  })

  // setActivePanel must resolve panelId against the CURRENT children, not a
  // stale render-time snapshot. Removing an earlier tab shifts everyone after it —
  // id-addressing must still land on the right tab regardless of its new position.
  it('resolves panelId against the current children, not a stale index', () => {
    const state = deserialize({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'a', title: 'A' },
          { type: 'panel', id: 'c2', panelType: 'b', title: 'B' },
          { type: 'panel', id: 'c3', panelType: 'c', title: 'C' },
        ],
        activeIndex: 0,
      },
    })
    // Remove c1 first — c3's position shifts from index 2 to index 1.
    const afterRemove = applyCommand(state, { type: 'removeNode', nodeId: 'c1' })
    const next = applyCommand(afterRemove, { type: 'setActivePanel', stackId: 's1', panelId: 'c3' })
    const stack = next.root as any
    expect(stack.activeIndex).toBe(1) // c3's CURRENT index, not its stale index 2
  })
})

describe('removeNode', () => {
  it('removes a component from a stack', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'removeNode', nodeId: 'c1' })
    const stack = (next.root as any).children[0]
    expect(stack.children.length).toBe(1)
    expect(stack.children[0].id).toBe('c2')
  })

  it('returns unchanged state for nonexistent id', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'removeNode', nodeId: 'nope' })
    expect(next).toBe(state)
  })

  // mirrors the maximizedNodeId clearing below — removing the focused
  // node must not leave focusedNodeId pointing at a node that no longer exists.
  it('clears focusedNodeId when the focused node is removed', () => {
    const state = applyCommand(makeState(), { type: 'focusPanel', nodeId: 'c1' })
    expect(state.focusedNodeId).toBe('c1')
    const next = applyCommand(state, { type: 'removeNode', nodeId: 'c1' })
    expect(next.focusedNodeId).toBeNull()
  })

  it('leaves focusedNodeId untouched when an unrelated node is removed', () => {
    const state = applyCommand(makeState(), { type: 'focusPanel', nodeId: 'c1' })
    const next = applyCommand(state, { type: 'removeNode', nodeId: 'c3' })
    expect(next.focusedNodeId).toBe('c1')
  })

  // removing a CONTAINER of the focused node (its parent stack, not the
  // focused component itself) must also clear focusedNodeId -- the focused component is
  // gone from the tree even though the removeNode call targeted its parent, not it.
  it('clears focusedNodeId when the removed node CONTAINS the focused node (not just when removed directly)', () => {
    const state = applyCommand(makeState(), { type: 'focusPanel', nodeId: 'c1' })
    expect(state.focusedNodeId).toBe('c1')
    // c1 lives inside stack s1 -- remove s1 (the container), not c1 itself.
    const next = applyCommand(state, { type: 'removeNode', nodeId: 's1' })
    expect(next.focusedNodeId).toBeNull()
  })

  // core must reject removeNode on a non-closable node regardless of
  // caller -- the DOM close controls are only ONE gate; a direct dispatch (or a caller
  // that never renders any UI at all) must be blocked too.
  it('rejects (===state) removing a component whose closable is false', () => {
    const state = deserialize({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'a', title: 'A', closable: false },
          { type: 'panel', id: 'c2', panelType: 'b', title: 'B' },
        ],
      },
    })
    const next = applyCommand(state, { type: 'removeNode', nodeId: 'c1' })
    expect(next).toBe(state)
  })

  it('rejects (===state) removing a stack whose closable is false', () => {
    const state = deserialize({
      root: {
        type: 'row', id: 'r', sizes: [1, 1],
        children: [
          { type: 'stack', id: 's1', closable: false, children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b', title: 'B' }] },
        ],
      },
    })
    const next = applyCommand(state, { type: 'removeNode', nodeId: 's1' })
    expect(next).toBe(state)
  })

  it('still removes a node whose closable is not explicitly false (default closable)', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'removeNode', nodeId: 'c1' })
    expect(next).not.toBe(state)
  })
})

describe('setPanelState', () => {
  it('updates component state', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'setPanelState', nodeId: 'c1', state: { symbol: 'AAPL' } })
    const comp = (next.root as any).children[0].children[0]
    expect(comp.panelState).toEqual({ symbol: 'AAPL' })
  })

  // re-dispatching the exact same (reference-equal) state object is a no-op.
  it('returns the identical state reference when panelState is reference-equal', () => {
    const state = makeState()
    const sameRef = (state.root as any).children[0].children[0].panelState
    const next = applyCommand(state, { type: 'setPanelState', nodeId: 'c1', state: sameRef })
    expect(next).toBe(state)
  })

  // panelState must be cloned at the update boundary — mutating the caller's
  // object after dispatch must not silently corrupt the engine's stored snapshot.
  it('is isolated from later mutation of the caller-owned state object', () => {
    const state = makeState()
    const payloadState: { symbol: string; nested: { count: number } } = { symbol: 'AAPL', nested: { count: 1 } }
    const next = applyCommand(state, { type: 'setPanelState', nodeId: 'c1', state: payloadState })

    // Mutate the caller's original object after dispatch.
    payloadState.symbol = 'MUTATED'
    payloadState.nested.count = 999

    const comp = (next.root as any).children[0].children[0]
    expect(comp.panelState).toEqual({ symbol: 'AAPL', nested: { count: 1 } })
    expect(comp.panelState).not.toBe(payloadState)
  })
})

describe('setPanelTitle', () => {
  it('updates component title', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'setPanelTitle', nodeId: 'c1', title: 'My Chart' })
    const comp = (next.root as any).children[0].children[0]
    expect(comp.title).toBe('My Chart')
  })

  // setting the same title must not produce a new state reference.
  it('returns the identical state reference when the title is unchanged', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'setPanelTitle', nodeId: 'c1', title: 'Chart' })
    expect(next).toBe(state)
  })
})

describe('maximize / restore', () => {
  it('sets and clears maximizedNodeId', () => {
    const state = makeState()
    const m = applyCommand(state, { type: 'maximize', nodeId: 's1' })
    expect(m.maximizedNodeId).toBe('s1')
    const r = applyCommand(m, { type: 'restore' })
    expect(r.maximizedNodeId).toBeNull()
  })

  // maximizing a nonexistent id must not put the state in an invalid state
  // (maximizedNodeId pointing at nothing) — it's a no-op, same as other bad-id commands.
  it('maximizing a nonexistent id is a no-op', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'maximize', nodeId: 'nope' })
    expect(next).toBe(state)
    expect(next.maximizedNodeId).toBeNull()
  })

  it('maximizing a nonexistent id on an empty layout is a no-op', () => {
    const state = deserialize({})
    const next = applyCommand(state, { type: 'maximize', nodeId: 'nope' })
    expect(next).toBe(state)
  })
})

// focus model, mirroring the maximize/restore
// no-op/clear/round-trip pattern.
describe('focusPanel', () => {
  it('sets focusedNodeId to a valid id', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'focusPanel', nodeId: 'c1' })
    expect(next.focusedNodeId).toBe('c1')
  })

  it('blurs (clears) focusedNodeId when payload.nodeId is null', () => {
    const focused = applyCommand(makeState(), { type: 'focusPanel', nodeId: 'c1' })
    const next = applyCommand(focused, { type: 'focusPanel', nodeId: null })
    expect(next.focusedNodeId).toBeNull()
  })

  // No-op: focusing the already-focused id must not produce a new state
  // reference, so the engine's `next === state` dispatch guard skips notifying.
  it('returns the identical state reference when the id is already focused', () => {
    const focused = applyCommand(makeState(), { type: 'focusPanel', nodeId: 'c1' })
    const next = applyCommand(focused, { type: 'focusPanel', nodeId: 'c1' })
    expect(next).toBe(focused)
  })

  it('returns the identical state reference when blurring an already-null focus', () => {
    const state = makeState()
    expect(state.focusedNodeId).toBeNull()
    const next = applyCommand(state, { type: 'focusPanel', nodeId: null })
    expect(next).toBe(state)
  })

  // Mirrors the maximize-a-nonexistent-id no-op: focusedNodeId must never point
  // at a node that doesn't exist in the tree.
  it('focusing a nonexistent id is a no-op', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'focusPanel', nodeId: 'nope' })
    expect(next).toBe(state)
    expect(next.focusedNodeId).toBeNull()
  })

  it('focusing a nonexistent id on an empty layout is a no-op', () => {
    const state = deserialize({})
    const next = applyCommand(state, { type: 'focusPanel', nodeId: 'nope' })
    expect(next).toBe(state)
  })
})

describe('addPanel', () => {
  it('adds component as tab to existing stack', () => {
    const state = makeState()
    const next = applyCommand(state, {
      type: 'addPanel',
      targetId: 's1',
        position: 'tab',
        panel: { panelType: 'orders', title: 'Orders' },
    })
    const stack = (next.root as any).children[0]
    expect(stack.children.length).toBe(3)
    expect(stack.children[2].panelType).toBe('orders')
  })

  // dropping with position 'tab' onto a COMPONENT (e.g. the center of a tab's
  // content area) must tab into that component's parent stack, not fall through to a
  // directional split. Regression test for the bug where this wrongly wrapped in a row.
  it('tabs into the parent stack when the drop target is a component, not a stack', () => {
    const state = makeState()
    const next = applyCommand(state, {
      type: 'addPanel',
      targetId: 'c1', // c1 is a component inside stack s1, alongside c2
        position: 'tab',
        panel: { panelType: 'orders', title: 'Orders' },
    })
    const root = next.root as any
    expect(root.type).toBe('row') // no new split wrapper introduced
    const stack = root.children.find((c: any) => c.id === 's1')
    expect(stack).toBeDefined()
    expect(stack.children.length).toBe(3)
    expect(stack.children.map((c: any) => c.panelType)).toEqual(['chart', 'table', 'orders'])
    expect(stack.activeIndex).toBe(2)
  })

  // an explicit index inserts the new component at that position in the
  // target stack's tabs instead of always appending at the end.
  it('with an explicit index, inserts at that position instead of always appending', () => {
    const state = makeState() // s1: [c1(chart), c2(table)]
    const next = applyCommand(state, {
      type: 'addPanel',
      targetId: 's1', position: 'tab', index: 1, panel: { panelType: 'orders', title: 'Orders' },
    })
    const stack = (next.root as any).children[0]
    expect(stack.children.map((c: any) => c.panelType)).toEqual(['chart', 'orders', 'table'])
    expect(stack.activeIndex).toBe(1) // lands where it was actually inserted
  })

  // handleAddPanel is a 4th panelState entry
  // boundary alongside serializeNode/deserializeNode/handleSetPanelState,
  // and it once stored the caller's panelState BY REFERENCE. Mutating the caller's
  // object after dispatch must not corrupt the engine's stored snapshot.
  it('is isolated from later mutation of the caller-owned panelState object', () => {
    const state = makeState()
    const payloadState: { symbol: string; nested: { count: number } } = { symbol: 'AAPL', nested: { count: 1 } }
    const next = applyCommand(state, {
      type: 'addPanel',
      targetId: 's1',
        position: 'tab',
        panel: { panelType: 'orders', title: 'Orders', panelState: payloadState },
    })

    // Mutate the caller's original object after dispatch.
    payloadState.symbol = 'MUTATED'
    payloadState.nested.count = 999

    const stack = (next.root as any).children[0]
    const added = stack.children[2]
    expect(added.panelState).toEqual({ symbol: 'AAPL', nested: { count: 1 } })
    expect(added.panelState).not.toBe(payloadState)
  })
})

describe('resizeNode', () => {
  it('updates sizes on row/column', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'resizeNode', nodeId: 'r1', sizes: [1, 3] })
    expect((next.root as any).sizes).toEqual([1, 3])
  })

  it('returns unchanged state for wrong sizes length', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'resizeNode', nodeId: 'r1', sizes: [1] })
    expect(next).toBe(state)
  })

  // dispatching the sizes the node already has must not produce a new reference.
  it('returns the identical state reference when sizes are unchanged', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'resizeNode', nodeId: 'r1', sizes: [1, 1] })
    expect(next).toBe(state)
  })
})

describe('addPanel directional', () => {
  it('adds component to the left, creating a new row', () => {
    const state = makeState()
    const next = applyCommand(state, {
      type: 'addPanel',
      targetId: 's1', position: 'left', panel: { panelType: 'new', title: 'New' },
    })
    const root = next.root as any
    const wrapper = root.children.find((c: any) => c.type === 'row') || root
    expect(wrapper.type).toBe('row')
    expect(wrapper.children[0].type).toBe('stack')
    expect(wrapper.children[0].children[0].panelType).toBe('new')
  })
})

describe('moveNode', () => {
  it('moves a component to another stack as tab', () => {
    const state = makeState()
    const next = applyCommand(state, {
      type: 'moveNode',
      sourceId: 'c1', targetId: 's2', position: 'tab',
    })
    const root = next.root as any
    expect(root.children[0]).toEqual({ id: 's1', type: 'stack', children: [{ id: 'c2', type: 'panel', panelType: 'table', panelState: {}, title: 'Table', closable: undefined }], activeIndex: 0 })
    const s2 = root.children.find((c: any) => c.id === 's2')
    expect(s2).toBeDefined()
    expect(s2.children.map((c: any) => c.id)).toEqual(['c3', 'c1'])
    expect(s2.children.map((c: any) => c.panelType)).toEqual(['log', 'chart'])
    expect(s2.activeIndex).toBe(1)
  })

  it('preserves the moved component id', () => {
    const engine = createLayoutEngine(twoStackConfig())
    engine.dispatch({ type: 'moveNode', sourceId: 'c1', targetId: 's2', position: 'tab' })
    const s2 = engine.findNode('s2') as any
    expect(s2.children.map((c: any) => c.id)).toContain('c1') // exact id, not a regenerated one
    expect(engine.findNode('c1')).toBeDefined()
  })

  it('returns unchanged state when moving node to itself', () => {
    const state = makeState()
    const next = applyCommand(state, {
      type: 'moveNode',
      sourceId: 'c1', targetId: 'c1', position: 'tab',
    })
    expect(next).toBe(state)
  })

  // an explicit index inserts the moved component at that position in
  // the target stack's (post-removal) children, instead of always appending at the end.
  it('with an explicit index, inserts the moved component at that index in a DIFFERENT stack, preserving its id', () => {
    const state = makeState() // s1: [c1(chart), c2(table)], s2: [c3(log)]
    const next = applyCommand(state, {
      type: 'moveNode',
      sourceId: 'c1', targetId: 's2', position: 'tab', index: 0,
    })
    const s2 = (next.root as any).children.find((c: any) => c.id === 's2')
    expect(s2.children.map((c: any) => c.id)).toEqual(['c1', 'c3']) // inserted BEFORE c3, not appended
    expect(s2.children.map((c: any) => c.panelType)).toEqual(['chart', 'log'])
  })

  it('with an explicit index, reorders within the SAME stack in place', () => {
    const state = deserialize({
      root: {
        type: 'stack', id: 's', activeIndex: 0,
        children: [
          { type: 'panel', id: 'c1', panelType: 'a', title: 'A' },
          { type: 'panel', id: 'c2', panelType: 'b', title: 'B' },
          { type: 'panel', id: 'c3', panelType: 'c', title: 'C' },
        ],
      },
    })
    // index is interpreted against the POST-removal array ([c2, c3]) -- index 1 lands
    // c1 between c2 and c3.
    const next = applyCommand(state, {
      type: 'moveNode',
      sourceId: 'c1', targetId: 's', position: 'tab', index: 1,
    })
    const stack = next.root as any
    expect(stack.children.map((c: any) => c.id)).toEqual(['c2', 'c1', 'c3'])
  })
})

describe('splitNode', () => {
  it('splits a stack horizontally', () => {
    // makeState root is a row [s1, s2]. Splitting s1 horizontally creates a row wrapper
    // [s1, emptyStack]; since the parent (r1) is already a row, the same-orientation
    // flatten invariant canonicalizes it into a single flat row [s1, emptyStack, s2] —
    // visually identical, proportions preserved. A same-axis split becomes a sibling
    // rather than a nested row.
    const state = makeState()
    const next = applyCommand(state, {
      type: 'splitNode',
      nodeId: 's1', into: 'row', ratio: 0.5,
    })
    const root = next.root as any
    expect(root.type).toBe('row')
    expect(root.children[0].id).toBe('s1') // identity preserved, still first
    expect(root.children[1].type).toBe('stack') // the new (empty) pane sits beside it
    expect(root.children[1].children.length).toBe(0)
    expect(root.children[2].id).toBe('s2') // original sibling still last
    expect(root.sizes).toEqual([0.5, 0.5, 1])
  })

  function singleStackConfig() {
    return {
      root: {
        type: 'stack' as const, id: 's',
        children: [
          { type: 'panel' as const, id: 'c', panelType: 'chart', title: 'Chart' },
        ],
        activeIndex: 0,
      },
    }
  }

  test('splitNode on a component id does not lose the component', () => {
    const engine = createLayoutEngine(singleStackConfig())
    engine.dispatch({ type: 'splitNode', nodeId: 'c', into: 'row', ratio: 0.5 })
    expect(engine.findNode('c')).toBeDefined() // component survives
  })

  test('splitNode on a component splits its parent stack, not the component itself', () => {
    const engine = createLayoutEngine(singleStackConfig())
    engine.dispatch({ type: 'splitNode', nodeId: 'c', into: 'row', ratio: 0.5 })
    const c = engine.findNode('c') as any
    expect(c).toBeDefined()
    expect(c.id).toBe('c') // identity preserved
    const s = engine.findNode('s') as any
    expect(s).toBeDefined() // parent stack survives too
    expect(s.type).toBe('stack')
    expect(s.children.map((child: any) => child.id)).toEqual(['c'])
  })
})

function singleStackConfig() {
  return {
    root: {
      type: 'stack' as const, id: 's',
      children: [
        { type: 'panel' as const, id: 'c', panelType: 'chart', title: 'Chart' },
      ],
      activeIndex: 0,
    },
  }
}

describe('empty layout recovery', () => {
  test('addPanel on empty layout creates a root stack', () => {
    const engine = createLayoutEngine({}) // root null
    engine.dispatch({ type: 'addPanel', targetId: 'root', position: 'tab', panel: { panelType: 'x' } })
    expect(engine.getState().root?.type).toBe('stack')
  })
})

describe('loadLayout', () => {
  test('loadLayout replaces the whole tree', () => {
    const engine = createLayoutEngine({})
    engine.dispatch({ type: 'loadLayout', config: singleStackConfig() })
    expect(engine.findNode('c')).toBeDefined()
  })

  test('loadLayout on a non-empty engine fully replaces (no stale nodes survive)', () => {
    const engine = createLayoutEngine(twoStackConfig())
    engine.dispatch({ type: 'loadLayout', config: singleStackConfig() })
    expect(engine.findNode('c')).toBeDefined()
    expect(engine.findNode('c1')).toBeUndefined()
    expect(engine.findNode('s1')).toBeUndefined()
  })
})

// Compact view of a tree: r(...) row, c(...) column, {a*,b} stack with a active.
function show(node: any): string {
  if (!node) return '-'
  if (node.type === 'panel') return node.id
  if (node.type === 'stack') return `{${node.children.map((c: any, i: number) => c.id + (i === node.activeIndex ? '*' : '')).join()}}`
  return `${node.type[0]}(${node.children.map(show).join()})`
}
const panel = (id: string, extra = {}) => ({ type: 'panel' as const, id, panelType: 't', title: id, ...extra })
const stack = (id: string, ...children: any[]) => ({ type: 'stack' as const, id, children })
const row = (id: string, children: any[], extra = {}) => ({ type: 'row' as const, id, children, ...extra })
const column = (id: string, children: any[], extra = {}) => ({ type: 'column' as const, id, children, ...extra })
const load = (root: any, extra = {}) => deserialize({ root, ...extra })

describe('a panel as the target', () => {
  const layout = () => load(row('r', [stack('s1', panel('chart'), panel('book')), stack('s2', panel('x'))]))
  const add = (position: any) => applyCommand(layout(), { type: 'addPanel', targetId: 'chart', position, panel: { id: 'new', panelType: 't' } })

  it.each([
    ['left', 'r({new*},{chart*,book},{x*})'],
    ['right', 'r({chart*,book},{new*},{x*})'],
    ['top', 'r(c({new*},{chart*,book}),{x*})'],
    ['bottom', 'r(c({chart*,book},{new*}),{x*})'],
    ['tab', 'r({chart,book,new*},{x*})'],
  ])('addPanel %s of a panel works on its stack and keeps every panel', (position, expected) => {
    expect(show(add(position).root)).toBe(expected)
  })

  it('moveNode of a panel beside another panel keeps both', () => {
    const next = applyCommand(layout(), { type: 'moveNode', sourceId: 'x', targetId: 'chart', position: 'top' })
    expect(show(next.root)).toBe('r(c({x*},{chart*,book}))')
  })

  it.each([
    ['left', 'r({x*},{chart*,book})'],
    ['bottom', 'r(c({chart*,book},{x*}))'],
    ['tab', 'r({chart,book,x*})'],
  ])('moveNode of a whole stack %s of a panel keeps every panel', (position, expected) => {
    const next = applyCommand(layout(), { type: 'moveNode', sourceId: 's2', targetId: 'chart', position: position as any })
    expect(show(next.root)).toBe(expected)
  })
})

describe('moving a whole stack into another one', () => {
  it('honours the index and keeps the active tab of the moved stack active', () => {
    const state = load(row('r', [{ ...stack('s1', panel('a'), panel('b')), activeIndex: 1 }, stack('s2', panel('x'), panel('y'))]))
    const next = applyCommand(state, { type: 'moveNode', sourceId: 's1', targetId: 's2', position: 'tab', index: 0 })
    expect(show(next.root)).toBe('r({a,b*,x,y})')
  })
})

describe('closable: false inside a removed node', () => {
  const layout = () => load(row('r', [
    column('c', [stack('s1', panel('locked', { closable: false }), panel('b')), stack('s2', panel('d'))]),
    stack('s3', panel('e')),
  ]))

  it.each(['s1', 'c', 'r'])('removeNode on %s is rejected because it contains a protected panel', (nodeId) => {
    const state = layout()
    expect(applyCommand(state, { type: 'removeNode', nodeId })).toBe(state)
  })

  it('rejects removing a row that contains a protected stack', () => {
    const state = load(row('r', [{ ...stack('s1', panel('a')), closable: false }, stack('s2', panel('b'))]))
    expect(applyCommand(state, { type: 'removeNode', nodeId: 'r' })).toBe(state)
  })

  it('still removes the closable panels next to it', () => {
    expect(show(applyCommand(layout(), { type: 'removeNode', nodeId: 'b' }).root)).toBe('r(c({locked*},{d*}),{e*})')
  })
})

describe('detachNode', () => {
  it('takes out panels and stacks that removeNode protects', () => {
    const state = load(row('r', [stack('s1', panel('a', { closable: false })), { ...stack('s2', panel('b')), closable: false }, stack('s3', panel('c'))]))
    const withoutPanel = applyCommand(state, { type: 'detachNode', nodeId: 'a' })
    expect(show(withoutPanel.root)).toBe('r({b*},{c*})')
    expect(show(applyCommand(withoutPanel, { type: 'detachNode', nodeId: 's2' }).root)).toBe('r({c*})')
  })

  it('clears the maximized and focused ids of what it took out', () => {
    const state = load(row('r', [stack('s1', panel('a')), stack('s2', panel('b'))]), { maximizedNodeId: 's1', focusedNodeId: 'a' })
    const next = applyCommand(state, { type: 'detachNode', nodeId: 'a' })
    expect([next.maximizedNodeId, next.focusedNodeId]).toEqual([null, null])
  })

  it('does nothing for an unknown id', () => {
    const state = makeState()
    expect(applyCommand(state, { type: 'detachNode', nodeId: 'nope' })).toBe(state)
  })
})

describe('insertNode', () => {
  it('puts a panel back into its stack with its id, state and place', () => {
    const state = load(stack('s1', panel('a'), panel('b')))
    const next = applyCommand(state, {
      type: 'insertNode', node: panel('back', { panelState: { v: 1 }, closable: false }), targetId: 's1', position: 'tab', index: 1,
    })
    expect(show(next.root)).toBe('{a,back*,b}')
    expect((next.root as any).children[1]).toMatchObject({ id: 'back', panelState: { v: 1 }, closable: false })
  })

  it('leaves every other node untouched, so nothing else has to update', () => {
    const state = load(row('r', [stack('s1', panel('a', { panelState: { v: 1 } })), stack('s2', panel('b'))]))
    const next = applyCommand(state, { type: 'insertNode', node: panel('x'), targetId: 's2', position: 'tab' })
    expect(show(next.root)).toBe('r({a*},{b,x*})')
    expect((next.root as any).children[0]).toBe((state.root as any).children[0])
    expect((next.root as any).children[1].children[0]).toBe((state.root as any).children[1].children[0])
  })

  it('keeps ids, sizes, units and active tab of a whole subtree', () => {
    const node = column('c', [stack('s2', panel('b')), { ...stack('s3', panel('d'), panel('e')), activeIndex: 1 }], {
      sizes: [{ size: 120, unit: 'px' }, 3],
    })
    const next = applyCommand(load(row('r', [stack('s1', panel('a'))])), { type: 'insertNode', node, targetId: 's1', position: 'right' })
    expect(show(next.root)).toBe('r({a*},c({b*},{d,e*}))')
    expect((next.root as any).children[1]).toMatchObject({ id: 'c', sizes: [120, 3], units: ['px', 'fr'] })
  })

  it('copies the panel state', () => {
    const panelState = { v: 1 }
    const next = applyCommand(makeState(), { type: 'insertNode', node: panel('x', { panelState }), targetId: 's1', position: 'tab' })
    panelState.v = 2
    expect((next.root as any).children[0].children[2].panelState).toEqual({ v: 1 })
  })

  it('with a size, gets exactly that track and leaves the others alone', () => {
    const state = load(row('r', [stack('s1', panel('a')), stack('s2', panel('b')), stack('s3', panel('c'))], { sizes: [3, 1, 2], minSizes: [0, 50, 300] }))
    const popped = applyCommand(state, { type: 'detachNode', nodeId: 'b' })
    expect(show(popped.root)).toBe('r({a*},{c*})')
    const next = applyCommand(popped, {
      type: 'insertNode', node: stack('s2', panel('b')), targetId: 's3', position: 'left', size: { size: 0.4, minSize: 50, maxSize: 500 },
    })
    expect(show(next.root)).toBe('r({a*},{b*},{c*})')
    expect(next.root).toMatchObject({ sizes: [4, 0.4, 2], minSizes: [0, 50, 300], maxSizes: [0, 500, 0] })
  })

  it('brings a px track back between other units', () => {
    const state = load(row('r', [stack('s1', panel('a')), stack('s2', panel('b'))], { sizes: [1, { size: 300, unit: 'px' }] }))
    const next = applyCommand(state, {
      type: 'insertNode', node: stack('s0', panel('x')), targetId: 's1', position: 'left', size: { size: 240, unit: 'px' },
    })
    expect(next.root).toMatchObject({ sizes: [240, 1, 300], units: ['px', 'fr', 'px'] })
  })

  it('recreates a column that collapsed, next to the neighbour that is left', () => {
    const state = load(row('r', [stack('s1', panel('a')), column('c', [stack('s2', panel('b')), stack('s3', panel('d'))])], { sizes: [2, 1] }))
    const popped = applyCommand(state, { type: 'detachNode', nodeId: 'b' })
    expect(show(popped.root)).toBe('r({a*},{d*})')
    const next = applyCommand(popped, { type: 'insertNode', node: stack('s2', panel('b')), targetId: 's3', position: 'top', size: 3 })
    expect(show(next.root)).toBe('r({a*},c({b*},{d*}))')
    expect(next.root).toMatchObject({ sizes: [2, 1], children: [{}, { sizes: [3, 1] }] })
  })

  it('becomes the root of an empty layout', () => {
    const next = applyCommand(deserialize({}), { type: 'insertNode', node: panel('x'), targetId: 'gone', position: 'tab' })
    expect(show(next.root)).toBe('{x*}')
  })

  it('does nothing when the target is gone, so the caller can choose another one', () => {
    const state = makeState()
    expect(applyCommand(state, { type: 'insertNode', node: panel('x'), targetId: 'gone', position: 'tab' })).toBe(state)
  })

  it('throws on an id that is already in the tree and on an invalid node', () => {
    const insert = (node: any) => () => applyCommand(makeState(), { type: 'insertNode', node, targetId: 's1', position: 'tab' })
    expect(insert(panel('c3'))).toThrow('"c3"')
    expect(insert({ type: 'panel', id: 'x' })).toThrow(/panelType/)
  })
})

describe('addPanel with an id', () => {
  it('uses the id, so the caller can address the new panel', () => {
    const next = applyCommand(makeState(), { type: 'addPanel', targetId: 's2', position: 'tab', panel: { id: 'mine', panelType: 't' } })
    expect(show(next.root)).toBe('r({c1*,c2},{c3,mine*})')
  })
})

describe('minimum sizes when a pane is split', () => {
  const layout = (minSizes: number[]) => load(row('r', [stack('s1', panel('a'), panel('b')), stack('s2', panel('c')), stack('s3', panel('d'))], { minSizes }))
  const mins = (state: LayoutState) => (state.root as any).minSizes

  const splits: [string, LayoutCommand][] = [
    ['addPanel', { type: 'addPanel', targetId: 's1', position: 'right', panel: { panelType: 't' } }],
    ['moveNode', { type: 'moveNode', sourceId: 'b', targetId: 's1', position: 'right' }],
    ['splitNode', { type: 'splitNode', nodeId: 's1', into: 'row', ratio: 0.5 }],
  ]
  it.each(splits)('%s leaves the minimum of the other panes where it was', (_, command) => {
    expect(mins(applyCommand(layout([0, 0, 300]), command))).toEqual([0, 0, 0, 300])
  })
  it.each(splits)('%s keeps the minimum of the pane it splits', (_, command) => {
    expect(mins(applyCommand(layout([300, 0, 0]), command))).toEqual([300, 0, 0, 0])
  })
  it('the maximum stays with its pane as well, also when another one leaves', () => {
    const state = load(row('r', [stack('s1', panel('a')), stack('s2', panel('c')), stack('s3', panel('d'))], { maxSizes: [0, 0, 300] }))
    const split = applyCommand(state, { type: 'splitNode', nodeId: 's1', into: 'row', ratio: 0.5 })
    expect(split.root).toMatchObject({ maxSizes: [0, 0, 0, 300] })
    expect(applyCommand(split, { type: 'removeNode', nodeId: 'c' }).root).toMatchObject({ maxSizes: [0, 0, 300] })
  })
})

describe('maximize and the tree', () => {
  const layout = () => load(row('r', [stack('s1', panel('a'), panel('b')), stack('s2', panel('c'))]))
  const maximize = (state: LayoutState, nodeId: string) => applyCommand(state, { type: 'maximize', nodeId })

  it('maximizes the stack of a panel and ignores rows and columns', () => {
    const state = layout()
    expect(maximize(state, 'a').maximizedNodeId).toBe('s1')
    expect(maximize(state, 'r')).toBe(state)
  })

  it('ends when the last tab leaves the maximized stack', () => {
    const next = applyCommand(maximize(layout(), 's2'), { type: 'moveNode', sourceId: 'c', targetId: 's1', position: 'tab' })
    expect(next.maximizedNodeId).toBeNull()
  })

  it.each<[string, LayoutCommand]>([
    ['moveNode', { type: 'moveNode', sourceId: 'a', targetId: 's1', position: 'right' }],
    ['addPanel', { type: 'addPanel', targetId: 's1', position: 'right', panel: { panelType: 't' } }],
    ['splitNode', { type: 'splitNode', nodeId: 's1', into: 'row', ratio: 0.5 }],
  ])('ends when %s splits the maximized stack, so the new pane is visible', (_, command) => {
    expect(applyCommand(maximize(layout(), 's1'), command).maximizedNodeId).toBeNull()
  })

  it('stays when a tab is added to the maximized stack', () => {
    const next = applyCommand(maximize(layout(), 's1'), { type: 'moveNode', sourceId: 'c', targetId: 's1', position: 'tab' })
    expect(next.maximizedNodeId).toBe('s1')
  })
})

describe('commands without effect return the identical state', () => {
  const layout = () => load(row('r', [stack('s1', panel('a'), panel('b')), stack('s2', panel('c'))]))

  it('restore without a maximized stack, and maximize of the maximized one', () => {
    const state = layout()
    expect(applyCommand(state, { type: 'restore' })).toBe(state)
    const maximized = applyCommand(state, { type: 'maximize', nodeId: 's1' })
    expect(applyCommand(maximized, { type: 'maximize', nodeId: 's1' })).toBe(maximized)
  })

  it('moving the active tab to where it already is', () => {
    const state = layout()
    expect(applyCommand(state, { type: 'moveNode', sourceId: 'a', targetId: 's1', position: 'tab', index: 0 })).toBe(state)
  })

  it('but an inactive tab moved to its own place becomes active', () => {
    const next = applyCommand(layout(), { type: 'moveNode', sourceId: 'b', targetId: 's1', position: 'tab', index: 1 })
    expect(show(next.root)).toBe('r({a,b*},{c*})')
  })
})

describe('setSettings', () => {
  it('changes the given settings and nothing else', () => {
    const state = makeState()
    const next = applyCommand(state, { type: 'setSettings', settings: { showHeaders: false, headerPosition: 'bottom' } })
    expect(next.settings).toEqual({ ...state.settings, showHeaders: false, headerPosition: 'bottom' })
    expect(state.settings.showHeaders).toBe(true)
    expect(next.root).toBe(state.root)
  })

  it('ignores values that are not valid and keys it does not know', () => {
    const state = applyCommand(makeState(), { type: 'setSettings', settings: { tabReorder: false, headerPosition: 'bottom' } })
    const settings: any = { showHeaders: false, tabReorder: undefined, constrainDrag: 'no', headerPosition: 'middle', extra: 1 }
    expect(applyCommand(state, { type: 'setSettings', settings }).settings)
      .toEqual({ showHeaders: false, tabReorder: false, constrainDrag: true, headerPosition: 'bottom', locked: false })
  })

  it.each([{}, { showHeaders: true }, { headerPosition: 'middle' }, undefined])('returns the identical state for %o', (settings: any) => {
    const state = makeState()
    expect(applyCommand(state, { type: 'setSettings', settings })).toBe(state)
  })
})

describe('distributeSizes', () => {
  const layout = () => load(row('r', [
    stack('s1', panel('a')), stack('s2', panel('b')), column('c', [stack('s3', panel('d')), stack('s4', panel('e'))], { sizes: [0.1, 0.4] }), stack('s5', panel('f')),
  ], { sizes: [0.1, { size: 200, unit: 'px' }, 0.2, 0.3] }))
  const distribute = (state: LayoutState, nodeId: string) => applyCommand(state, { type: 'distributeSizes', nodeId })

  it('gives all fr children their average and leaves the others alone', () => {
    const next = distribute(layout(), 'r')
    const { sizes } = next.root as any
    expect(sizes[1]).toBe(200)
    expect(sizes[0]).toBeCloseTo(0.2)
    expect([sizes[2], sizes[3]]).toEqual([sizes[0], sizes[0]])
    expect(distribute(next, 'r')).toBe(next)
  })

  it('means the row or column around a panel or a stack', () => {
    for (const id of ['d', 's3']) {
      expect(distribute(layout(), id).root).toMatchObject({ sizes: [0.1, 200, 0.2, 0.3], children: [{}, {}, { sizes: [0.25, 0.25] }, {}] })
    }
    const single = load(stack('s1', panel('a')))
    expect(distribute(single, 'a')).toBe(single)
  })
})

describe('hidden panels', () => {
  const layout = () => load(row('r', [stack('s1', panel('a'), panel('b'), panel('c')), stack('s2', panel('d'), panel('e', { hidden: true }))]))
  const run = (state: LayoutState, ...commands: LayoutCommand[]) => commands.reduce(applyCommand, state)
  const hide = (nodeId: string): LayoutCommand => ({ type: 'updatePanel', nodeId, patch: { hidden: true } })

  it('are never the active tab while another one can be shown', () => {
    expect(show(run(layout(), hide('a')).root)).toBe('r({a,b*,c},{d*,e})')
    expect(show(run(layout(), { type: 'setActivePanel', stackId: 's1', panelId: 'c' }, hide('b'), { type: 'removeNode', nodeId: 'c' }).root)).toBe('r({a*,b},{d*,e})')
    // Nothing else is left, so it stays the active one.
    expect(show(run(layout(), { type: 'removeNode', nodeId: 'd' }).root)).toBe('r({a*,b,c},{e*})')
  })

  it('do not open where they are moved or added, and the open tab stays open', () => {
    expect(show(run(layout(), { type: 'moveNode', sourceId: 'e', targetId: 's1', position: 'tab' }).root)).toBe('r({a*,b,c,e},{d*})')
    expect(show(run(layout(), { type: 'addPanel', targetId: 's1', position: 'tab', index: 0, panel: { id: 'n', panelType: 't', hidden: true } }).root)).toBe('r({n,a*,b,c},{d*,e})')
  })

  it('are shown again by setActivePanel', () => {
    const next = run(layout(), { type: 'setActivePanel', stackId: 's2', panelId: 'e' })
    expect(show(next.root)).toBe('r({a*,b,c},{d,e*})')
    expect((next.root as any).children[1].children[1].hidden).toBeUndefined()
  })

  it('end maximizing when nothing else is in the stack', () => {
    const maximized = run(layout(), { type: 'maximize', nodeId: 's2' })
    expect(run(maximized, hide('d')).maximizedNodeId).toBeNull()
    const state = run(layout(), hide('d'))
    expect(run(state, { type: 'maximize', nodeId: 's2' })).toBe(state)
  })
})

describe('panels expanded in an accordion', () => {
  const layout = (more = {}) => load({ ...stack('s1', panel('a'), panel('b'), panel('c')), mode: 'accordion', ...more })
  const open = (state: LayoutState) => (state.root as any).open

  it('setActivePanel expands one more, but only if the stack keeps a list', () => {
    const activate: LayoutCommand = { type: 'setActivePanel', stackId: 's1', panelId: 'b' }
    expect(open(applyCommand(layout({ open: ['a'] }), activate))).toEqual(['a', 'b'])
    expect(open(applyCommand(layout(), activate))).toBeUndefined()
    // The active one can be folded in. Then this opens it.
    expect(open(applyCommand(layout({ open: [] }), { ...activate, panelId: 'a' }))).toEqual(['a'])
  })

  it('updateStack sets the list, and panels that are gone drop out of it', () => {
    const update = (state: LayoutState, ids: string[]) => applyCommand(state, { type: 'updateStack', nodeId: 's1', patch: { open: ids } })
    const state = update(layout(), ['a', 'c', 'gone'])
    expect(open(state)).toEqual(['a', 'c'])
    expect(update(state, ['a', 'c'])).toBe(state)
    expect(open(applyCommand(state, { type: 'removeNode', nodeId: 'a' }))).toEqual(['c'])
    expect(open(update(state, []))).toEqual([])
  })
})

it('an unknown command type changes nothing and is reported', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const state = makeState()
  expect(applyCommand(state, { type: 'closePanel' } as any)).toBe(state)
  expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('"closePanel"'))
  warn.mockRestore()
})

describe('resizeNode with a spec', () => {
  it('changes the minimum size it names and keeps the others', () => {
    const state = load(row('r', [stack('s1', panel('a')), stack('s2', panel('b'))], { minSizes: [0, 80] }))
    const next = applyCommand(state, { type: 'resizeNode', nodeId: 'r', sizes: [{ size: 1, minSize: 300 }, 1] })
    expect(next.root).toMatchObject({ sizes: [1, 1], minSizes: [300, 80] })
  })

  it('sets a maximum and takes it away again', () => {
    const state = load(row('r', [stack('s1', panel('a')), stack('s2', panel('b'))]))
    const resize = (from: LayoutState, maxSize: number) =>
      applyCommand(from, { type: 'resizeNode', nodeId: 'r', sizes: [1, { size: 1, maxSize }] })
    const limited = resize(state, 300)
    expect(limited.root).toMatchObject({ maxSizes: [0, 300] })
    expect(resize(limited, 300)).toBe(limited)
    expect(resize(limited, NaN)).toBe(limited)
    expect(resize(limited, 0).root).toMatchObject({ maxSizes: [0, 0] })
  })

  it('ignores a unit it does not know', () => {
    const state = load(row('r', [stack('s1', panel('a')), stack('s2', panel('b'))]))
    const next = applyCommand(state, { type: 'resizeNode', nodeId: 'r', sizes: [{ size: 2, unit: 'em' as any }, 1] })
    expect(next.root).toMatchObject({ sizes: [2, 1] })
    expect((next.root as any).units).toBeUndefined()
  })
})

describe('limits', () => {
  it('a command cannot build a layout that is too deep to be loaded again', () => {
    const engine = createLayoutEngine({ root: stack('s', panel('p')) })
    const grow = () => {
      for (let i = 0; i < 70; i++) engine.dispatch({ type: 'splitNode', nodeId: 'p', into: i % 2 ? 'row' : 'column', ratio: 0.5 })
    }
    expect(grow).toThrow(/nested deeper/)
    expect(() => deserialize(serialize(engine.getState()))).not.toThrow()
    expect(engine.getPath('p').length).toBe(64)
  })

  it('or one with too many nodes', () => {
    const full = load(stack('s', ...Array.from({ length: 4999 }, (_, i) => panel(`p${i}`))))
    expect(() => applyCommand(full, { type: 'splitNode', nodeId: 's', into: 'row', ratio: 0.5 })).toThrow(/more than/)
    const removed = applyCommand(full, { type: 'removeNode', nodeId: 'p0' })
    expect(applyCommand(removed, { type: 'addPanel', targetId: 's', position: 'tab', panel: { panelType: 't' } })).not.toBe(removed)
  })
})

it('an index that is not a whole number still makes the new tab active', () => {
  const state = load(row('r', [stack('s1', panel('a'), panel('b')), stack('s2', panel('c'))]))
  const at = (index: number) =>
    show(applyCommand(state, { type: 'addPanel', targetId: 's1', position: 'tab', index, panel: { id: 'n', panelType: 't' } }).root)
  expect(at(1.5)).toBe('r({a,n*,b},{c*})')
  expect(at(NaN)).toBe('r({n*,a,b},{c*})')
})

it.each(['row', 'column'] as const)('a root %s without children is an empty layout', (type) => {
  const state = deserialize({ root: { type, id: 'r', children: [] } })
  expect(state.root).toBeNull()
  const next = applyCommand(state, { type: 'addPanel', targetId: '', position: 'tab', panel: { id: 'a', panelType: 't' } })
  expect(next.root).toMatchObject({ type: 'stack', children: [{ id: 'a' }] })
})
