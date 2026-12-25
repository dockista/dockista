import { describe, it, expect, vi } from 'vitest'
import { serialize, deserialize } from '../src/serialization'
import type { LayoutConfig, PanelNode } from '../src/types'

function twoComponentConfig(): LayoutConfig {
  return {
    root: {
      type: 'stack', id: 's1',
      children: [
        { type: 'panel', id: 'c1', panelType: 'editor', panelState: { text: 'stored-1' }, title: 'A' },
        { type: 'panel', id: 'c2', panelType: 'editor', panelState: { text: 'stored-2' }, title: 'B' },
      ],
    },
  }
}

describe('collectState provider on save', () => {
  it('uses the provider\'s returned state for each component instead of the stale stored one', () => {
    const state = deserialize(twoComponentConfig())
    const collectState = vi.fn((node: PanelNode) => ({ text: `live-${node.id}` }))

    const out = serialize(state, { collectState })
    const children = (out.root as any).children

    expect(children[0].panelState).toEqual({ text: 'live-c1' })
    expect(children[1].panelState).toEqual({ text: 'live-c2' })
    expect(collectState).toHaveBeenCalledTimes(2)
  })

  it('without a provider, serialize(state) is unchanged (uses stored panelState)', () => {
    const state = deserialize(twoComponentConfig())
    const out = serialize(state)
    const children = (out.root as any).children

    expect(children[0].panelState).toEqual({ text: 'stored-1' })
    expect(children[1].panelState).toEqual({ text: 'stored-2' })
  })

  it('isolates a throwing provider to just that node -- falls back to stored state, no crash', () => {
    const state = deserialize(twoComponentConfig())
    const collectState = vi.fn((node: PanelNode) => {
      if (node.id === 'c1') throw new Error('boom')
      return { text: `live-${node.id}` }
    })

    let out: ReturnType<typeof serialize> | undefined
    expect(() => { out = serialize(state, { collectState }) }).not.toThrow()

    const children = (out!.root as any).children
    expect(children[0].panelState).toEqual({ text: 'stored-1' }) // fell back
    expect(children[1].panelState).toEqual({ text: 'live-c2' }) // unaffected by c1's throw
  })

  it('a provider result is cloned, isolated from later mutation', () => {
    const state = deserialize(twoComponentConfig())
    const live = { text: 'live', nested: { n: 1 } }
    const out = serialize(state, { collectState: () => live })

    live.nested.n = 999
    expect((out.root as any).children[0].panelState).toEqual({ text: 'live', nested: { n: 1 } })
  })
})

it('falls back to the stored state of a panel whose live state cannot be copied', () => {
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  const out = serialize(deserialize(twoComponentConfig()), {
    collectState: (node) => (node.id === 'c1' ? { callback: () => 1 } : { text: 'live' }),
  })
  expect((out.root as any).children.map((c: any) => c.panelState)).toEqual([{ text: 'stored-1' }, { text: 'live' }])
  expect(errorSpy).toHaveBeenCalledOnce()
  errorSpy.mockRestore()
})
