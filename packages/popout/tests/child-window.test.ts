import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { LayoutConfig, PanelNodeConfig, StackNodeConfig } from '@dockista/core'
import type { PopoutMessage } from '../src/channel'
import { initPopoutChild } from '../src/child-window'

// initPopoutChild's only job before it commits to anything is reading the two URL
// params. Spy on the channel factory (its first real side effect) so a no-op can be
// told apart from "did nothing observable yet but still opened a channel".
const { channelFactory } = vi.hoisted(() => ({ channelFactory: vi.fn() }))
vi.mock('../src/channel', () => ({
  createPopoutChannel: channelFactory,
}))

describe('initPopoutChild', () => {
  beforeEach(() => {
    channelFactory.mockClear()
    window.history.replaceState(null, '', '/')
  })

  it('no-ops when neither popout nor node param is present on the URL', () => {
    expect(window.location.search).toBe('')
    const container = document.createElement('div')

    expect(() => initPopoutChild({ container })).not.toThrow()

    expect(channelFactory).not.toHaveBeenCalled()
  })

  it('no-ops when only the popout param is present (node missing)', () => {
    window.history.replaceState(null, '', '/?dk-popout=parent-abc')
    const container = document.createElement('div')

    expect(() => initPopoutChild({ container })).not.toThrow()

    expect(channelFactory).not.toHaveBeenCalled()
  })

  it('no-ops when only the node param is present (popout missing)', () => {
    window.history.replaceState(null, '', '/?dk-node=s1')
    const container = document.createElement('div')

    expect(() => initPopoutChild({ container })).not.toThrow()

    expect(channelFactory).not.toHaveBeenCalled()
  })

  it('opens a channel once both params are present (control case, proves the spy works)', () => {
    window.history.replaceState(null, '', '/?dk-popout=parent-abc&dk-node=s1')
    channelFactory.mockReturnValue({
      send: vi.fn(),
      onMessage: vi.fn(() => () => {}),
      close: vi.fn(),
    })
    const container = document.createElement('div')

    expect(() => initPopoutChild({ container })).not.toThrow()

    expect(channelFactory).toHaveBeenCalledWith('parent-abc')
  })
})

describe('a popped-out window', () => {
  const sent: PopoutMessage[] = []
  const handlers = new Set<(msg: PopoutMessage) => void>()
  let container: HTMLElement

  const panel = (id: string, extra = {}): PanelNodeConfig => ({ type: 'panel', id, panelType: 'text', title: id.toUpperCase(), ...extra })
  const start = (options = {}) => {
    const child = initPopoutChild({ container, panels: { text: (el, node) => { el.textContent = node.id } }, ...options })!
    return child
  }
  const from = () => (sent[0] as { from: string }).from
  const receive = (msg: object) => { for (const h of [...handlers]) h({ instanceId: 'main-b', ...msg } as PopoutMessage) }
  const show = (...children: PanelNodeConfig[]) =>
    receive({ type: 'popout', to: from(), config: { root: { type: 'stack', id: 'w', children } } })
  const last = <T extends PopoutMessage['type']>(type: T) =>
    sent.filter((m): m is Extract<PopoutMessage, { type: T }> => m.type === type).at(-1)
  const firstPanel = (config: unknown) => ((config as LayoutConfig).root as StackNodeConfig).children[0]

  beforeEach(() => {
    vi.useFakeTimers()
    sent.length = 0
    handlers.clear()
    document.adoptedStyleSheets = []
    window.history.replaceState(null, '', '/?tab=1&dk-popout=main&dk-node=b')
    channelFactory.mockReturnValue({
      send: (msg: PopoutMessage) => sent.push(msg),
      onMessage: (h: (msg: PopoutMessage) => void) => { handlers.add(h); return () => handlers.delete(h) },
      close: vi.fn(),
    })
    container = document.createElement('div')
    document.body.replaceChildren(container)
    vi.spyOn(window, 'close').mockImplementation(() => {})
  })
  afterEach(() => {
    // Ends every window of the test.
    window.dispatchEvent(new Event('pagehide'))
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('returns null in the main window and an object in a popped-out one', () => {
    const child = start()
    expect(child.engine.getState().root).toBeNull()
    window.history.replaceState(null, '', '/?popout=summary&node=42') // the app's own parameters
    expect(initPopoutChild({ container })).toBeNull()
  })

  it('shows the content without close or maximize controls and without a <style> element', () => {
    const styles = document.querySelectorAll('style').length
    start()
    show(panel('b'), panel('c'))
    expect(container.textContent).toContain('b')
    expect(container.querySelector('.dk-tab__close, .dk-stack-close')).toBeNull()
    expect(document.querySelectorAll('style')).toHaveLength(styles)
    expect(document.adoptedStyleSheets).toHaveLength(1)
  })

  it('takes over renderer options', () => {
    start({ renderer: { headerButtons: [{ ariaLabel: 'Settings', onClick: () => {} }] } })
    show(panel('b'))
    expect(container.querySelector('[aria-label=Settings]')).toBeTruthy()
  })

  it('names the window after the active panel', () => {
    const child = start()
    show(panel('b'), panel('c'))
    expect(document.title).toBe('B')
    child.engine.dispatch({ type: 'setPanelTitle', nodeId: 'b', title: 'Orders' })
    child.engine.flush()
    expect(document.title).toBe('Orders')
  })

  it('sends changed state while open and the final state when it closes, with the original closable', () => {
    const child = start({ collectState: (node: { id: string; panelState: unknown }) => ({ ...(node.panelState as object), scroll: 7 }) })
    show(panel('b', { closable: false }), panel('c'))
    child.engine.dispatch({ type: 'setPanelState', nodeId: 'b', state: { symbol: 'EUR' } })
    child.engine.flush()
    vi.advanceTimersByTime(1000)
    expect(firstPanel(last('state')!.config).panelState).toEqual({ symbol: 'EUR', scroll: 7 })

    window.dispatchEvent(new Event('pagehide'))
    const { config, bounds } = last('popin')!
    const stack = (config as LayoutConfig).root as StackNodeConfig
    expect(stack.children.map((c) => c.closable)).toEqual([false, undefined])
    expect(stack.closable).toBeUndefined()
    expect(stack.children[0].panelState).toEqual({ symbol: 'EUR', scroll: 7 })
    expect(bounds).toMatchObject({ width: window.innerWidth })
  })

  it('repeats its call until the main window answers, and gives up with a notice', () => {
    start({ parentTimeoutMs: 2000 })
    vi.advanceTimersByTime(1600)
    expect(sent.filter((m) => m.type === 'ready').length).toBeGreaterThan(2)
    expect(container.querySelector('a')).toBeNull()
    vi.advanceTimersByTime(500)
    expect(container.querySelector('a')!.getAttribute('href')).toMatch(/\/\?tab=1$/)
    expect(window.close).toHaveBeenCalled()
  })

  it('leaves giving up to onOrphaned', () => {
    const onOrphaned = vi.fn()
    start({ parentTimeoutMs: 1000, onOrphaned })
    vi.advanceTimersByTime(5000)
    expect(onOrphaned).toHaveBeenCalledTimes(1)
    expect(container.children).toHaveLength(0)
    expect(window.close).not.toHaveBeenCalled()
  })

  it('stays open while the main window reloads, but not for ever', () => {
    start({ parentTimeoutMs: 3000 })
    show(panel('b'))
    receive({ type: 'leaving' })
    vi.advanceTimersByTime(1100)
    expect(firstPanel(last('state')!.config).id).toBe('b')
    receive({ type: 'joined' })
    vi.advanceTimersByTime(10_000)
    expect(container.textContent).toContain('b')

    receive({ type: 'leaving' })
    vi.advanceTimersByTime(3500)
    expect(window.close).toHaveBeenCalled()
    // The main window has docked it, so there is nothing to send back.
    window.dispatchEvent(new Event('pagehide'))
    expect(last('popin')).toBeUndefined()
  })

  it('hands nothing back after it was released, and ignores messages for another page load', () => {
    start()
    show(panel('b'))
    receive({ type: 'release', to: 'somebody else' })
    expect(window.close).not.toHaveBeenCalled()
    receive({ type: 'release', to: from() })
    expect(window.close).toHaveBeenCalled()
    window.dispatchEvent(new Event('pagehide'))
    expect(last('popin')).toBeUndefined()
  })
})
