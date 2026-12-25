import { describe, it, expect, vi } from 'vitest'
import { createLayoutEngine } from '../src/engine'

describe('engine RAF batching', () => {
  it('coalesces multiple dispatches into a single listener notification', async () => {
    const engine = createLayoutEngine({
      root: {
        type: 'row', id: 'r1', sizes: [1, 1],
        children: [
          { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }, { type: 'panel', id: 'c2', panelType: 'b' }] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c3', panelType: 'c' }] },
        ],
      },
    })
    const listener = vi.fn()
    engine.subscribe(listener)

    // Fire 3 dispatches synchronously — should coalesce into 1 listener call
    engine.dispatch({ type: 'setActivePanel', stackId: 's1', panelId: 'c2' })
    engine.dispatch({ type: 'setActivePanel', stackId: 's1', panelId: 'c1' })
    engine.dispatch({ type: 'resizeNode', nodeId: 'r1', sizes: [1.5, 0.5] })

    // State is updated synchronously
    const root = engine.getState().root as any
    expect(root.sizes).toEqual([1.5, 0.5])
    expect(root.children[0].activeIndex).toBe(0)

    // But listener is called only once (batched)
    expect(listener).not.toHaveBeenCalled()
    await new Promise((r) => setTimeout(r, 0))
    expect(listener).toHaveBeenCalledOnce()
  })

  it('does not notify listeners for unknown command types', async () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] },
    })
    const listener = vi.fn()
    engine.subscribe(listener)

    // Unknown command type hits default case — returns same state ref
    engine.dispatch({ type: 'nonexistent' as any })

    await new Promise((r) => setTimeout(r, 0))
    expect(listener).not.toHaveBeenCalled()
  })
})
