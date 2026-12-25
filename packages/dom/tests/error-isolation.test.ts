import { describe, it, expect, vi } from 'vitest'
import { createDomRenderer } from '../src/renderer'
import { createLayoutEngine } from '@dockista/core'
import { flushEngine, observePanels } from './helpers'

// a user mount/unmount/update callback (or registerPanel factory)
// that throws must never abort the render or the engine flush — it isolates per
// callback AND per node, reporting via onError instead of propagating.
describe('mount/unmount/update callback error isolation', () => {
  it('a throwing factory does not abort the render or a later engine flush — sibling nodes still mount', async () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'good1', panelType: 'ok' }] },
    })
    const renderer = createDomRenderer()
    renderer.registerPanel('boom', () => { throw new Error('factory exploded') })
    renderer.registerPanel('ok', (el) => { el.dataset.mounted = 'yes' })
    const container = document.createElement('div'); document.body.appendChild(container)

    expect(() => renderer.mount(container, engine)).not.toThrow()
    expect((container.querySelector('[data-panel-id="good1"]') as HTMLElement).dataset.mounted).toBe('yes')

    // Reload with a bad node sandwiched between two good ones: proves a throw for
    // 'bad' does not stop 'good2' (per-node isolation) and the flush still resolves.
    engine.dispatch({
      type: 'loadLayout',
      config: {
          root: {
            type: 'stack', id: 's1',
            children: [
              { type: 'panel', id: 'good1', panelType: 'ok' },
              { type: 'panel', id: 'bad', panelType: 'boom' },
              { type: 'panel', id: 'good2', panelType: 'ok' },
            ],
          },
        },
    })
    await expect(flushEngine()).resolves.toBeUndefined()

    expect((container.querySelector('[data-panel-id="good2"]') as HTMLElement).dataset.mounted).toBe('yes')
    // The bad node's content element still exists (element-creation semantics
    // survive a throwing factory) even though its factory never successfully ran.
    const badEl = container.querySelector('[data-panel-id="bad"]') as HTMLElement
    expect(badEl).toBeTruthy()
    expect(badEl.dataset.mounted).toBeUndefined()

    renderer.unmount()
  })

  it('onError(nodeId, err) receives the id and error of a throwing mount callback, and is not called for a successful one', () => {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'bad', panelType: 'a' },
          { type: 'panel', id: 'good', panelType: 'a' },
        ],
      },
    })
    const onError = vi.fn()
    const renderer = createDomRenderer({ onError })
    const err = new Error('mount exploded')
    renderer.registerPanel('a', (_el, node) => { if (node.id === 'bad') throw err })
    const container = document.createElement('div'); document.body.appendChild(container)

    renderer.mount(container, engine)

    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledWith('bad', err)

    renderer.unmount()
  })

  it("a throwing dispose does not prevent other panels' dispose, or renderer.unmount(), from completing", async () => {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'a' },
          { type: 'panel', id: 'c2', panelType: 'b' },
        ],
      },
    })
    const renderer = createDomRenderer()
    const unmounted: string[] = []
    const otherDispose = vi.fn()
    renderer.registerPanel('a', (_el, node) => ({
      dispose: () => {
        unmounted.push(node.id)
        throw new Error('c1 dispose boom')
      },
    }))
    renderer.registerPanel('b', (_el, node) => ({
      dispose: () => {
        unmounted.push(node.id)
        otherDispose()
      },
    }))
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    engine.dispatch({ type: 'removeNode', nodeId: 'c1' })
    engine.dispatch({ type: 'removeNode', nodeId: 'c2' })
    await expect(flushEngine()).resolves.toBeUndefined()

    // Both panels disposed despite c1's dispose throwing — per-node isolation.
    expect(unmounted).toEqual(expect.arrayContaining(['c1', 'c2']))
    expect(otherDispose).toHaveBeenCalledTimes(1)

    expect(() => renderer.unmount()).not.toThrow()
  })

  it('a throwing update does not abort the flush or stop other panels updating', async () => {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'a', panelState: { n: 1 } },
          { type: 'panel', id: 'c2', panelType: 'b', panelState: { n: 1 } },
        ],
      },
    })
    const renderer = createDomRenderer()
    const otherUpdate = vi.fn()
    renderer.registerPanel('a', () => ({ update: () => { throw new Error('update boom') } }))
    renderer.registerPanel('b', () => ({ update: otherUpdate }))
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    engine.dispatch({ type: 'setPanelState', nodeId: 'c1', state: { n: 2 } })
    engine.dispatch({ type: 'setPanelState', nodeId: 'c2', state: { n: 2 } })
    await expect(flushEngine()).resolves.toBeUndefined()

    expect(otherUpdate).toHaveBeenCalledOnce()

    renderer.unmount()
  })

  it("a panel whose factory succeeded is not re-mounted when a DIFFERENT type's factory throws on the same render", async () => {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'ok' },
          { type: 'panel', id: 'c2', panelType: 'boom' },
        ],
      },
    })
    const renderer = createDomRenderer()
    const succeeded = vi.fn()
    renderer.registerPanel('ok', succeeded)
    let thrown = false
    renderer.registerPanel('boom', () => {
      if (!thrown) { thrown = true; throw new Error('once') }
    })
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    expect(succeeded).toHaveBeenCalledTimes(1)

    // A later, unrelated render (title change) must NOT re-run mount for c1 just
    // because c2's factory threw on the first attempt. A node is marked mounted after
    // its first attempt, so nothing is retried and nothing double-instantiates.
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'c1', title: 'retry trigger' })
    await flushEngine()
    expect(succeeded).toHaveBeenCalledTimes(1)

    renderer.unmount()
  })

  it('re-registering a panelType replaces the previous factory rather than adding a second owner', () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] },
    })
    const renderer = createDomRenderer()
    const first = vi.fn()
    const second = vi.fn()
    renderer.registerPanel('a', first)
    renderer.registerPanel('a', second)
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    // Only the latest registration owns the panel — two owners would each produce a
    // handle for the same panel id and the second would orphan the first's dispose.
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)

    renderer.unmount()
  })

  it('does NOT retry a factory that threw on a later render (once-per-lifetime holds even for a failed first attempt; no auto-retry)', async () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'flaky' }] },
    })
    const renderer = createDomRenderer()
    let attempts = 0
    renderer.registerPanel('flaky', () => {
      attempts++
      throw new Error('always fails')
    })
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    expect(attempts).toBe(1)
    const el1 = container.querySelector('[data-panel-id="c1"]') as HTMLElement

    // Two further unrelated renders must NOT re-invoke the factory: once-per-lifetime
    // means the node is marked mounted after its first attempt regardless of
    // whether a callback threw — retry was removed because it double-invokes any
    // callback on the node that already succeeded.
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'c1', title: 'retry trigger' })
    await flushEngine()
    expect(attempts).toBe(1)

    engine.dispatch({ type: 'setPanelTitle', nodeId: 'c1', title: 'again' })
    await flushEngine()
    expect(attempts).toBe(1)

    const el2 = container.querySelector('[data-panel-id="c1"]') as HTMLElement
    expect(el2).toBe(el1) // same content element throughout (node identity sacred)

    renderer.unmount()
  })

  it('a factory is invoked exactly once per panel and its dispose exactly once — no double-instantiation, no orphaned handle', async () => {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'a' },
          { type: 'panel', id: 'c2', panelType: 'boom' },
        ],
      },
    })
    const renderer = createDomRenderer()
    const dispose = vi.fn()
    const factory = vi.fn(() => ({ dispose }))
    renderer.registerPanel('a', factory)
    let thrown = false
    renderer.registerPanel('boom', () => {
      if (!thrown) { thrown = true; throw new Error('sibling boom') }
    })
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    expect(factory).toHaveBeenCalledTimes(1)

    // A node is marked mounted after its first attempt, so an unrelated later render
    // never re-invokes an already-succeeded factory (which would overwrite and leak
    // the first handle's dispose).
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'c1', title: 'retry trigger' })
    await flushEngine()
    expect(factory).toHaveBeenCalledTimes(1)

    engine.dispatch({ type: 'removeNode', nodeId: 'c1' })
    await flushEngine()
    expect(dispose).toHaveBeenCalledTimes(1) // only ever one instance to dispose

    renderer.unmount()
  })

  it('unmount() disposes every registered factory (isolated from a throw) and clears the disposer map', () => {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'ok' },
          { type: 'panel', id: 'c2', panelType: 'boom' },
        ],
      },
    })
    const onError = vi.fn()
    const renderer = createDomRenderer({ onError })
    const disposeOk = vi.fn()
    renderer.registerPanel('ok', () => ({ dispose: disposeOk }))
    renderer.registerPanel('boom', () => ({ dispose: () => { throw new Error('dispose boom') } }))
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    expect(() => renderer.unmount()).not.toThrow()
    expect(disposeOk).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledWith('c2', expect.any(Error))

    // Re-mounting must start clean — no stale disposer from the torn-down instance
    // fires again on the next unmount.
    const container2 = document.createElement('div'); document.body.appendChild(container2)
    const engine2 = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'ok' }] },
    })
    renderer.mount(container2, engine2)
    renderer.unmount()
    expect(disposeOk).toHaveBeenCalledTimes(2) // once per real mount, not a stale replay
  })
})
