import { describe, it, expect, vi } from 'vitest'
import { createLayoutEngine } from '../src/engine'

describe('createLayoutEngine', () => {
  it('creates engine with empty state', () => {
    const engine = createLayoutEngine()
    expect(engine.getState().root).toBeNull()
  })

  it('creates engine from config', () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', panelType: 'chart' }] },
    })
    expect(engine.getState().root!.id).toBe('s1')
  })

  it('has a unique instanceId', () => {
    const a = createLayoutEngine()
    const b = createLayoutEngine()
    expect(a.instanceId).toBeTruthy()
    expect(a.instanceId).not.toBe(b.instanceId)
  })

  it('dispatches commands and notifies subscribers', async () => {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'a' },
          { type: 'panel', id: 'c2', panelType: 'b' },
        ],
      },
    })
    const listener = vi.fn()
    engine.subscribe(listener)
    engine.dispatch({ type: 'setActivePanel', stackId: 's1', panelId: 'c2' })
    // State updates immediately
    expect((engine.getState().root as any).activeIndex).toBe(1)
    // Listeners are notified asynchronously (RAF-batched, microtask in test env)
    await new Promise((r) => setTimeout(r, 0))
    expect(listener).toHaveBeenCalledOnce()
  })

  it('unsubscribe stops notifications', () => {
    const engine = createLayoutEngine()
    const listener = vi.fn()
    const unsub = engine.subscribe(listener)
    unsub()
    engine.dispatch({ type: 'restore' })
    expect(listener).not.toHaveBeenCalled()
  })

  // a no-op dispatch (setActivePanel to the already-active index) must not schedule
  // a notification at all — state stays the identical reference and no rAF is queued.
  it('does not notify subscribers for a no-op dispatch', async () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] },
    })
    const before = engine.getState()
    const listener = vi.fn()
    engine.subscribe(listener)
    engine.dispatch({ type: 'setActivePanel', stackId: 's1', panelId: 'c1' }) // already active
    expect(engine.getState()).toBe(before)
    await new Promise((r) => setTimeout(r, 0))
    expect(listener).not.toHaveBeenCalled()
  })

  // one subscriber throwing must not stop other subscribers from being notified.
  it('isolates a throwing subscriber so later subscribers still fire', async () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] },
    })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const throwing = vi.fn(() => { throw new Error('boom') })
    const healthy = vi.fn()
    engine.subscribe(throwing)
    engine.subscribe(healthy)
    engine.dispatch({ type: 'setActivePanel', stackId: 's1', panelId: 'c1' })
    // dispatch a real change so a notification actually fires
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'c1', title: 'Renamed' })
    await new Promise((r) => setTimeout(r, 0))
    expect(throwing).toHaveBeenCalledOnce()
    expect(healthy).toHaveBeenCalledOnce()
    errorSpy.mockRestore()
  })

  // destroy() cancels the pending rAF and clears listeners — a dispatch queued
  // before destroy must not deliver after destroy, and post-destroy dispatches are inert.
  it('destroy() cancels the pending flush and stops future notifications', async () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] },
    })
    const listener = vi.fn()
    engine.subscribe(listener)
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'c1', title: 'Renamed' }) // schedules a flush
    engine.destroy()
    await new Promise((r) => setTimeout(r, 0))
    expect(listener).not.toHaveBeenCalled() // queued dispatch never delivered

    // Post-destroy dispatch must not schedule/flush either.
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'c1', title: 'Again' })
    await new Promise((r) => setTimeout(r, 0))
    expect(listener).not.toHaveBeenCalled()
  })

  // Coalescing: multiple dispatches in one frame deliver ONE notification whose 2nd
  // argument is an array containing every command that was coalesced.
  it('delivers all coalesced commands as an array in a single notification', async () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [
        { type: 'panel', id: 'c1', panelType: 'a' },
        { type: 'panel', id: 'c2', panelType: 'b' },
      ] },
    })
    const listener = vi.fn()
    engine.subscribe(listener)
    const cmd1 = { type: 'setActivePanel', stackId: 's1', panelId: 'c2' } as const
    const cmd2 = { type: 'setPanelTitle', nodeId: 'c1', title: 'Renamed' } as const
    engine.dispatch(cmd1)
    engine.dispatch(cmd2)
    await new Promise((r) => setTimeout(r, 0))
    expect(listener).toHaveBeenCalledOnce()
    const [, commands] = listener.mock.calls[0]
    expect(Array.isArray(commands)).toBe(true)
    expect(commands).toEqual([cmd1, cmd2])
  })

  it('findNode delegates to tree util', () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'x' }] },
    })
    expect(engine.findNode('c1')?.type).toBe('panel')
    expect(engine.findNode('nope')).toBeUndefined()
  })

  it('getPath delegates to tree util', () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'x' }] },
    })
    expect(engine.getPath('c1')).toEqual(['s1', 'c1'])
  })
})
