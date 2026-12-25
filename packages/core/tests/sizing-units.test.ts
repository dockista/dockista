import { describe, it, expect } from 'vitest'
import { serialize, deserialize } from '../src/serialization'
import type { LayoutConfig } from '../src/types'

const compCfg = (panelType: string) => ({ type: 'panel' as const, panelType })

describe('per-item sizing units (fr/px/%)', () => {
  it('deserializes a row mixing fr/px/% children with a per-item minSize', () => {
    const config: LayoutConfig = {
      root: {
        type: 'row', id: 'r1',
        children: [
          { type: 'stack', id: 's1', children: [compCfg('a')] },
          { type: 'stack', id: 's2', children: [compCfg('b')] },
          { type: 'stack', id: 's3', children: [compCfg('c')] },
        ],
        sizes: [
          { size: 1, unit: 'fr' },
          { size: 200, unit: 'px', minSize: 50 },
          { size: 30, unit: '%' },
        ],
      },
    }
    const state = deserialize(config)
    const row = state.root as any
    expect(row.sizes).toEqual([1, 200, 30])
    expect(row.units).toEqual(['fr', 'px', '%'])
    expect(row.minSizes).toEqual([0, 50, 0])
  })

  it('defaults a spec entry with no unit to fr', () => {
    const config: LayoutConfig = {
      root: {
        type: 'row', id: 'r1',
        children: [
          { type: 'stack', id: 's1', children: [compCfg('a')] },
          { type: 'stack', id: 's2', children: [compCfg('b')] },
        ],
        sizes: [{ size: 2 }, { size: 300, unit: 'px' }],
      },
    }
    const state = deserialize(config)
    const row = state.root as any
    expect(row.units).toEqual(['fr', 'px'])
    expect(row.sizes).toEqual([2, 300])
  })

  it('round-trips a mixed fr/px/% row through deserialize -> serialize -> deserialize', () => {
    const config: LayoutConfig = {
      root: {
        type: 'row', id: 'r1',
        children: [
          { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b', title: 'B' }] },
          { type: 'stack', id: 's3', children: [{ type: 'panel', id: 'c3', panelType: 'c', title: 'C' }] },
        ],
        sizes: [
          { size: 1, unit: 'fr' },
          { size: 150, unit: 'px', minSize: 40 },
          { size: 25, unit: '%' },
        ],
      },
    }
    const state = deserialize(config)
    const out = serialize(state)
    const row1 = out.root as any
    // minSizes is a full-length array once ANY entry sets one (same convention as
    // the bare-number form) -- the other entries round-trip with an explicit 0.
    expect(row1.sizes).toEqual([
      { size: 1, unit: 'fr', minSize: 0 },
      { size: 150, unit: 'px', minSize: 40 },
      { size: 25, unit: '%', minSize: 0 },
    ])

    // Second full round trip must be idempotent (deserialize(serialize(x)) is stable).
    const state2 = deserialize(out)
    const out2 = serialize(state2)
    expect(out2).toEqual(out)

    const row2 = state2.root as any
    expect(row2.sizes).toEqual([1, 150, 25])
    expect(row2.units).toEqual(['fr', 'px', '%'])
    expect(row2.minSizes).toEqual([0, 40, 0])
  })

  it('BACKWARD COMPAT: a plain sizes: number[] (all fr) row has no units field and serializes as bare numbers', () => {
    const config: LayoutConfig = {
      root: {
        type: 'row', id: 'r1',
        children: [
          { type: 'stack', id: 's1', children: [compCfg('a')] },
          { type: 'stack', id: 's2', children: [compCfg('b')] },
        ],
        sizes: [1, 2],
      },
    }
    const state = deserialize(config)
    const row = state.root as any
    expect(row.sizes).toEqual([1, 2])
    expect(row.units).toBeUndefined()

    const out = serialize(state)
    expect((out.root as any).sizes).toEqual([1, 2])

    // Exact same round trip guarantee the pre-existing "roundtrips cleanly" test checks.
    const state2 = deserialize(out)
    expect(serialize(state2)).toEqual(out)
  })
})
