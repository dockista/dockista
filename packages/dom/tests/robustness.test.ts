import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import { createDomRenderer } from '../src/renderer'
import type { DomRenderer } from '../src/renderer'
import { flushEngine } from './helpers'

const panel = (id: string, panelType = 'a') => ({ type: 'panel' as const, id, panelType, title: id })
const stack = (id: string, ...children: ReturnType<typeof panel>[]) => ({ type: 'stack' as const, id, children })

const cleanups: (() => void)[] = []
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!()
  vi.restoreAllMocks()
})
function newContainer(): HTMLElement {
  const el = document.createElement('div')
  document.body.appendChild(el)
  cleanups.push(() => el.remove())
  return el
}
const mount = (renderer: DomRenderer, el: HTMLElement, engine: ReturnType<typeof createLayoutEngine>) => {
  renderer.mount(el, engine)
  cleanups.push(() => renderer.unmount())
}

describe('callbacks of the application may throw', () => {
  it('onError itself', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const el = newContainer()
    const engine = createLayoutEngine({ root: stack('s1', panel('p1')) })
    const renderer = createDomRenderer({ onError: () => { throw new Error('logger not ready') } })
    renderer.registerPanel('a', () => { throw new Error('factory') })
    mount(renderer, el, engine)
    expect(log.mock.calls.map(([err]) => (err as Error).message)).toEqual(['logger not ready', 'factory'])

    engine.dispatch({ type: 'addPanel', panel: panel('p2'), targetId: 's1', position: 'tab' })
    await flushEngine()
    expect(el.querySelectorAll('.dk-tab')).toHaveLength(2)
  })

  it('the icon of a header button', () => {
    const el = newContainer()
    const onError = vi.fn()
    const err = new Error('icon')
    const renderer = createDomRenderer({
      onError,
      headerButtons: [{ ariaLabel: 'Pin', label: 'Pin', icon: () => { throw err }, onClick: () => {} }],
    })
    mount(renderer, el, createLayoutEngine({ root: stack('s1', panel('p1')) }))
    expect(onError).toHaveBeenCalledWith('s1', err)
    expect(el.querySelector('.dk-header-btn')!.textContent).toBe('Pin')
  })
})

it('a change flushed while the first panels are mounted is drawn, and each factory runs once', () => {
  const el = newContainer()
  const engine = createLayoutEngine({ root: stack('s1', panel('p1'), panel('p2')) })
  const renderer = createDomRenderer()
  const mounted: string[] = []
  renderer.registerPanel('a', (_el, node) => {
    mounted.push(node.id)
    if (node.id !== 'p1') return
    engine.dispatch({ type: 'addPanel', panel: panel('p3'), targetId: 's1', position: 'tab' })
    engine.flush()
  })
  mount(renderer, el, engine)
  expect(el.querySelectorAll('.dk-tab')).toHaveLength(3)
  expect(mounted.sort()).toEqual(['p1', 'p2', 'p3'])
})

it('registering a type again does not fill panels twice that a factory without a handle owns', () => {
  const el = newContainer()
  const renderer = createDomRenderer()
  renderer.registerPanel('a', (content) => { content.append('first') })
  mount(renderer, el, createLayoutEngine({ root: stack('s1', panel('p1')) }))
  renderer.registerPanel('a', (content) => { content.append('second') })
  expect(el.querySelector('.dk-content')!.textContent).toBe('first')
})

describe('a layout inside a panel', () => {
  it('is left alone by the one around it', async () => {
    const el = newContainer()
    const inner = createLayoutEngine({ root: stack('is', panel('ia'), panel('ib')) })
    const outer = createLayoutEngine({
      root: { type: 'row', id: 'root', children: [stack('s1', panel('host', 'host')), stack('s2', panel('o1'))] },
      settings: { showHeaders: false },
    })
    const renderer = createDomRenderer()
    renderer.registerPanel('host', (content) => {
      const nested = createDomRenderer()
      nested.mount(content, inner)
      return { dispose: () => nested.unmount() }
    })
    mount(renderer, el, outer)

    outer.dispatch({ type: 'setPanelTitle', nodeId: 'host', title: 'OUTER' })
    outer.dispatch({ type: 'addPanel', panel: panel('o2'), targetId: 's2', position: 'right' })
    outer.dispatch({ type: 'maximize', nodeId: 's1' })
    await flushEngine()
    expect(Array.from(el.querySelectorAll('.dk-tab__title')).map((t) => t.textContent)).toEqual(['ia', 'ib'])
    expect(el.querySelector('.dk-controls button')!.getAttribute('aria-label')).toBe('Maximize')

    const tab = el.querySelector('[data-tab-panel="ib"]') as HTMLElement
    tab.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 50 }))
    expect(el.querySelectorAll('.dk-drag-proxy')).toHaveLength(1)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  })

  it('reports the focus to both', () => {
    const el = newContainer()
    const inner = createLayoutEngine({ root: stack('is', panel('ia', 'field')) })
    const outer = createLayoutEngine({ root: stack('s1', panel('host', 'host')) })
    const renderer = createDomRenderer()
    renderer.registerPanel('host', (content) => {
      const nested = createDomRenderer()
      nested.registerPanel('field', (c) => { c.append(document.createElement('input')) })
      nested.mount(content, inner)
      return { dispose: () => nested.unmount() }
    })
    mount(renderer, el, outer)
    el.querySelector('input')!.focus()
    expect([inner.getState().focusedNodeId, outer.getState().focusedNodeId]).toEqual(['ia', 'host'])
  })
})

describe('a factory or update that changes the layout itself', () => {
  function setup() {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's',
        children: [{ type: 'panel', id: 'a', panelType: 'first' }, { type: 'panel', id: 'b', panelType: 'second' }],
      },
    })
    return { container, engine }
  }

  it('registering another type from a factory fills its panels once', () => {
    const { container, engine } = setup()
    const renderer = createDomRenderer()
    const dispose = vi.fn()
    const second = vi.fn(() => ({ dispose }))
    renderer.registerPanel('first', () => { renderer.registerPanel('second', second) })
    renderer.mount(container, engine)
    expect(second).toHaveBeenCalledOnce()
    renderer.unmount()
    expect(dispose).toHaveBeenCalledOnce()
  })

  it('a panel that its own factory removes is disposed', () => {
    const { container, engine } = setup()
    const renderer = createDomRenderer()
    const dispose = vi.fn()
    renderer.registerPanel('first', () => {
      engine.dispatch({ type: 'removeNode', nodeId: 'a' })
      engine.flush()
      return { dispose }
    })
    renderer.registerPanel('second', () => {})
    renderer.mount(container, engine)
    expect(dispose).toHaveBeenCalledOnce()
    renderer.unmount()
    expect(dispose).toHaveBeenCalledOnce()
  })

  it('an update that unmounts the renderer ends the render without an error', () => {
    const { container, engine } = setup()
    // The engine reports there what a render throws.
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const renderer = createDomRenderer()
    const update = vi.fn(() => renderer.unmount())
    for (const type of ['first', 'second']) renderer.registerPanel(type, () => ({ update }))
    renderer.mount(container, engine)
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'a', title: 'new' })
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'b', title: 'new' })
    engine.flush()
    expect(update).toHaveBeenCalledOnce()
    expect(log).not.toHaveBeenCalled()
  })
})
