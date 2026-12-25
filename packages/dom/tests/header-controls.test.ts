import { describe, it, expect, vi } from 'vitest'
import { createDomRenderer } from '../src/renderer'
import { createLayoutEngine } from '@dockista/core'
import type { StackNode } from '@dockista/core'
import { flushEngine } from './helpers'

// header controls -- (a) a custom headerButtons hook on
// DomRendererOptions, rendered only when provided (no dead option); (b) a stack-level
// close control gated on closability (core's handleRemoveNode already rejects
// closable:false regardless of caller -- see commands.test.ts -- this is the DOM
// gate that keeps the control from ever appearing for a node core would reject anyway).

function mount(opts?: Parameters<typeof createDomRenderer>[0], closable?: boolean | undefined, tabClosable?: boolean | undefined) {
  const engine = createLayoutEngine({
    root: {
      type: 'stack', id: 's1', closable,
      children: [{ type: 'panel', id: 'c1', panelType: 'chart', title: 'Chart', closable: tabClosable }],
    },
  })
  const renderer = createDomRenderer(opts)
  const container = document.createElement('div')
  document.body.appendChild(container)
  renderer.mount(container, engine)
  return { engine, renderer, container }
}

describe('custom headerButtons', () => {
  it('none provided: no custom buttons render (no dead option)', () => {
    const { container, renderer } = mount()
    expect(container.querySelector('.dk-header-btn')).toBeNull()
    renderer.unmount()
  })

  it('renders each configured button as a real <button> with its aria-label, in .dk-controls', () => {
    const onClick = vi.fn()
    const { container, renderer } = mount({
      headerButtons: [{ ariaLabel: 'Pin', onClick }],
    })

    const btn = container.querySelector('.dk-controls .dk-header-btn') as HTMLButtonElement
    expect(btn).toBeTruthy()
    expect(btn.tagName).toBe('BUTTON')
    expect(btn.type).toBe('button')
    expect(btn.getAttribute('aria-label')).toBe('Pin')

    renderer.unmount()
  })

  it('onClick fires with the CURRENT stack node (not a stale/placeholder object)', () => {
    const onClick = vi.fn()
    const { container, renderer } = mount({
      headerButtons: [{ ariaLabel: 'Pin', onClick }],
    })

    const btn = container.querySelector('.dk-header-btn') as HTMLButtonElement
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect(onClick).toHaveBeenCalledTimes(1)
    const receivedNode = onClick.mock.calls[0][0] as StackNode
    expect(receivedNode.id).toBe('s1')
    expect(receivedNode.type).toBe('stack')
    expect(receivedNode.children.map((c) => c.id)).toEqual(['c1'])

    renderer.unmount()
  })

  it('an icon builder is used (createElementNS SVG), and label text renders alongside it -- never via innerHTML', () => {
    const setSpy = vi.spyOn(Element.prototype, 'innerHTML', 'set')
    const adjSpy = vi.spyOn(Element.prototype, 'insertAdjacentHTML')

    const { container, renderer } = mount({
      headerButtons: [{
        ariaLabel: 'Pin',
        label: 'Pin it',
        icon: () => document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
        onClick: vi.fn(),
      }],
    })

    const btn = container.querySelector('.dk-header-btn') as HTMLButtonElement
    expect(btn.querySelector('svg')).toBeInstanceOf(SVGElement)
    expect(btn.textContent).toContain('Pin it')
    expect(setSpy).not.toHaveBeenCalled()
    expect(adjSpy).not.toHaveBeenCalled()

    renderer.unmount()
    setSpy.mockRestore()
    adjSpy.mockRestore()
  })

  it('multiple stacks: each button reports its OWN stack id (node identity)', () => {
    const engine = createLayoutEngine({
      root: {
        type: 'row', id: 'root',
        children: [
          { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b', title: 'B' }] },
        ],
      },
    })
    const onClick = vi.fn()
    const renderer = createDomRenderer({ headerButtons: [{ ariaLabel: 'Pin', onClick }] })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderer.mount(container, engine)

    const stacks = container.querySelectorAll('.dk-stack')
    const btn2 = stacks[1]!.querySelector('.dk-header-btn') as HTMLButtonElement
    btn2.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect((onClick.mock.calls[0][0] as StackNode).id).toBe('s2')

    renderer.unmount()
  })
})

describe('stack-level close control', () => {
  it('renders in .dk-controls when the stack is closable (default)', () => {
    const { container, renderer } = mount()
    const btn = container.querySelector('.dk-controls .dk-stack-close') as HTMLButtonElement
    expect(btn).toBeTruthy()
    expect(btn.tagName).toBe('BUTTON')
    expect(btn.type).toBe('button')
    expect(btn.getAttribute('aria-label')).toBeTruthy()
    renderer.unmount()
  })

  it('does not render when the stack itself is closable:false', () => {
    const { container, renderer } = mount(undefined, false)
    expect(container.querySelector('.dk-stack-close')).toBeNull()
    renderer.unmount()
  })

  it('falls back to the active tab: stack closable unset + active tab closable:false hides the control', () => {
    const { container, renderer } = mount(undefined, undefined, false)
    expect(container.querySelector('.dk-stack-close')).toBeNull()
    renderer.unmount()
  })

  it('does not render while any tab is closable:false, active or not, even if the stack says closable:true', async () => {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1', closable: true, activeIndex: 1,
        children: [
          { type: 'panel', id: 'locked', panelType: 'a', closable: false },
          { type: 'panel', id: 'b', panelType: 'b' },
        ],
      },
    })
    const renderer = createDomRenderer()
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderer.mount(container, engine)
    expect(container.querySelector('.dk-stack-close')).toBeNull()

    engine.dispatch({ type: 'setActivePanel', stackId: 's1', panelId: 'locked' })
    engine.dispatch({ type: 'setActivePanel', stackId: 's1', panelId: 'b' })
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'b', title: 'patched in place' })
    await flushEngine()
    expect(container.querySelector('.dk-stack-close')).toBeNull()
    renderer.unmount()
  })

  it('clicking it dispatches removeNode with the stack\'s real node id', () => {
    const { engine, container, renderer } = mount()
    const dispatchSpy = vi.spyOn(engine, 'dispatch')

    const btn = container.querySelector('.dk-stack-close') as HTMLButtonElement
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect(dispatchSpy).toHaveBeenCalledWith({ origin: 'user', type: 'removeNode', nodeId: 's1' })

    renderer.unmount()
  })

  it('a non-closable stack survives a click attempt via core\'s own guard (defense in depth)', async () => {
    // Belt-and-suspenders: even if a host somehow triggers removeNode on a
    // non-closable stack (the DOM gate above should already prevent the click), core
    // itself (the commands.ts guard) rejects it.
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', closable: false, children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
    })
    engine.dispatch({ type: 'removeNode', nodeId: 's1' })
    expect(engine.findNode('s1')).toBeDefined()
  })
})
