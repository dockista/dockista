import { describe, it, expect } from 'vitest'
import { applyCommand, serialize, serializeNode, deserialize, tryDeserialize, repairLayout, CURRENT_SCHEMA_VERSION } from '../src'
import type { LayoutConfig, PanelNodeConfig } from '../src/types'

const compCfg = (panelType: string): PanelNodeConfig => ({ type: 'panel', panelType })

describe('deserialize', () => {
  it('creates empty state from empty config', () => {
    const state = deserialize({})
    expect(state.root).toBeNull()
    expect(state.maximizedNodeId).toBeNull()
    expect(state.settings.showHeaders).toBe(true)
  })

  it('assigns IDs to nodes without them', () => {
    const config: LayoutConfig = {
      root: { type: 'stack', children: [{ type: 'panel', panelType: 'chart' }] },
    }
    const state = deserialize(config)
    expect(state.root!.id).toBeTruthy()
    expect((state.root as any).children[0].id).toBeTruthy()
  })

  it('preserves provided IDs', () => {
    const config: LayoutConfig = {
      root: { type: 'stack', id: 'mystack', children: [{ type: 'panel', panelType: 'chart', id: 'mychart' }] },
    }
    const state = deserialize(config)
    expect(state.root!.id).toBe('mystack')
  })

  it('defaults sizes to equal distribution', () => {
    const config: LayoutConfig = {
      root: {
        type: 'row',
        children: [
          { type: 'stack', children: [{ type: 'panel', panelType: 'a' }] },
          { type: 'stack', children: [{ type: 'panel', panelType: 'b' }] },
          { type: 'stack', children: [{ type: 'panel', panelType: 'c' }] },
        ],
      },
    }
    const state = deserialize(config)
    expect((state.root as any).sizes).toEqual([1, 1, 1])
  })

  it('defaults component title to panelType', () => {
    const config: LayoutConfig = {
      root: { type: 'stack', children: [{ type: 'panel', panelType: 'chart' }] },
    }
    const state = deserialize(config)
    expect((state.root as any).children[0].title).toBe('chart')
  })

  it('throws on duplicate IDs', () => {
    const config: LayoutConfig = {
      root: {
        type: 'row', id: 'dup',
        children: [
          { type: 'stack', id: 'dup', children: [{ type: 'panel', panelType: 'a' }] },
        ],
      },
    }
    expect(() => deserialize(config)).toThrow(/duplicate/i)
  })

  it('unknown node type throws a descriptive error', () => {
    expect(() => deserialize({ root: { type: 'bogus' } as any }))
      .toThrow(/unknown node type/i)
  })

  it('throws on unsupported schema version', () => {
    expect(() => deserialize({ schemaVersion: CURRENT_SCHEMA_VERSION + 1 } as any))
      .toThrow(/unsupported layout schema version/i)
  })

  it('tryDeserialize returns an error object, never throws', () => {
    const r = tryDeserialize({ root: { type: 'bogus' } as any })
    expect('error' in r).toBe(true)
  })

  it('tryDeserialize returns a state object on success', () => {
    const r = tryDeserialize({ root: { type: 'stack', children: [compCfg('a')] } })
    expect('state' in r).toBe(true)
    expect((r as any).state.root.type).toBe('stack')
  })

  it('minSizes from config are sanitized', () => {
    const s = deserialize({ root: { type: 'row', children: [compCfg('a'), compCfg('b')], sizes: [1, 1], minSizes: [NaN as any, -5] } })
    const row = s.root as any
    expect(row.minSizes.every((n: number) => Number.isFinite(n) && n >= 0)).toBe(true)
  })

  // Bare component children of a row/column are auto-wrapped in a
  // single-child stack so they get header/tabs/controls. Root single-child rows are
  // intentionally PRESERVED (see invariants.test.ts 'preserves single-child row at root').
  it('bare component child of a row is auto-wrapped in a stack', () => {
    const s = deserialize({ root: { type: 'row', children: [compCfg('a')], sizes: [1] } })
    const row = s.root as any
    expect(row.type).toBe('row')
    expect(row.children[0].type).toBe('stack')
    expect(row.children[0].children[0].panelType).toBe('a')
  })

  // a maximizedNodeId in the config must reference a real node in the deserialized
  // tree, or it's dropped — never resurrect an invalid maximized state from stale config.
  it('restores maximizedNodeId when it references an existing node', () => {
    const config: LayoutConfig = {
      root: { type: 'stack', id: 's1', children: [compCfg('a')] },
      maximizedNodeId: 's1',
    }
    const state = deserialize(config)
    expect(state.maximizedNodeId).toBe('s1')
  })

  it('drops maximizedNodeId that does not reference a node in the tree', () => {
    const config: LayoutConfig = {
      root: { type: 'stack', id: 's1', children: [compCfg('a')] },
      maximizedNodeId: 'does-not-exist',
    }
    const state = deserialize(config)
    expect(state.maximizedNodeId).toBeNull()
  })

  it('drops maximizedNodeId when there is no root', () => {
    const state = deserialize({ maximizedNodeId: 's1' })
    expect(state.maximizedNodeId).toBeNull()
  })

  // focusedNodeId mirrors maximizedNodeId's validate-on-load handling.
  it('defaults focusedNodeId to null', () => {
    const state = deserialize({})
    expect(state.focusedNodeId).toBeNull()
  })

  it('restores focusedNodeId when it references an existing node', () => {
    const config: LayoutConfig = {
      root: { type: 'stack', id: 's1', children: [compCfg('a')] },
      focusedNodeId: 's1',
    }
    const state = deserialize(config)
    expect(state.focusedNodeId).toBe('s1')
  })

  it('drops focusedNodeId that does not reference a node in the tree', () => {
    const config: LayoutConfig = {
      root: { type: 'stack', id: 's1', children: [compCfg('a')] },
      focusedNodeId: 'does-not-exist',
    }
    const state = deserialize(config)
    expect(state.focusedNodeId).toBeNull()
  })

  it('drops focusedNodeId when there is no root', () => {
    const state = deserialize({ focusedNodeId: 's1' })
    expect(state.focusedNodeId).toBeNull()
  })
})

describe('serialize', () => {
  it('roundtrips cleanly', () => {
    const config: LayoutConfig = {
      root: {
        type: 'row', id: 'r1',
        children: [
          { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'chart', title: 'Chart' }] },
        ],
        sizes: [1],
      },
    }
    const state = deserialize(config)
    const out = serialize(state)
    const state2 = deserialize(out)
    expect(serialize(state2)).toEqual(out)
  })

  // maximizedNodeId must survive a serialize -> deserialize round trip.
  it('round-trips maximizedNodeId through serialize/deserialize', () => {
    const config: LayoutConfig = {
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'chart' }] },
    }
    const state = deserialize(config)
    const maximized = { ...state, maximizedNodeId: 's1' }
    const out = serialize(maximized)
    expect(out.maximizedNodeId).toBe('s1')
    const restored = deserialize(out)
    expect(restored.maximizedNodeId).toBe('s1')
  })

  // focusedNodeId must survive a serialize -> deserialize round trip,
  // same as maximizedNodeId above.
  it('round-trips focusedNodeId through serialize/deserialize', () => {
    const config: LayoutConfig = {
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'chart' }] },
    }
    const state = deserialize(config)
    const focused = { ...state, focusedNodeId: 's1' }
    const out = serialize(focused)
    expect(out.focusedNodeId).toBe('s1')
    const restored = deserialize(out)
    expect(restored.focusedNodeId).toBe('s1')
  })

  // panelState must be cloned on the way out of serialize — mutating the source
  // node's panelState after serializing must not affect the emitted config.
  it('serialize is isolated from later mutation of the source node panelState', () => {
    const panelState: { count: number } = { count: 1 }
    const config: LayoutConfig = {
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'chart', panelState }] },
    }
    const state = deserialize(config)
    const out = serialize(state)

    // Mutate the node's panelState (via the state tree) after serializing.
    ;(state.root as any).children[0].panelState.count = 999

    expect((out.root as any).children[0].panelState).toEqual({ count: 1 })
  })
})

describe('deserialize panelState isolation', () => {
  it('deserialize is isolated from later mutation of the source config panelState', () => {
    const panelState: { count: number } = { count: 1 }
    const config: LayoutConfig = {
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'chart', panelState }] },
    }
    const state = deserialize(config)

    // Mutate the original config's panelState object after deserializing.
    panelState.count = 999

    expect((state.root as any).children[0].panelState).toEqual({ count: 1 })
  })

  it('mutating the deserialized node panelState does not affect the source config', () => {
    const panelState: { count: number } = { count: 1 }
    const config: LayoutConfig = {
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'chart', panelState }] },
    }
    const state = deserialize(config)

    // Mutate the deserialized node's panelState after the fact.
    ;(state.root as any).children[0].panelState.count = 999

    expect(panelState.count).toBe(1)
  })
})

describe('schema version', () => {
  it('is written, and a layout without one still loads', () => {
    const out = serialize(deserialize({ root: { type: 'stack', id: 's', children: [compCfg('a')] } }))
    expect(out.schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
    delete out.schemaVersion
    expect(deserialize(out).root!.id).toBe('s')
  })
})

describe('settings are checked field by field', () => {
  it('uses the default for undefined and for a value of the wrong kind', () => {
    const settings: any = { showHeaders: undefined, tabReorder: 'no', constrainDrag: null, headerPosition: 'top left', extra: 1 }
    expect(deserialize({ settings }).settings).toEqual({ showHeaders: true, tabReorder: true, constrainDrag: true, locked: false, headerPosition: 'top' })
  })

  it('keeps every valid value', () => {
    const settings = { showHeaders: false, tabReorder: false, constrainDrag: false, locked: true, headerPosition: 'left' as const }
    expect(deserialize({ settings }).settings).toEqual(settings)
  })
})

describe('sizes and the active tab from a damaged layout', () => {
  it('a size with an unknown unit counts as 1fr', () => {
    const sizes: any = [{ size: 300, unit: 'em;' }, { size: 240, unit: 'px' }]
    expect(deserialize({ root: { type: 'row', children: [compCfg('a'), compCfg('b')], sizes } }).root)
      .toMatchObject({ sizes: [1, 240], units: ['fr', 'px'] })
  })

  it.each([[0.5, 0], ['x', 0], [-1, 0], [1.5, 1], [99, 2]])('activeIndex %s becomes %s', (activeIndex, expected) => {
    const root: any = { type: 'stack', activeIndex, children: [compCfg('a'), compCfg('b'), compCfg('c')] }
    expect((deserialize({ root }).root as any).activeIndex).toBe(expected)
  })
})

describe('panelState null', () => {
  it('stays null instead of becoming an empty object', () => {
    const root: any = { type: 'stack', children: [{ ...compCfg('a'), panelState: null }, compCfg('b')] }
    const loaded = deserialize(JSON.parse(JSON.stringify(serialize(deserialize({ root })))))
    expect((loaded.root as any).children.map((c: any) => c.panelState)).toEqual([null, {}])
  })
})

describe('maximizedNodeId from a config', () => {
  it('is dropped when it names a panel or a row', () => {
    const root: any = { type: 'row', id: 'r', children: [{ type: 'stack', id: 's', children: [{ ...compCfg('a'), id: 'a' }] }] }
    expect(deserialize({ root, maximizedNodeId: 'a' }).maximizedNodeId).toBeNull()
    expect(deserialize({ root, maximizedNodeId: 'r' }).maximizedNodeId).toBeNull()
  })
})

describe('defects are reported clearly', () => {
  it('names the duplicate id', () => {
    const root: any = { type: 'stack', children: [{ ...compCfg('a'), id: 'same' }, { ...compCfg('b'), id: 'same' }] }
    expect(() => deserialize({ root })).toThrow('"same"')
  })

  it('rejects a layout that is nested too deeply or has too many nodes', () => {
    let deep: any = { type: 'stack', children: [compCfg('a')] }
    for (let i = 0; i < 3000; i++) deep = { type: i % 2 ? 'row' : 'column', children: [deep] }
    expect(() => deserialize({ root: deep })).toThrow(/nested deeper/)
    const wide: any = { type: 'stack', children: Array.from({ length: 10_000 }, () => compCfg('a')) }
    expect(() => deserialize({ root: wide })).toThrow(/more than/)
  })
})

describe('maximum sizes', () => {
  const children = [compCfg('a'), compCfg('b')]
  it('come from a spec or from the list next to the sizes, and are saved again', () => {
    const read = (more: object) => deserialize({ root: { type: 'row', children, ...more } as any })
    expect(read({ sizes: [1, { size: 2, maxSize: 300 }], maxSizes: [200, 500] }).root).toMatchObject({ maxSizes: [200, 300] })
    expect(read({ sizes: [1, 2], maxSizes: [-5, 'x'] }).root).toMatchObject({ maxSizes: [0, 0] })
    expect((read({ sizes: [1, 2] }).root as any).maxSizes).toBeUndefined()
    const saved = serialize(read({ sizes: [1, { size: 200, unit: 'px', maxSize: 300 }] }))
    expect((saved.root as any).sizes).toEqual([{ size: 1, unit: 'fr', maxSize: 0 }, { size: 200, unit: 'px', maxSize: 300 }])
    expect(serialize(deserialize(saved))).toEqual(saved)
  })
})

describe('serializeNode', () => {
  it('gives insertNode what it needs to create the same node again', () => {
    const state = deserialize({
      root: { type: 'row', id: 'r', children: [
        { type: 'stack', id: 's', children: [compCfg('a')] },
        { type: 'column', id: 'c', sizes: [1, { size: 90, unit: 'px', maxSize: 200 }], children: [compCfg('b'), { ...compCfg('d'), panelState: { v: 1 } }] },
      ] },
    })
    const column = (state.root as any).children[1]
    const config = JSON.parse(JSON.stringify(serializeNode(column)))
    const without = applyCommand(state, { type: 'detachNode', nodeId: 'c' })
    const again = applyCommand(without, { type: 'insertNode', node: config, targetId: 's', position: 'right' })
    expect((again.root as any).children[1]).toEqual(column)
  })
})

describe('repairLayout', () => {
  const panel = (id: string) => ({ type: 'panel', id, panelType: 't', title: id })

  it('leaves out broken nodes and keeps sizes, minimums and the active tab with the right ones', () => {
    const { config, problems } = repairLayout({
      root: {
        type: 'row', id: 'r', sizes: [5, 2, 3], minSizes: [50, 20, 30],
        children: [
          null,
          { type: 'stack', id: 's1', activeIndex: 2, children: [{ type: 'panel', id: 'no-type' }, panel('a'), panel('b')] },
          { type: 'stack', id: 's2', children: [panel('c')] },
        ],
      },
      focusedNodeId: 'no-type',
    })
    expect(config.root).toMatchObject({
      sizes: [2, 3], minSizes: [20, 30],
      children: [{ id: 's1', activeIndex: 1, children: [{ id: 'a' }, { id: 'b' }] }, { id: 's2' }],
    })
    expect(config.focusedNodeId).toBeNull()
    expect(problems).toHaveLength(2)
    expect(problems.join()).toContain('no-type')
    expect('state' in tryDeserialize(config)).toBe(true)
  })

  it('keeps both panels when an id is used twice', () => {
    const { config, problems } = repairLayout({ root: { type: 'stack', children: [panel('a'), panel('a')] } })
    const ids = (config.root as any).children.map((c: any) => c.id)
    expect(ids[0]).toBe('a')
    expect(new Set(ids).size).toBe(2)
    expect(problems).toEqual([expect.stringContaining('"a"')])
  })

  it('returns a null root when nothing is usable, so the app can use its default', () => {
    for (const damaged of [null, 'text', { root: 5 }, { root: { type: 'row', children: [null, { type: 'stack', children: [{}] }] } }, { schemaVersion: 99 }]) {
      const { config, problems } = repairLayout(damaged)
      expect(config.root).toBeNull()
      expect(problems.length).toBeGreaterThan(0)
    }
  })

  it('keeps every option of a panel and a stack, and drops what is not valid', () => {
    const options = { hidden: false, render: 'lazy', badge: '3', minWidth: 100, minHeight: 50.5, maxWidth: 400, maxHeight: 300 }
    const wrong = { hidden: 1, render: 'never', badge: 3, minWidth: 0, minHeight: -1, maxWidth: Infinity, maxHeight: '300' }
    const { config, problems } = repairLayout({
      root: { type: 'stack', id: 's', open: ['a', 5, 'gone'], children: [{ ...panel('a'), ...options }, { ...panel('b'), ...wrong }] },
    })
    expect(problems).toEqual([])
    expect(config.root).toMatchObject({ open: ['a'], children: [options, {}] })
    expect(Object.keys((config.root as any).children[1]).sort()).toEqual(['id', 'panelState', 'panelType', 'title', 'type'])
    expect(serialize(deserialize(config))).toEqual(config)
  })

  it('does not change a valid layout and reports nothing', () => {
    const valid = serialize(deserialize({ root: { type: 'row', children: [compCfg('a'), compCfg('b')], sizes: [1, { size: 200, unit: 'px' }] } }))
    expect(repairLayout(valid)).toEqual({ config: valid, problems: [] })
  })
})

describe('ids from a saved layout', () => {
  const panel = (id: unknown) => ({ type: 'panel', id, panelType: 't' })

  it('numbers become strings, also where they are referred to', () => {
    const root: any = { type: 'row', children: [{ type: 'stack', id: 1, children: [panel(2)] }] }
    const state = deserialize({ root, maximizedNodeId: 1 as any, focusedNodeId: 2 as any })
    expect(state.root).toMatchObject({ children: [{ id: '1', children: [{ id: '2' }] }] })
    expect(state).toMatchObject({ maximizedNodeId: '1', focusedNodeId: '2' })
  })

  it('an empty id is replaced', () => {
    const root: any = { type: 'stack', children: [panel(''), panel('')] }
    const [a, b] = (deserialize({ root }).root as any).children
    expect(a.id).toBeTruthy()
    expect(b.id).toBeTruthy()
    expect(a.id).not.toBe(b.id)
  })

  it('1 and "1" are the same id', () => {
    const root: any = { type: 'stack', children: [panel(1), panel('1')] }
    expect('error' in tryDeserialize({ root })).toBe(true)
    const { config, problems } = repairLayout({ root })
    expect(problems).toHaveLength(1)
    expect(new Set((config.root as any).children.map((c: any) => c.id)).size).toBe(2)
  })
})

describe('what was repaired or saved can be loaded', () => {
  it('counts the stacks that panels outside a stack get', () => {
    const children = Array.from({ length: 3000 }, () => ({ type: 'panel', panelType: 't' }))
    const wide = repairLayout({ root: { type: 'row', children } })
    expect(wide.problems.length).toBeGreaterThan(0)
    expect((wide.config.root as any).children.length).toBeGreaterThan(2000)
    expect('state' in tryDeserialize(wide.config)).toBe(true)

    // The innermost panel is on level 64, and with its stack on level 65.
    let node: any = { type: 'panel', panelType: 't' }
    for (let i = 0; i < 63; i++) {
      node = { type: i % 2 ? 'row' : 'column', children: [node, { type: 'stack', children: [{ type: 'panel', panelType: 't' }] }] }
    }
    const deep = repairLayout({ root: node })
    expect(deep.config.root).not.toBeNull()
    expect('state' in tryDeserialize(deep.config)).toBe(true)
  })
})

it('collectState may leave a panel to its stored state, and null is a state', () => {
  const root: any = { type: 'stack', children: [{ type: 'panel', panelType: 't', panelState: { x: 1 } }] }
  const saved = (collected: unknown) =>
    (serialize(deserialize({ root }), { collectState: () => collected }).root as any).children[0].panelState
  expect(saved(undefined)).toEqual({ x: 1 })
  expect(saved(null)).toBeNull()
})
