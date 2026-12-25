import { describe, it, expect, vi } from 'vitest'
import { createDomRenderer } from '../src/renderer'
import type { DomRendererOptions } from '../src/renderer'
import { createLayoutEngine } from '@dockista/core'

// an opt-in popout control on the stack header. Presence of onPopout on
// DomRendererOptions gates the button entirely — no onPopout, no button (no dead
// control). Clicking it pops out the stack's ACTIVE tab (one component), not the whole
// stack — resolved from live state at click time (node identity sacred).
describe('popout button', () => {
  function mountStack(onPopout?: (nodeId: string) => void) {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [{ type: 'panel', id: 'c1', panelType: 'chart', title: 'Chart' }],
      },
    })
    const renderer = createDomRenderer(onPopout ? { onPopout } : undefined)
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderer.mount(container, engine)
    return { engine, renderer, container }
  }

  it('renders a popout <button> with aria-label "Pop out" in .dk-controls when onPopout is provided', () => {
    const onPopout = vi.fn()
    const { container, renderer } = mountStack(onPopout)

    const btn = container.querySelector('.dk-controls .dk-popout') as HTMLButtonElement
    expect(btn).toBeTruthy()
    expect(btn.tagName).toBe('BUTTON')
    expect(btn.type).toBe('button')
    expect(btn.getAttribute('aria-label')).toBe('Pop out')
    expect(btn.querySelector('svg')).toBeInstanceOf(SVGElement)

    renderer.unmount()
  })

  it('ignores the second click of a double click, which would hit the panel that has moved up', () => {
    const onPopout = vi.fn()
    const { container, renderer } = mountStack(onPopout)
    const btn = container.querySelector('.dk-controls .dk-popout') as HTMLButtonElement
    for (const detail of [1, 2]) btn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
    expect(onPopout).toHaveBeenCalledTimes(1)
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })) // from the keyboard
    expect(onPopout).toHaveBeenCalledTimes(2)

    renderer.unmount()
  })

  it('calls the current onPopout, not the one from when the header was built', () => {
    const [first, second] = [vi.fn(), vi.fn()]
    const options: DomRendererOptions = { onPopout: first }
    const renderer = createDomRenderer(options)
    const container = document.createElement('div')
    renderer.mount(container, createLayoutEngine({ root: { type: 'stack', children: [{ type: 'panel', id: 'c1', panelType: 'chart' }] } }))
    options.onPopout = second
    container.querySelector<HTMLElement>('.dk-popout')!.click()
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledExactlyOnceWith('c1')

    renderer.unmount()
  })

  it('clicking the popout button calls onPopout with the active tab\'s component id (single-tab stack)', () => {
    const onPopout = vi.fn()
    const { container, renderer } = mountStack(onPopout)

    const btn = container.querySelector('.dk-controls .dk-popout') as HTMLButtonElement
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect(onPopout).toHaveBeenCalledTimes(1)
    // The stack's only/active tab is c1 — pop out THAT component, not the stack s1.
    expect(onPopout).toHaveBeenCalledWith('c1')

    renderer.unmount()
  })

  it('pops out only the ACTIVE tab of a multi-tab stack (not the whole stack)', async () => {
    const { flushEngine } = await import('./helpers')
    const onPopout = vi.fn()
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1', activeIndex: 0,
        children: [
          { type: 'panel', id: 'blotter', panelType: 'a', title: 'Order Blotter' },
          { type: 'panel', id: 'exec', panelType: 'b', title: 'Executions' },
        ],
      },
    })
    const renderer = createDomRenderer({ onPopout })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderer.mount(container, engine)

    const btn = container.querySelector('.dk-controls .dk-popout') as HTMLButtonElement
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    // active tab is blotter (index 0) -> only that component pops out, NOT exec, NOT s1.
    expect(onPopout).toHaveBeenLastCalledWith('blotter')

    // Switch the active tab, then pop out again -> now the OTHER component.
    engine.dispatch({ type: 'setActivePanel', stackId: 's1', panelId: 'exec' })
    await flushEngine()
    container.querySelector('.dk-controls .dk-popout')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onPopout).toHaveBeenLastCalledWith('exec')

    renderer.unmount()
  })

  it('without onPopout, no popout button renders (no dead control)', () => {
    const { container, renderer } = mountStack(undefined)

    expect(container.querySelector('.dk-popout')).toBeNull()
    // maximize + the (default-closable) stack-close control are the
    // only controls -- see header-controls.test.ts for dedicated stack-close coverage.
    expect(container.querySelectorAll('.dk-controls button').length).toBe(2)

    renderer.unmount()
  })

  it('multiple stacks: each popout button reports its OWN active component (node identity)', () => {
    const engine = createLayoutEngine({
      root: {
        type: 'row', id: 'root',
        children: [
          { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', id: 'c2', panelType: 'b', title: 'B' }] },
        ],
      },
    })
    const onPopout = vi.fn()
    const renderer = createDomRenderer({ onPopout })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderer.mount(container, engine)

    const stacks = container.querySelectorAll('.dk-stack')
    expect(stacks.length).toBe(2)
    const btn2 = stacks[1]!.querySelector('.dk-popout') as HTMLButtonElement
    btn2.dispatchEvent(new MouseEvent('click', { bubbles: true }))

    // s2's active tab is c2 — pop out that component, not the stack.
    expect(onPopout).toHaveBeenCalledWith('c2')

    renderer.unmount()
  })

  it('never touches innerHTML/insertAdjacentHTML while rendering the popout button (Trusted Types safety)', () => {
    const setSpy = vi.spyOn(Element.prototype, 'innerHTML', 'set')
    const adjSpy = vi.spyOn(Element.prototype, 'insertAdjacentHTML')

    const { renderer } = mountStack(vi.fn())

    expect(setSpy).not.toHaveBeenCalled()
    expect(adjSpy).not.toHaveBeenCalled()

    renderer.unmount()
    setSpy.mockRestore()
    adjSpy.mockRestore()
  })
})
