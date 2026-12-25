import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createLayoutEngine, serialize } from '@dockista/core'
import type { LayoutConfig, LayoutEngine, LayoutNode, LayoutNodeConfig, PanelNodeConfig } from '@dockista/core'
import type { PopoutMessage } from '../src/channel'
import { createPopoutManager } from '../src/popout-manager'
import type { PopoutManagerOptions } from '../src/popout-manager'

// Records what the manager sends, and lets a test speak for the popped-out windows.
const { bus } = vi.hoisted(() => ({
  bus: { sent: [] as unknown[], targets: [] as unknown[], handlers: new Set<(msg: unknown) => void>(), closed: 0 },
}))
vi.mock('../src/channel', () => ({
  createPopoutChannel: () => ({
    send: (msg: unknown, to?: unknown) => { bus.sent.push(msg); bus.targets.push(to) },
    onMessage: (h: (msg: unknown) => void) => { bus.handlers.add(h); return () => bus.handlers.delete(h) },
    close: () => { bus.closed++ },
  }),
}))

interface FakeWindow { closed: boolean; close: ReturnType<typeof vi.fn>; focus: ReturnType<typeof vi.fn> }

const panel = (id: string, extra = {}): PanelNodeConfig => ({ type: 'panel', id, panelType: 'text', title: id, ...extra })
const stack = (...ids: string[]): LayoutNodeConfig => ({ type: 'stack', id: `s-${ids[0]}`, children: ids.map((id) => panel(id)) })
const three = (): LayoutConfig => ({ root: { type: 'row', id: 'r', sizes: [3, 1, 2], children: [stack('a'), stack('b'), stack('c')] } })

const receive = (msg: PopoutMessage) => { for (const h of [...bus.handlers]) h(msg) }
const sent = <T extends PopoutMessage['type']>(type: T) =>
  (bus.sent as PopoutMessage[]).filter((m): m is Extract<PopoutMessage, { type: T }> => m.type === type)

function show(node: LayoutNode | null): string {
  if (!node) return 'empty'
  if (node.type === 'panel') return node.id
  if (node.type === 'stack') return `{${node.children.map(show).join()}}`
  return `${node.type}(${node.children.map(show).join()})`
}
const layout = (engine: LayoutEngine): string => show(engine.getState().root)

describe('popping out and docking back', () => {
  let windows: FakeWindow[]
  let open: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.useFakeTimers()
    bus.sent.length = 0
    bus.targets.length = 0
    bus.handlers.clear()
    bus.closed = 0
    sessionStorage.clear()
    windows = []
    open = vi.spyOn(window, 'open').mockImplementation(() => {
      const win: FakeWindow = { closed: false, close: vi.fn(() => { win.closed = true }), focus: vi.fn() }
      windows.push(win)
      return win as unknown as Window
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  function setup(config: LayoutConfig = three(), options?: PopoutManagerOptions) {
    const engine = createLayoutEngine(config)
    const manager = createPopoutManager(engine, options)
    const id = (nodeId: string) => `${engine.instanceId}-${nodeId}`
    /** The window of `nodeId` has loaded. Returns what it was given. */
    const ready = (nodeId: string, from = `${nodeId}-1`): LayoutConfig => {
      receive({ type: 'ready', instanceId: id(nodeId), from })
      return sent('popout').at(-1)?.config as LayoutConfig
    }
    const pop = (nodeId: string): LayoutConfig => {
      manager.popout(nodeId)
      return ready(nodeId)
    }
    const popin = (nodeId: string, config: unknown, from = `${nodeId}-1`) =>
      receive({ type: 'popin', instanceId: id(nodeId), from, config })
    return { engine, manager, id, ready, pop, popin }
  }

  it('an empty answer does not cost the panel', () => {
    const { engine, pop, popin } = setup()
    pop('b')
    popin('b', { root: null })
    expect(layout(engine)).toBe('row({a},{b},{c})')
  })

  it('moves a node with closable: false instead of copying it', () => {
    const { engine, pop, popin } = setup({
      root: { type: 'row', id: 'r', children: [stack('a'), { type: 'stack', id: 's', closable: false, children: [panel('b', { closable: false })] }] },
    })
    const config = pop('b')
    expect(layout(engine)).toBe('row({a})')
    popin('b', config)
    expect(engine.findNode('s')).toMatchObject({ closable: false, children: [{ id: 'b', closable: false }] })
  })

  it('docks a whole column with its structure, sizes, units, active tab and ids', () => {
    const column: LayoutNodeConfig = {
      type: 'column', id: 'col', sizes: [{ size: 120, unit: 'px' }, 1],
      children: [stack('b'), { type: 'stack', id: 's-c', activeIndex: 1, children: [panel('c'), panel('d')] }],
    }
    const { engine, pop, popin } = setup({ root: { type: 'row', id: 'r', sizes: [2, 1], children: [stack('a'), column] } })
    const before = engine.findNode('col')
    popin('col', pop('col'))
    expect(engine.findNode('col')).toEqual(before)
  })

  it('touches no other node when docking, and the panel becomes the active tab', () => {
    const { engine, pop, popin } = setup({ root: { type: 'row', id: 'r', children: [{ ...stack('a', 'b', 'c'), activeIndex: 2 } as LayoutNodeConfig, stack('d')] } })
    const others = ['b', 'c', 's-d'].map((id) => engine.findNode(id))
    popin('a', pop('a'))
    expect(engine.findNode('s-a')).toMatchObject({ activeIndex: 0, children: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] })
    // The same objects: their panels get no update().
    expect(['b', 'c', 's-d'].map((id) => engine.findNode(id)).every((node, i) => node === others[i])).toBe(true)
  })

  it('a second open() before the window has loaded brings the first one to the front', () => {
    const { manager } = setup()
    const first = manager.popout('b')
    expect(manager.popout('b')).toBe(first)
    expect(open).toHaveBeenCalledTimes(1)
    expect(windows[0].focus).toHaveBeenCalledTimes(1)
  })

  it('takes changes along that happen while the window loads', () => {
    const { engine, manager, ready } = setup()
    manager.popout('b')
    engine.dispatch({ type: 'setPanelState', nodeId: 'b', state: { v: 'new' } })
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'b', title: 'New' })
    expect(ready('b').root).toMatchObject({ children: [{ title: 'New', panelState: { v: 'new' } }] })
  })

  it('a panel closed while the window loads stays closed, and the window goes', () => {
    const { engine, manager, id, ready } = setup()
    manager.popout('b')
    engine.dispatch({ type: 'removeNode', nodeId: 'b' })
    ready('b')
    expect(sent('popout')).toHaveLength(0)
    expect(sent('release')).toMatchObject([{ instanceId: id('b'), to: 'b-1' }])
    vi.advanceTimersByTime(20_000)
    expect(layout(engine)).toBe('row({a},{c})')
  })

  it('collects live state when popping out', () => {
    const { pop } = setup(three(), { collectState: (node) => ({ live: node.id }) })
    expect(pop('b').root).toMatchObject({ children: [{ panelState: { live: 'b' } }] })
  })

  it('reports a window that never loads and one that the browser blocks', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const onPopoutError = vi.fn()
    const { engine, manager } = setup(three(), { onPopoutError })
    manager.popout('b')
    vi.advanceTimersByTime(9000)
    expect(windows[0].close).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2000)
    expect(windows[0].close).toHaveBeenCalled()
    expect(onPopoutError).toHaveBeenLastCalledWith('b', 'timeout')
    open.mockReturnValue(null)
    expect(manager.popout('b')).toBeNull()
    expect(onPopoutError).toHaveBeenLastCalledWith('b', 'blocked')
    expect(warn).toHaveBeenCalledTimes(2)
    expect(layout(engine)).toBe('row({a},{b},{c})')
  })

  it('close() takes the id that open() took, and keeps an eye on a window that does not answer', () => {
    const { engine, manager, pop } = setup()
    pop('b')
    manager.popin('b')
    expect(windows[0].close).toHaveBeenCalledTimes(1)
    // No popin, as after a crash.
    vi.advanceTimersByTime(2000)
    expect(layout(engine)).toBe('row({a},{b},{c})')
  })

  it('close() works again after the user has refused it once', () => {
    const { manager, pop } = setup()
    pop('b')
    windows[0].close.mockImplementationOnce(() => {})
    manager.popin('b')
    manager.popin('b')
    expect(windows[0].closed).toBe(true)
  })

  it('reopening right after a hard close neither loses nor duplicates the panel', () => {
    const { engine, manager, id, pop, ready, popin } = setup()
    pop('b')
    windows[0].closed = true
    vi.advanceTimersByTime(1100) // the watcher has noticed and is waiting for a popin
    manager.popout('b')
    expect(layout(engine)).toBe('row({a},{b},{c})')
    const config = ready('b', 'b-2')
    vi.advanceTimersByTime(3000)
    expect(layout(engine)).toBe('row({a},{c})')
    expect(manager.list()).toMatchObject([{ nodeId: 'b' }])
    popin('b', config, 'b-2')
    expect(layout(engine)).toBe('row({a},{b},{c})')
    expect(id('b')).toContain('b')
  })

  it('answers a window that has been reloaded, and gives the content to one page only', () => {
    const { engine, pop, popin, ready, id } = setup()
    const config = pop('b')
    popin('b', config)
    expect(layout(engine)).toBe('row({a},{b},{c})')
    ready('b', 'b-2')
    expect(layout(engine)).toBe('row({a},{c})')

    ready('b', 'b-3') // the window was duplicated
    expect(sent('release')).toMatchObject([{ instanceId: id('b'), to: 'b-2' }])
    popin('b', { root: stack('x') }, 'b-2')
    expect(layout(engine)).toBe('row({a},{c})')
    ready('b', 'b-2') // sent before it got to know
    expect(sent('popout').at(-1)!.to).toBe('b-3')
  })

  it('sends the content to the duplicate of a window, not to the window that closes', () => {
    const { engine, pop, popin, ready } = setup()
    const config = pop('b')
    ready('b', 'b-2') // a duplicate has no opener, so its window is not known
    expect(bus.sent.slice(-3)).toMatchObject([{ type: 'release', to: 'b-1' }, { type: 'popout', to: 'b-2' }, { type: 'windows' }])
    expect(bus.targets.slice(-3)).toEqual([windows[0], null, null])

    // That the first window closes says nothing about the duplicate.
    windows[0].closed = true
    vi.advanceTimersByTime(2000)
    expect(layout(engine)).toBe('row({a},{c})')
    popin('b', config, 'b-2')
    expect(layout(engine)).toBe('row({a},{b},{c})')
  })

  it('ignores content nobody has asked for', () => {
    const { engine, id, popin } = setup()
    popin('b', { root: stack('evil') })
    receive({ type: 'popin', instanceId: 'other', config: { root: stack('evil') } })
    receive({ type: 'ready', instanceId: id('b') })
    expect(layout(engine)).toBe('row({a},{b},{c})')
    expect(sent('popout')).toHaveLength(0)
  })

  it('a window that is cut off but answers keeps its panel; one that was only busy closes', () => {
    const { engine, id, pop } = setup()
    pop('b')
    windows[0].closed = true
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(1000)
      expect(sent('ping').length).toBeGreaterThan(i)
      receive({ type: 'state', instanceId: id('b'), from: 'b-1' })
    }
    expect(layout(engine)).toBe('row({a},{c})')

    vi.advanceTimersByTime(7000)
    expect(layout(engine)).toBe('row({a},{b},{c})')
    receive({ type: 'state', instanceId: id('b'), from: 'b-1' })
    expect(sent('release')).toMatchObject([{ instanceId: id('b'), to: 'b-1' }])
  })

  it('loadLayout: a panel in the new layout stays in its window, the window of another closes', () => {
    const { engine, id, pop, popin } = setup()
    const config = pop('b')
    pop('c')
    engine.dispatch({ type: 'loadLayout', config: { root: { type: 'row', id: 'r2', children: [stack('x'), stack('b')] } } })
    engine.flush()
    expect(layout(engine)).toBe('row({x})')
    expect(sent('release')).toMatchObject([{ instanceId: id('c') }])
    popin('c', { root: stack('c') })
    popin('b', config)
    expect(layout(engine)).toBe('row({x},{b})')
  })

  it('serialize() contains what is popped out, at its place and with its last state', () => {
    const { engine, manager, id, pop } = setup(three(), { collectState: (node) => ({ main: node.id }) })
    pop('b')
    const bounds = { left: 10, top: 20, width: 300, height: 200 }
    receive({ type: 'state', instanceId: id('b'), from: 'b-1', config: { root: { type: 'stack', id: 'w', children: [panel('b', { panelState: { v: 1 } })] } }, bounds })
    const saved = manager.serialize()
    expect(show(createLayoutEngine(saved).getState().root)).toBe('row({a},{b},{c})')
    expect(createLayoutEngine(saved).findNode('b')).toMatchObject({ panelState: { v: 1 } })
    expect(createLayoutEngine(saved).findNode('a')).toMatchObject({ panelState: { main: 'a' } })
    expect(manager.list()).toEqual([{ nodeId: 'b', bounds }])
    expect(layout(engine)).toBe('row({a},{c})')
  })

  it('opens the page and position of now, not of the start', () => {
    const { manager, id, pop, popin } = setup()
    window.history.replaceState(null, '', '/desk/42?tab=risk')
    const config = pop('b')
    expect(open.mock.calls[0]![0]).toMatch(/\/desk\/42\?tab=risk&dk-popout=/)
    receive({ type: 'state', instanceId: id('b'), from: 'b-1', bounds: { left: 10, top: 20, width: 300, height: 200 } })
    popin('b', config)
    manager.popout('b')
    expect(open.mock.calls[1]![2]).toMatch(/,left=10,top=20,width=300,height=200$/)

    const other = setup(three(), { popoutUrl: (nodeId) => `/window/${nodeId}`, windowFeatures: (node) => `width=${node.id.length}` })
    other.manager.popout('b')
    expect(open.mock.calls[2]![0]).toContain('/window/b?dk-popout=')
    expect(open.mock.calls[2]![2]).toBe('width=1')
  })

  it('destroy() docks a window that does not answer in time', () => {
    const { engine, manager, pop } = setup()
    pop('b')
    manager.destroy()
    vi.advanceTimersByTime(100)
    expect(layout(engine)).toBe('row({a},{b},{c})')
    expect(bus.closed).toBe(1)
  })

  describe('unloading the main window', () => {
    const pagehide = (persisted = false) => window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }))

    it('saves a complete layout at once and closes the windows', () => {
      const { engine, pop, manager } = setup()
      let saved = ''
      engine.subscribe((state) => { saved = JSON.stringify(serialize(state)) })
      pop('b')
      manager.popout('c')
      engine.flush()
      expect(saved).not.toContain('"b"')
      pagehide()
      expect(show(createLayoutEngine(JSON.parse(saved)).getState().root)).toBe('row({a},{b},{c})')
      expect(windows.map((w) => w.closed)).toEqual([true, true])
    })

    it('goes on working when the page comes back from the browser cache', () => {
      const { engine, pop } = setup()
      pagehide(true)
      vi.advanceTimersByTime(1000)
      expect(bus.closed).toBe(0)
      pop('b')
      expect(layout(engine)).toBe('row({a},{c})')
    })

    it('persistInstanceId: takes the open window over again, wherever the saved layout has the panel', () => {
      for (const saved of [three(), { root: { type: 'row', id: 'r', children: [stack('a'), stack('c')] } } as LayoutConfig]) {
        sessionStorage.clear()
        const first = setup(three(), { persistInstanceId: true })
        const config = first.pop('b')
        pagehide()
        expect(windows.at(-1)!.closed).toBe(false)
        expect(sent('leaving').at(-1)).toMatchObject({ instanceId: first.id('b') })
        expect(layout(first.engine)).toBe('row({a},{b},{c})')
        vi.advanceTimersByTime(100)

        const second = setup(saved, { persistInstanceId: true })
        expect(layout(second.engine)).toBe('row({a},{c})')
        receive({ type: 'state', instanceId: first.id('b'), from: 'b-1', config })
        expect(sent('joined').at(-1)).toMatchObject({ instanceId: first.id('b') })
        receive({ type: 'popin', instanceId: first.id('b'), from: 'b-1', config })
        expect(layout(second.engine)).toBe('row({a},{b},{c})')
        second.manager.destroy()
        vi.advanceTimersByTime(100)
      }
    })

    it('persistInstanceId: docks the panel when its window is gone', () => {
      setup(three(), { persistInstanceId: true }).pop('b')
      pagehide()
      const { engine } = setup(three(), { persistInstanceId: true })
      expect(layout(engine)).toBe('row({a},{c})')
      vi.advanceTimersByTime(3500)
      expect(layout(engine)).toBe('row({a},{b},{c})')
    })

    it('persistInstanceId: a copy of the tab does not take the windows of the original', () => {
      const original = setup(three(), { persistInstanceId: true })
      const config = original.pop('b')
      // No pagehide in between: sessionStorage was copied from a tab that is still there.
      const copy = setup({ root: { type: 'row', id: 'r', children: [stack('a'), stack('c')] } }, { persistInstanceId: true })
      expect(layout(copy.engine)).toBe('row({a},{b},{c})')
      original.popin('b', config)
      expect(layout(copy.engine)).toBe('row({a},{b},{c})')
      expect(layout(original.engine)).toBe('row({a},{b},{c})')
    })

    it('persistInstanceId: a layout the app loads later without the panel does not cost it', () => {
      setup(three(), { persistInstanceId: true }).pop('b')
      pagehide()
      const { engine } = setup({}, { persistInstanceId: true })
      engine.dispatch({ type: 'loadLayout', config: { root: { type: 'row', id: 'r', children: [stack('a'), stack('c')] } } })
      engine.flush()
      expect(sent('release')).toHaveLength(0)
      vi.advanceTimersByTime(3500)
      expect(layout(engine)).toBe('row({a},{b},{c})')
    })
  })
})
