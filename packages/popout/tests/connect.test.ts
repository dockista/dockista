import { describe, it, expect, vi, afterEach } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import { createPopout } from '../src/connect'

// createPopout wires the dom package's popout control (gated on
// DomRendererOptions.onPopout) to the child-window machinery: clicking a stack's popout
// button must open a child window for that stack's ACTIVE panel, by its real node id.
//
// These assert on the child URL rather than on an internal call, because the URL is the
// contract the child window actually reads (initPopoutChild parses it back out).
function nodeIdFromOpenCall(open: ReturnType<typeof vi.spyOn>): string | null {
  const url = String(open.mock.calls.at(-1)?.[0] ?? '')
  return new URL(url, 'http://localhost').searchParams.get('dk-node')
}

describe('createPopout', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('wires the stack popout control to open a child window for that node', () => {
    // popout() does real window.open work — stub it so the click handler under test can
    // run without actually spawning a window.
    const open = vi.spyOn(window, 'open').mockReturnValue({ closed: false, close: vi.fn() } as unknown as Window)

    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }],
      },
    })

    const { renderer } = createPopout(engine)

    const container = document.createElement('div')
    document.body.appendChild(container)
    renderer.mount(container, engine)

    const btn = container.querySelector('.dk-popout') as HTMLButtonElement
    expect(btn).toBeTruthy()
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect(open).toHaveBeenCalledTimes(1)
    // The popout control pops out the stack's ACTIVE tab (panel c1), not the stack.
    expect(nodeIdFromOpenCall(open)).toBe('c1')

    renderer.unmount()
  })

  it('reports the OWN active panel for each of several stacks (node identity)', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue({ closed: false, close: vi.fn() } as unknown as Window)

    const engine = createLayoutEngine({
      root: {
        type: 'row', id: 'root',
        children: [
          { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b', title: 'B' }] },
        ],
      },
    })

    const { renderer } = createPopout(engine)

    const container = document.createElement('div')
    document.body.appendChild(container)
    renderer.mount(container, engine)

    const stacks = container.querySelectorAll('.dk-stack')
    const btn2 = stacks[1]!.querySelector('.dk-popout') as HTMLButtonElement
    btn2.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    // s2's active tab is panel c2 — pop out that, not the stack.
    expect(nodeIdFromOpenCall(open)).toBe('c2')

    renderer.unmount()
  })

  it('forwards other renderer options (e.g. onError) alongside the popout wiring', () => {
    vi.spyOn(window, 'open').mockReturnValue({ closed: false, close: vi.fn() } as unknown as Window)
    const onError = vi.fn()
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }],
      },
    })

    const popout = createPopout(engine, { renderer: { onError } })
    const container = document.createElement('div')
    document.body.appendChild(container)
    popout.renderer.mount(container, engine)

    expect(container.querySelector('.dk-popout')).toBeTruthy()
    expect(popout.close).toBeTypeOf('function')
    expect(popout.broadcast).toBeTypeOf('function')
    expect(popout.onBroadcast).toBeTypeOf('function')

    popout.renderer.unmount()
  })

  it('destroy() unmounts the renderer, and later calls do nothing', async () => {
    const open = vi.spyOn(window, 'open')
    const engine = createLayoutEngine({ root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a' }] } })
    const popout = createPopout(engine, { destroyDrainMs: 0 })
    const container = document.createElement('div')
    popout.renderer.mount(container, engine)

    popout.destroy()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(container.children).toHaveLength(0)
    expect(() => popout.broadcast('late')).not.toThrow()
    expect(popout.open('c1')).toBeNull()
    expect(() => popout.close('c1')).not.toThrow()
    expect(() => popout.destroy()).not.toThrow()
    expect(open).not.toHaveBeenCalled()
  })
})
