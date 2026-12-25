import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createDomRenderer } from '../src/renderer'
import { createLayoutEngine } from '@dockista/core'
import { flushEngine, observePanels } from './helpers'

describe('createDomRenderer', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  it('mounts and creates dk-root element', () => {
    const engine = createLayoutEngine()
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    expect(container.querySelector('.dk-root')).toBeTruthy()
    renderer.unmount()
  })

  it('renders a stack with tabs', () => {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'chart', title: 'Chart' },
          { type: 'panel', id: 'c2', panelType: 'table', title: 'Table' },
        ],
      },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const tabs = container.querySelectorAll('.dk-tab')
    expect(tabs.length).toBe(2)
    expect(tabs[0].textContent).toContain('Chart')
    renderer.unmount()
  })

  it('renders a row with grid template', () => {
    const engine = createLayoutEngine({
      root: {
        type: 'row', id: 'r1', sizes: [1, 2],
        children: [
          { type: 'stack', id: 's1', children: [{ type: 'panel', panelType: 'a' }] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', panelType: 'b' }] },
        ],
      },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)
    const row = container.querySelector('.dk-row') as HTMLElement
    expect(row).toBeTruthy()
    expect(row.style.gridTemplateColumns).toContain('1fr')
    renderer.unmount()
  })

  it('threads splitterSize into the grid template and --dk-splitter-size on root', () => {
    const engine = createLayoutEngine({
      root: {
        type: 'row', id: 'r1', sizes: [1, 1],
        children: [
          { type: 'stack', id: 's1', children: [{ type: 'panel', panelType: 'a' }] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', panelType: 'b' }] },
        ],
      },
    })
    const renderer = createDomRenderer({ splitterSize: 8 })
    renderer.mount(container, engine)

    const row = container.querySelector('.dk-row') as HTMLElement
    expect(row.style.gridTemplateColumns).toContain('8px')
    expect(row.style.gridTemplateColumns).not.toContain('4px')

    const rootEl = container.querySelector('.dk-root') as HTMLElement
    expect(rootEl.style.getPropertyValue('--dk-splitter-size')).toBe('8px')

    renderer.unmount()
  })

  it('defaults to the standard 4px splitter track when splitterSize is not set', () => {
    const engine = createLayoutEngine({
      root: {
        type: 'row', id: 'r1', sizes: [1, 1],
        children: [
          { type: 'stack', id: 's1', children: [{ type: 'panel', panelType: 'a' }] },
          { type: 'stack', id: 's2', children: [{ type: 'panel', panelType: 'b' }] },
        ],
      },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const row = container.querySelector('.dk-row') as HTMLElement
    expect(row.style.gridTemplateColumns).toContain('4px')

    const rootEl = container.querySelector('.dk-root') as HTMLElement
    expect(rootEl.style.getPropertyValue('--dk-splitter-size')).toBe('4px')

    renderer.unmount()
  })

  it('runs a registered panel factory for each visible panel', () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', children: [{ type: 'panel', panelType: 'chart', title: 'Chart' }] },
    })
    const renderer = createDomRenderer()
    const mountCb = vi.fn()
    observePanels(renderer, ['chart'], { onMount: mountCb })
    renderer.mount(container, engine)
    expect(mountCb).toHaveBeenCalledOnce()
    renderer.unmount()
  })

  it('disposes a registered panel on renderer unmount', () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', children: [{ type: 'panel', panelType: 'chart', title: 'Chart' }] },
    })
    const renderer = createDomRenderer()
    const unmountCb = vi.fn()
    observePanels(renderer, ['chart'], { onUnmount: unmountCb })
    renderer.mount(container, engine)
    renderer.unmount()
    expect(unmountCb).toHaveBeenCalledOnce()
  })

  describe('header in-place patching', () => {
    it('patches tab title text in place on setTitle, without rebuilding the tab element', async () => {
      const engine = createLayoutEngine({
        root: {
          type: 'stack', id: 's1',
          children: [
            { type: 'panel', id: 'c1', panelType: 'a', title: 'A' },
            { type: 'panel', id: 'c2', panelType: 'b', title: 'B' },
          ],
        },
      })
      const renderer = createDomRenderer()
      renderer.mount(container, engine)

      const headerBefore = container.querySelector('.dk-header')
      const tabBefore = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
      const titleElBefore = tabBefore.querySelector('.dk-tab__title') as HTMLElement

      engine.dispatch({ type: 'setPanelTitle', nodeId: 'c1', title: 'Renamed A' })
      await flushEngine()

      // Header and tab element identity preserved — no structural rebuild.
      expect(container.querySelector('.dk-header')).toBe(headerBefore)
      const tabAfter = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
      expect(tabAfter).toBe(tabBefore)
      expect(tabAfter.querySelector('.dk-tab__title')).toBe(titleElBefore)
      expect(titleElBefore.textContent).toBe('Renamed A')

      renderer.unmount()
    })

    it('toggles the close control in place when closable changes, without rebuilding the tab', async () => {
      const engine = createLayoutEngine({
        root: {
          type: 'stack', id: 's1',
          children: [
            { type: 'panel', id: 'c1', panelType: 'a', title: 'A', closable: true },
          ],
        },
      })
      const renderer = createDomRenderer()
      renderer.mount(container, engine)

      const tabBefore = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
      expect(tabBefore.querySelector('.dk-tab__close')).toBeTruthy()

      // childIds/activeIndex/maximized are unchanged — only closable flips — so this
      // must hit the in-place patch path, not a full header rebuild.
      engine.dispatch({
        type: 'loadLayout',
        config: {
            root: {
              type: 'stack', id: 's1',
              children: [
                { type: 'panel', id: 'c1', panelType: 'a', title: 'A', closable: false },
              ],
            },
          },
      })
      await flushEngine()

      const tabAfter = container.querySelector('[data-tab-panel="c1"]') as HTMLElement
      expect(tabAfter).toBe(tabBefore) // same tab element, not rebuilt
      expect(tabAfter.querySelector('.dk-tab__close')).toBeNull()

      renderer.unmount()
    })
  })
})
