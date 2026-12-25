import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig, LayoutNode, PanelNode } from '@dockista/core'
import { createPopoutManager } from '../src/popout-manager'

// Walk the runtime tree and collect every component node (test helper).
function allComponents(node: LayoutNode | null | undefined): PanelNode[] {
  if (!node) return []
  if (node.type === 'panel') return [node]
  if ('children' in node) return node.children.flatMap(allComponents)
  return []
}

// The real channel is BroadcastChannel-backed (async, cross-realm). For these tests we
// need a synchronous, inspectable channel so we can (a) read the exact message the
// manager sends and (b) simulate the child window's 'ready' handshake without a real
// second window. vi.hoisted keeps the fake reachable from both the mock factory
// (hoisted above imports) and the test bodies below.
const { fakeChannel } = vi.hoisted(() => {
  const handlers = new Set<(msg: unknown) => void>()
  const sent: unknown[] = []
  const receivedIds: string[] = []
  return {
    fakeChannel: {
      sent,
      receivedIds,
      send(msg: unknown) {
        sent.push(msg)
        for (const h of handlers) h(msg)
      },
      onMessage(h: (msg: unknown) => void) {
        handlers.add(h)
        return () => handlers.delete(h)
      },
      close() {},
      reset() {
        handlers.clear()
        sent.length = 0
        receivedIds.length = 0
      },
    },
  }
})

vi.mock('../src/channel', () => ({
  // Records the id each manager was constructed with (single shared bus underneath —
  // fine for these tests, which only need to assert on the id, not real cross-channel
  // isolation) so tests can prove two managers resolved to the SAME channel id.
  createPopoutChannel: (id: string) => {
    fakeChannel.receivedIds.push(id)
    return fakeChannel
  },
}))

function stubWindowOpen() {
  return vi.spyOn(window, 'open').mockReturnValue({ closed: false, close: vi.fn() } as unknown as Window)
}

describe('createPopoutManager', () => {
  beforeEach(() => {
    fakeChannel.reset()
    sessionStorage.clear()
  })

  // vi.spyOn(window, 'open') isn't auto-restored between tests in this config, so a
  // leftover spy from one test wraps the next test's spy and double-counts calls.
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('serializes only the popped node subtree, not the whole layout', () => {
    const engine = createLayoutEngine({
      root: {
        type: 'row',
        id: 'root',
        children: [
          { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b' }] },
        ],
      },
    })
    stubWindowOpen()

    const manager = createPopoutManager(engine)
    manager.popout('s2')

    // Simulate the child window signaling readiness — this is what triggers the
    // manager to actually send the stored config over the channel.
    const childId = `${engine.instanceId}-s2`
    fakeChannel.send({ type: 'ready', instanceId: childId })

    const popoutMsg = fakeChannel.sent.find(
      (m): m is { type: 'popout'; instanceId: string; config: LayoutConfig } =>
        typeof m === 'object' && m !== null && (m as { type?: string }).type === 'popout',
    )
    expect(popoutMsg).toBeTruthy()

    const root = popoutMsg!.config.root
    expect(root?.id).toBe('s2')
    expect(root?.type).toBe('stack')
    // Only s2's own subtree (c2) may be present — s1/c1 must not leak into the child config.
    const serialized = JSON.stringify(root)
    expect(serialized).toContain('c2')
    expect(serialized).not.toContain('s1')
    expect(serialized).not.toContain('c1')
  })

  it('popping out a single COMPONENT wraps it in a stack so the child has a header', () => {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1', activeIndex: 0,
        children: [
          { type: 'panel', id: 'blotter', panelType: 'a', title: 'Order Blotter' },
          { type: 'panel', id: 'exec', panelType: 'b', title: 'Executions' },
        ],
      },
    })
    stubWindowOpen()

    const manager = createPopoutManager(engine)
    manager.popout('blotter') // pop out ONE tab, not the stack

    const childId = `${engine.instanceId}-blotter`
    fakeChannel.send({ type: 'ready', instanceId: childId })

    const popoutMsg = fakeChannel.sent.find(
      (m): m is { type: 'popout'; instanceId: string; config: LayoutConfig } =>
        typeof m === 'object' && m !== null && (m as { type?: string }).type === 'popout',
    )
    const root = popoutMsg!.config.root as { type: string; children: { id: string; panelType: string }[] }
    // Wrapped in a stack (so the child renders with a header/tab), containing ONLY the
    // popped component — the sibling 'exec' tab must NOT come along.
    expect(root.type).toBe('stack')
    expect(root.children).toHaveLength(1)
    expect(root.children[0].id).toBe('blotter')
    const serialized = JSON.stringify(root)
    expect(serialized).toContain('Order Blotter')
    expect(serialized).not.toContain('exec')
    expect(serialized).not.toContain('Executions')
  })

  it('removes only the popped subtree from the parent tree — sibling nodes are untouched', () => {
    const engine = createLayoutEngine({
      root: {
        type: 'row',
        id: 'root',
        children: [
          { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'Keep Me' }] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b' }] },
        ],
      },
    })
    stubWindowOpen()

    const manager = createPopoutManager(engine)
    manager.popout('s2')
    fakeChannel.send({ type: 'ready', instanceId: `${engine.instanceId}-s2` })

    // The popped subtree is gone from the parent's live tree...
    expect(engine.findNode('s2')).toBeUndefined()
    expect(engine.findNode('c2')).toBeUndefined()

    // ...but the untouched sibling subtree, and its real component data, remain.
    const c1 = engine.findNode('c1') as PanelNode | undefined
    expect(c1).toBeTruthy()
    expect(c1!.panelType).toBe('a')
    expect(c1!.title).toBe('Keep Me')
    const root = engine.findNode('root')
    expect(root && 'children' in root ? root.children.map((c) => c.id) : []).toEqual(['s1'])
  })

  it('builds the child URL with the URL API, preserving existing query + hash', () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] },
    })
    const openSpy = stubWindowOpen()

    const manager = createPopoutManager(engine, { popoutUrl: 'https://app.example/x?foo=1#frag' })
    manager.popout('s1')

    expect(openSpy).toHaveBeenCalledTimes(1)
    const calledUrl = openSpy.mock.calls[0]![0] as string
    const u = new URL(calledUrl)

    expect(u.searchParams.get('dk-popout')).toBe(engine.instanceId)
    expect(u.searchParams.get('dk-node')).toBe('s1')
    // Pre-existing query param and hash must survive.
    expect(u.searchParams.get('foo')).toBe('1')
    expect(u.hash).toBe('#frag')
  })

  describe('popin restore', () => {
    it('restores the REAL component (type/title/state) at its original location, not a placeholder', () => {
      const engine = createLayoutEngine({
        root: {
          type: 'row',
          id: 'root',
          children: [
            {
              type: 'stack',
              id: 's1',
              children: [
                { type: 'panel', id: 'c0', panelType: 'grid', title: 'Grid' },
                { type: 'panel', id: 'c1', panelType: 'chart', title: 'My Chart', panelState: { zoom: 3 } },
              ],
            },
          ],
        },
      })
      stubWindowOpen()

      const manager = createPopoutManager(engine)
      manager.popout('c1')
      const childId = `${engine.instanceId}-c1`

      // ready → parent sends the subtree config and removes c1 from the parent.
      fakeChannel.send({ type: 'ready', instanceId: childId })
      expect(engine.findNode('c1')).toBeUndefined()

      const popoutMsg = fakeChannel.sent.find(
        (m): m is { type: 'popout'; instanceId: string; config: LayoutConfig } =>
          typeof m === 'object' && m !== null && (m as { type?: string }).type === 'popout',
      )
      expect(popoutMsg).toBeTruthy()

      // Simulate the child window closing: it sends back its final state (the config
      // it was given, as its pagehide handler would).
      fakeChannel.send({ type: 'popin', instanceId: childId, config: popoutMsg!.config })

      // The REAL component is back — same id, real panelType/title/state.
      const restored = engine.findNode('c1') as PanelNode | undefined
      expect(restored).toBeTruthy()
      expect(restored!.type).toBe('panel')
      expect(restored!.panelType).toBe('chart')
      expect(restored!.title).toBe('My Chart')
      expect(restored!.panelState).toEqual({ zoom: 3 })

      // Restored at its original location: back inside stack s1 next to c0.
      const s1 = engine.findNode('s1')
      expect(s1?.type).toBe('stack')
      expect((s1 as { children: readonly PanelNode[] }).children.map((c) => c.id)).toContain('c1')

      // No placeholder leaked anywhere in the tree.
      const comps = allComponents(engine.getState().root)
      expect(comps.some((c) => c.panelType === 'popin')).toBe(false)
      expect(comps.some((c) => c.title === 'Restored Panel')).toBe(false)
    })

    // Helper: drive a full popout -> child-close(popin) round-trip for `nodeId`.
    function roundTrip(engine: ReturnType<typeof createLayoutEngine>, manager: ReturnType<typeof createPopoutManager>, nodeId: string) {
      manager.popout(nodeId)
      const childId = `${engine.instanceId}-${nodeId}`
      fakeChannel.send({ type: 'ready', instanceId: childId })
      const popoutMsg = fakeChannel.sent.find(
        (m): m is { type: 'popout'; instanceId: string; config: LayoutConfig } =>
          typeof m === 'object' && m !== null && (m as { type?: string }).type === 'popout',
      )
      fakeChannel.send({ type: 'popin', instanceId: childId, config: popoutMsg!.config })
    }

    it('restores a popped tab to its EXACT original index in the same stack', () => {
      const engine = createLayoutEngine({
        root: {
          type: 'stack', id: 's1', activeIndex: 0,
          children: [
            { type: 'panel', id: 'blotter', panelType: 'a', title: 'Order Blotter' },
            { type: 'panel', id: 'exec', panelType: 'b', title: 'Executions' },
          ],
        },
      })
      stubWindowOpen()
      const manager = createPopoutManager(engine)

      roundTrip(engine, manager, 'blotter') // pop out the first tab, then close/restore

      // blotter is back in s1 at its original index 0 (before exec), not appended after.
      const s1 = engine.findNode('s1') as { children: readonly PanelNode[] }
      expect(s1.children.map((c) => c.id)).toEqual(['blotter', 'exec'])
    })

    it('restores a popped LAST tab as a sibling stack at its original position (stack collapsed)', () => {
      const engine = createLayoutEngine({
        root: {
          type: 'row', id: 'root', sizes: [1, 1],
          children: [
            { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'blotter', panelType: 'a', title: 'Order Blotter' }] },
            { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'exec', panelType: 'b', title: 'Executions' }] },
          ],
        },
      })
      stubWindowOpen()
      const manager = createPopoutManager(engine)

      roundTrip(engine, manager, 'blotter') // the ONLY tab in s1 -> s1 collapses on removal

      const restored = engine.findNode('blotter') as PanelNode | undefined
      expect(restored).toBeTruthy()
      // blotter must NOT be merged into s2; it returns as its own stack at index 0 of the
      // root row (its stack's original position), so exec stays alone in its own stack.
      const rootRow = engine.getState().root as unknown as {
        type: string
        children: readonly { type: string; children?: readonly PanelNode[] }[]
      }
      expect(rootRow.type).toBe('row')
      const stackWithBlotter = rootRow.children.find((s) => s.children?.some((c) => c.id === 'blotter'))!
      const stackWithExec = rootRow.children.find((s) => s.children?.some((c) => c.id === 'exec'))!
      expect(stackWithBlotter).not.toBe(stackWithExec) // separate stacks — not merged
      expect(rootRow.children.indexOf(stackWithBlotter)).toBe(0) // original position (left of exec)
    })

    it('restores every component of a popped-out stack subtree', () => {
      const engine = createLayoutEngine({
        root: {
          type: 'row',
          id: 'root',
          children: [
            { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'keep', panelType: 'grid' }] },
            {
              type: 'stack',
              id: 's2',
              children: [
                { type: 'panel', id: 'a', panelType: 'chart', title: 'A' },
                { type: 'panel', id: 'b', panelType: 'table', title: 'B' },
              ],
            },
          ],
        },
      })
      stubWindowOpen()

      const manager = createPopoutManager(engine)
      manager.popout('s2')
      const childId = `${engine.instanceId}-s2`
      fakeChannel.send({ type: 'ready', instanceId: childId })

      const popoutMsg = fakeChannel.sent.find(
        (m): m is { type: 'popout'; instanceId: string; config: LayoutConfig } =>
          typeof m === 'object' && m !== null && (m as { type?: string }).type === 'popout',
      )
      fakeChannel.send({ type: 'popin', instanceId: childId, config: popoutMsg!.config })

      const a = engine.findNode('a') as PanelNode | undefined
      const b = engine.findNode('b') as PanelNode | undefined
      expect(a?.panelType).toBe('chart')
      expect(b?.panelType).toBe('table')
      const comps = allComponents(engine.getState().root)
      expect(comps.some((c) => c.panelType === 'popin' || c.title === 'Restored Panel')).toBe(false)
    })

    it('a malformed child config does not crash the parent and leaves the layout intact', () => {
      const engine = createLayoutEngine({
        root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] },
      })
      stubWindowOpen()
      const manager = createPopoutManager(engine)

      expect(() =>
        fakeChannel.send({ type: 'popin', instanceId: 'bogus', config: { root: { type: 'nonsense' } } }),
      ).not.toThrow()
      // Layout untouched.
      expect(engine.findNode('c1')).toBeTruthy()
      void manager
    })

    it('popin() closes the child window but does NOT broadcast the parent own state', () => {
      const engine = createLayoutEngine({
        root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] },
      })
      const win = { closed: false, close: vi.fn() } as unknown as Window
      vi.spyOn(window, 'open').mockReturnValue(win)

      const manager = createPopoutManager(engine)
      manager.popout('s1')
      const childId = `${engine.instanceId}-s1`

      manager.popin(childId)

      // The parent must not post any 'popin' message — the child owns that.
      const popinMsgs = fakeChannel.sent.filter(
        (m) => typeof m === 'object' && m !== null && (m as { type?: string }).type === 'popin',
      )
      expect(popinMsgs.length).toBe(0)
      expect(win.close).toHaveBeenCalledTimes(1)
    })
  })

  describe('ready handshake', () => {
    function makeEngineAndWindow() {
      const engine = createLayoutEngine({
        root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] },
      })
      const win = { closed: false, close: vi.fn() } as unknown as Window
      vi.spyOn(window, 'open').mockReturnValue(win)
      return { engine, win }
    }

    afterEach(() => {
      vi.useRealTimers()
    })

    it('leaves the node in place and never removes it before ready arrives', () => {
      const { engine } = makeEngineAndWindow()
      const manager = createPopoutManager(engine)
      manager.popout('s1')

      // Node must NOT be removed just because popout() was called — only once the
      // child confirms readiness. This is the crux of the data-loss bug: removing
      // eagerly loses the content if the child never comes up.
      expect(engine.findNode('s1')).toBeTruthy()
    })

    it('rolls back on ready-timeout: node stays, listener unsubscribed, child window closed', () => {
      vi.useFakeTimers()
      const { engine, win } = makeEngineAndWindow()
      const manager = createPopoutManager(engine)
      manager.popout('s1')
      const childId = `${engine.instanceId}-s1`

      // Child never sends 'ready'. Advance past the deadline.
      vi.advanceTimersByTime(10_000)

      // No data loss: node is still exactly where it was.
      expect(engine.findNode('s1')).toBeTruthy()
      // Child window given up on.
      expect(win.close).toHaveBeenCalledTimes(1)

      // A late 'ready' must be a no-op: listener was unsubscribed and pendingConfigs
      // cleared, so nothing gets sent and the node is still not removed.
      const sentBefore = fakeChannel.sent.length
      fakeChannel.send({ type: 'ready', instanceId: childId })
      expect(fakeChannel.sent.length).toBe(sentBefore + 1) // only the 'ready' probe itself was recorded
      const popoutMsg = fakeChannel.sent.find(
        (m) => typeof m === 'object' && m !== null && (m as { type?: string }).type === 'popout',
      )
      expect(popoutMsg).toBeUndefined()
      expect(engine.findNode('s1')).toBeTruthy()
    })

    it('sends config, removes the node, and cancels the rollback when ready arrives in time', () => {
      vi.useFakeTimers()
      const { engine, win } = makeEngineAndWindow()
      const manager = createPopoutManager(engine)
      manager.popout('s1')
      const childId = `${engine.instanceId}-s1`

      fakeChannel.send({ type: 'ready', instanceId: childId })

      const popoutMsg = fakeChannel.sent.find(
        (m): m is { type: 'popout'; instanceId: string; config: LayoutConfig } =>
          typeof m === 'object' && m !== null && (m as { type?: string }).type === 'popout',
      )
      expect(popoutMsg).toBeTruthy()
      expect(popoutMsg!.instanceId).toBe(childId)
      expect(engine.findNode('s1')).toBeUndefined()

      // The rollback timeout must have been cleared — advancing well past the
      // deadline must NOT close the (already-ready) child window nor touch the layout.
      vi.advanceTimersByTime(60_000)
      expect(win.close).not.toHaveBeenCalled()
      expect(engine.findNode('s1')).toBeUndefined()
    })

    it('destroy() cancels an in-flight ready-deadline instead of leaking the timer', () => {
      vi.useFakeTimers()
      const { engine, win } = makeEngineAndWindow()
      const manager = createPopoutManager(engine)
      manager.popout('s1')

      manager.destroy() // no ready, no timeout yet — deadline is still pending

      // Nothing left to fire: advancing well past the deadline must not touch the
      // (already force-closed by destroy) window again or crash.
      const closeCallsAfterDestroy = (win.close as ReturnType<typeof vi.fn>).mock.calls.length
      vi.advanceTimersByTime(60_000)
      expect((win.close as ReturnType<typeof vi.fn>).mock.calls.length).toBe(closeCallsAfterDestroy)
    })
  })

  describe('stable instance id across reload', () => {
    it('without persistInstanceId, each manager still gets a fresh channel id (unchanged default)', () => {
      const engine = createLayoutEngine({ root: { type: 'stack', id: 's1', children: [] } })
      const manager = createPopoutManager(engine)
      expect(fakeChannel.receivedIds.at(-1)).toBe(engine.instanceId)
      manager.destroy()
    })

    it('two managers created with persistInstanceId (simulating a reload) resolve to the SAME channel id', () => {
      const engineA = createLayoutEngine({ root: { type: 'stack', id: 's1', children: [] } })
      const managerA = createPopoutManager(engineA, { persistInstanceId: true })
      const idA = fakeChannel.receivedIds.at(-1)

      // Simulate a parent reload: the page unloads, sessionStorage survives, in-memory
      // engine/manager state does not — a brand-new engine (fresh, different instanceId) and a
      // brand-new manager are constructed, just like on page load.
      window.dispatchEvent(new Event('pagehide'))
      const engineB = createLayoutEngine({ root: { type: 'stack', id: 's1', children: [] } })
      const managerB = createPopoutManager(engineB, { persistInstanceId: true })
      const idB = fakeChannel.receivedIds.at(-1)

      expect(engineA.instanceId).not.toBe(engineB.instanceId)
      expect(idA).toBeTruthy()
      expect(idB).toBe(idA) // rejoins the SAME dk-popout-<id> channel

      managerA.destroy()
      managerB.destroy()
    })

    it('a string persistInstanceId scopes the sessionStorage key, isolating two layouts on one page', () => {
      const engine1 = createLayoutEngine({ root: { type: 'stack', id: 's1', children: [] } })
      const manager1 = createPopoutManager(engine1, { persistInstanceId: 'layout-1' })
      const id1 = fakeChannel.receivedIds.at(-1)

      const engine2 = createLayoutEngine({ root: { type: 'stack', id: 's1', children: [] } })
      const manager2 = createPopoutManager(engine2, { persistInstanceId: 'layout-2' })
      const id2 = fakeChannel.receivedIds.at(-1)

      expect(id1).not.toBe(id2)

      manager1.destroy()
      manager2.destroy()
    })
  })

  describe('closed-window recovery', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('recovers a hard-closed child\'s node from its captured popout-time config', () => {
      vi.useFakeTimers()
      const engine = createLayoutEngine({
        root: {
          type: 'stack',
          id: 's1',
          children: [{ type: 'panel', id: 'c1', panelType: 'chart', title: 'My Chart', panelState: { zoom: 3 } }],
        },
      })
      const win = { closed: false, close: vi.fn() } as unknown as Window
      vi.spyOn(window, 'open').mockReturnValue(win)

      const manager = createPopoutManager(engine)
      manager.popout('s1')
      const childId = `${engine.instanceId}-s1`
      fakeChannel.send({ type: 'ready', instanceId: childId })
      expect(engine.findNode('s1')).toBeUndefined() // popped out of the parent

      // The child window is hard-closed (OS close, crash) WITHOUT ever sending its
      // pagehide popin.
      ;(win as { closed: boolean }).closed = true

      // Advance past the watcher's poll interval.
      vi.advanceTimersByTime(2000)

      // Recovered from the captured config — the REAL component, not a placeholder.
      const restored = engine.findNode('c1') as PanelNode | undefined
      expect(restored).toBeTruthy()
      expect(restored!.panelType).toBe('chart')
      expect(restored!.title).toBe('My Chart')
      expect(restored!.panelState).toEqual({ zoom: 3 })

      manager.destroy()
    })

    it('does not touch the layout while the child window is still open', () => {
      vi.useFakeTimers()
      const engine = createLayoutEngine({
        root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] },
      })
      const win = { closed: false, close: vi.fn() } as unknown as Window
      vi.spyOn(window, 'open').mockReturnValue(win)
      const manager = createPopoutManager(engine)
      manager.popout('s1')
      fakeChannel.send({ type: 'ready', instanceId: `${engine.instanceId}-s1` })

      vi.advanceTimersByTime(5000)
      expect(engine.findNode('c1')).toBeUndefined() // still popped out — nothing to recover

      manager.destroy()
    })

    it('destroy() clears the closed-window watcher interval', () => {
      vi.useFakeTimers()
      const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval')
      const engine = createLayoutEngine({ root: { type: 'stack', id: 's1', children: [] } })
      const manager = createPopoutManager(engine)

      manager.destroy()

      expect(clearIntervalSpy).toHaveBeenCalled()
    })
  })

  describe('watcher vs. delayed popin race', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('a popin arriving during the grace period wins with the REAL final state, not the stale snapshot', () => {
      vi.useFakeTimers()
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const engine = createLayoutEngine({
        root: {
          type: 'stack',
          id: 's1',
          children: [{ type: 'panel', id: 'c1', panelType: 'chart', title: 'My Chart', panelState: { zoom: 3 } }],
        },
      })
      const win = { closed: false, close: vi.fn() } as unknown as Window
      vi.spyOn(window, 'open').mockReturnValue(win)

      const manager = createPopoutManager(engine)
      manager.popout('s1')
      const childId = `${engine.instanceId}-s1`
      fakeChannel.send({ type: 'ready', instanceId: childId })
      const popoutMsg = fakeChannel.sent.find(
        (m): m is { type: 'popout'; instanceId: string; config: LayoutConfig } =>
          typeof m === 'object' && m !== null && (m as { type?: string }).type === 'popout',
      )!
      expect(engine.findNode('s1')).toBeUndefined() // popped out of the parent

      // The child's browsing context tears down (`.closed` flips true) BEFORE its
      // pagehide-triggered popin message is actually delivered (BroadcastChannel
      // delivery is async — see child-window.ts).
      ;(win as { closed: boolean }).closed = true

      // Advance past exactly one watcher poll tick: the watcher observes `.closed`
      // and starts its grace timer, but must NOT restore yet.
      vi.advanceTimersByTime(1000)
      expect(engine.findNode('c1')).toBeUndefined()

      // The REAL popin — carrying the user's actual final edits — arrives during
      // the grace window. `s1` is a stack, so the edit lives on its child component.
      const realConfig = JSON.parse(JSON.stringify(popoutMsg.config)) as LayoutConfig
      const realRoot = realConfig.root as unknown as { children: Array<{ panelState?: unknown }> }
      realRoot.children[0]!.panelState = { zoom: 99 }
      fakeChannel.send({ type: 'popin', instanceId: childId, config: realConfig })

      // The REAL final state won.
      let restored = engine.findNode('c1') as PanelNode | undefined
      expect(restored).toBeTruthy()
      expect(restored!.panelState).toEqual({ zoom: 99 })

      // Advance well past where the (now-cancelled) grace timer would have fired —
      // it must NOT overwrite the real state with the stale popout-time snapshot,
      // and must NOT produce a duplicate node or a swallowed duplicate-id warning.
      vi.advanceTimersByTime(5000)
      restored = engine.findNode('c1') as PanelNode | undefined
      expect(restored!.panelState).toEqual({ zoom: 99 })
      const comps = allComponents(engine.getState().root).filter((c) => c.id === 'c1')
      expect(comps.length).toBe(1)
      expect(warnSpy).not.toHaveBeenCalled()

      manager.destroy()
    })

    it('hard-kill: no popin ever arrives, so the stale snapshot is restored after the grace period (existing behavior preserved)', () => {
      vi.useFakeTimers()
      const engine = createLayoutEngine({
        root: {
          type: 'stack',
          id: 's1',
          children: [{ type: 'panel', id: 'c1', panelType: 'chart', title: 'My Chart', panelState: { zoom: 3 } }],
        },
      })
      const win = { closed: false, close: vi.fn() } as unknown as Window
      vi.spyOn(window, 'open').mockReturnValue(win)

      const manager = createPopoutManager(engine)
      manager.popout('s1')
      const childId = `${engine.instanceId}-s1`
      fakeChannel.send({ type: 'ready', instanceId: childId })
      expect(engine.findNode('s1')).toBeUndefined()

      // Hard-killed (crash / force-quit): `.closed` flips true and no popin ever
      // follows.
      ;(win as { closed: boolean }).closed = true

      // One watcher tick: observed closed, grace timer started, not yet restored.
      vi.advanceTimersByTime(1000)
      expect(engine.findNode('c1')).toBeUndefined()

      // Past the grace period: falls back to the captured popout-time snapshot.
      vi.advanceTimersByTime(1000)
      const restored = engine.findNode('c1') as PanelNode | undefined
      expect(restored).toBeTruthy()
      expect(restored!.panelType).toBe('chart')
      expect(restored!.title).toBe('My Chart')
      expect(restored!.panelState).toEqual({ zoom: 3 })

      manager.destroy()
    })

    it('destroy() clears pending grace timers (no leak)', () => {
      vi.useFakeTimers()
      const engine = createLayoutEngine({
        root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] },
      })
      const win = { closed: false, close: vi.fn() } as unknown as Window
      vi.spyOn(window, 'open').mockReturnValue(win)

      const manager = createPopoutManager(engine)
      manager.popout('s1')
      const childId = `${engine.instanceId}-s1`
      fakeChannel.send({ type: 'ready', instanceId: childId })
      ;(win as { closed: boolean }).closed = true

      // Watcher tick starts the grace timer, then destroy() runs before it fires.
      vi.advanceTimersByTime(1000)
      manager.destroy()

      // Advancing well past the grace period must not restore anything — the timer
      // was cleared, not just orphaned.
      vi.advanceTimersByTime(5000)
      expect(engine.findNode('c1')).toBeUndefined()
    })
  })

  describe('destroy() drains in-flight popin before closing the channel', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('does not close the channel synchronously, giving an in-flight popin a chance to be processed first', () => {
      vi.useFakeTimers()
      const engine = createLayoutEngine({
        root: {
          type: 'stack',
          id: 's1',
          children: [{ type: 'panel', id: 'c1', panelType: 'chart', title: 'T' }],
        },
      })
      const win = { closed: false, close: vi.fn() } as unknown as Window
      vi.spyOn(window, 'open').mockReturnValue(win)

      const manager = createPopoutManager(engine)
      manager.popout('s1')
      const childId = `${engine.instanceId}-s1`
      fakeChannel.send({ type: 'ready', instanceId: childId })
      expect(engine.findNode('s1')).toBeUndefined()

      const popoutMsg = fakeChannel.sent.find(
        (m): m is { type: 'popout'; instanceId: string; config: LayoutConfig } =>
          typeof m === 'object' && m !== null && (m as { type?: string }).type === 'popout',
      )!

      const closeSpy = vi.spyOn(fakeChannel, 'close')

      manager.destroy()
      // The channel must still be open right after destroy() returns — closing it
      // synchronously here would drop any popin that's already in flight.
      expect(closeSpy).not.toHaveBeenCalled()

      // A popin arrives WHILE the drain window is still open (simulating the child's
      // pagehide-triggered send racing the parent's own teardown).
      fakeChannel.send({ type: 'popin', instanceId: childId, config: popoutMsg.config })

      // Advance past the drain deadline — NOW the channel closes.
      vi.advanceTimersByTime(1000)
      expect(closeSpy).toHaveBeenCalledTimes(1)

      // The popin that arrived during the drain window was processed: the real
      // component is restored, not lost.
      const restored = engine.findNode('c1') as PanelNode | undefined
      expect(restored).toBeTruthy()
      expect(restored!.panelType).toBe('chart')
    })
  })

  describe('parent lifecycle', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('registers a pagehide handler that tears the manager down (channel eventually closes)', () => {
      vi.useFakeTimers()
      const addSpy = vi.spyOn(window, 'addEventListener')
      const engine = createLayoutEngine({ root: { type: 'stack', id: 's1', children: [] } })
      createPopoutManager(engine)
      const closeSpy = vi.spyOn(fakeChannel, 'close')

      const pagehideHandler = addSpy.mock.calls.find(([type]) => type === 'pagehide')?.[1] as
        | (() => void)
        | undefined
      expect(pagehideHandler).toBeTypeOf('function')

      pagehideHandler!()
      vi.advanceTimersByTime(1000)

      expect(closeSpy).toHaveBeenCalledTimes(1)
    })
  })

  // a user-defined cross-window event hub built on the SAME
  // BroadcastChannel that already carries popout/popin/ready -- emitUserBroadcast on
  // one manager reaches onUserBroadcast callbacks on every OTHER manager sharing the
  // channel (parent<->child), including a second manager in this same test process
  // (the mocked channel is a single shared bus regardless of instanceId -- see the
  // vi.mock comment above).
  describe('user broadcast event hub', () => {
    it('emitUserBroadcast on one manager triggers onUserBroadcast on another manager sharing the channel, with the same event+data', () => {
      const engineA = createLayoutEngine({ root: { type: 'stack', id: 's1', children: [] } })
      const engineB = createLayoutEngine({ root: { type: 'stack', id: 's1', children: [] } })
      const managerA = createPopoutManager(engineA)
      const managerB = createPopoutManager(engineB)

      const received: Array<{ event: string; data: unknown }> = []
      managerB.onUserBroadcast((event, data) => { received.push({ event, data }) })

      managerA.emitUserBroadcast('ping', { n: 1 })

      expect(received).toEqual([{ event: 'ping', data: { n: 1 } }])

      managerA.destroy()
      managerB.destroy()
    })

    it('onUserBroadcast returns an unsubscribe that stops further delivery', () => {
      const engine = createLayoutEngine({ root: { type: 'stack', id: 's1', children: [] } })
      const manager = createPopoutManager(engine)
      const cb = vi.fn()

      const unsub = manager.onUserBroadcast(cb)
      manager.emitUserBroadcast('a')
      expect(cb).toHaveBeenCalledTimes(1)

      unsub()
      manager.emitUserBroadcast('b')
      expect(cb).toHaveBeenCalledTimes(1) // no further delivery after unsubscribe

      manager.destroy()
    })

    it('a throwing user callback is isolated -- it does not break delivery to other callbacks or the manager', () => {
      const engine = createLayoutEngine({ root: { type: 'stack', id: 's1', children: [] } })
      const manager = createPopoutManager(engine)
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const throwing = vi.fn(() => { throw new Error('boom') })
      const ok = vi.fn()

      manager.onUserBroadcast(throwing)
      manager.onUserBroadcast(ok)

      expect(() => manager.emitUserBroadcast('x', 42)).not.toThrow()
      expect(throwing).toHaveBeenCalledTimes(1)
      expect(ok).toHaveBeenCalledWith('x', 42)

      // The manager itself is still alive/functional after the throw.
      const cb2 = vi.fn()
      manager.onUserBroadcast(cb2)
      manager.emitUserBroadcast('y')
      expect(cb2).toHaveBeenCalledWith('y', undefined)

      warnSpy.mockRestore()
      manager.destroy()
    })

    it('destroy() cleans up the user-broadcast subscription -- no delivery after the drain window', () => {
      vi.useFakeTimers()
      const engine = createLayoutEngine({ root: { type: 'stack', id: 's1', children: [] } })
      const manager = createPopoutManager(engine)
      const cb = vi.fn()
      manager.onUserBroadcast(cb)

      manager.destroy()
      vi.advanceTimersByTime(1000) // past the destroy drain window

      fakeChannel.send({ type: 'user', event: 'late' })
      expect(cb).not.toHaveBeenCalled()

      vi.useRealTimers()
    })
  })
})
