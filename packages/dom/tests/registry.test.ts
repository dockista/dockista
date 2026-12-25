import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createDomRenderer } from '../src/renderer'
import { createLayoutEngine } from '@dockista/core'
import type { PanelNode } from '@dockista/core'
import { flushEngine } from './helpers'

describe('registerPanel', () => {
  it('calls the factory on mount with the content element and node, and its returned dispose on removal', async () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'chart', title: 'Chart' }] },
    })
    const renderer = createDomRenderer()
    const dispose = vi.fn()
    const factory = vi.fn((el: HTMLElement, _node: PanelNode) => {
      el.dataset.mounted = 'chart-widget'
      return { dispose }
    })
    renderer.registerPanel('chart', factory)

    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    const contentEl = container.querySelector('[data-panel-id="c1"]') as HTMLElement
    expect(factory).toHaveBeenCalledOnce()
    expect(factory.mock.calls[0][0]).toBe(contentEl)
    expect(factory.mock.calls[0][1]).toMatchObject({ id: 'c1', panelType: 'chart' })
    expect(contentEl.dataset.mounted).toBe('chart-widget')
    expect(dispose).not.toHaveBeenCalled()

    engine.dispatch({ type: 'removeNode', nodeId: 'c1' })
    await flushEngine()

    expect(dispose).toHaveBeenCalledOnce()

    renderer.unmount()
  })

  it('does not call dispose for a component whose factory returned nothing (void)', async () => {
    const engine = createLayoutEngine({
      root: { type: 'stack', id: 's1', children: [{ type: 'panel', id: 'c1', panelType: 'table' }] },
    })
    const renderer = createDomRenderer()
    const factory = vi.fn(() => undefined)
    renderer.registerPanel('table', factory)

    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)
    expect(factory).toHaveBeenCalledOnce()

    // No dispose registered — must not throw on removal.
    engine.dispatch({ type: 'removeNode', nodeId: 'c1' })
    await expect(flushEngine()).resolves.toBeUndefined()

    renderer.unmount()
  })

  it('only invokes the factory for its own registered panelType', () => {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'chart' },
          { type: 'panel', id: 'c2', panelType: 'table' },
        ],
      },
    })
    const renderer = createDomRenderer()
    const chartFactory = vi.fn()
    renderer.registerPanel('chart', chartFactory)

    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    expect(chartFactory).toHaveBeenCalledOnce()
    expect(chartFactory.mock.calls[0][1]).toMatchObject({ id: 'c1' })

    renderer.unmount()
  })
})

describe('a panel type that is not registered', () => {
  const warn = vi.spyOn(console, 'warn')
  beforeEach(() => {
    vi.useFakeTimers()
    warn.mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function mountCharts() {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [{ type: 'panel', id: 'c1', panelType: 'chart' }, { type: 'panel', id: 'c2', panelType: 'chart' }],
      },
    })
    const renderer = createDomRenderer()
    renderer.mount(document.createElement('div'), engine)
    return { engine, renderer }
  }

  it('is reported once, a moment later', () => {
    const { engine, renderer } = mountCharts()
    expect(warn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10_000)
    engine.dispatch({ type: 'addPanel', targetId: 's1', position: 'tab', panel: { panelType: 'chart' } })
    engine.flush()
    vi.advanceTimersByTime(10_000)
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('"chart"'))
    renderer.unmount()
  })

  it('is not reported when it is registered after mount', () => {
    const { renderer } = mountCharts()
    vi.advanceTimersByTime(500)
    renderer.registerPanel('chart', () => {})
    vi.advanceTimersByTime(10_000)
    expect(warn).not.toHaveBeenCalled()
    renderer.unmount()
  })

  it('is not reported when its panels are gone by then', () => {
    mountCharts().renderer.unmount()
    vi.advanceTimersByTime(10_000)
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('getRootElement', () => {
  it('returns null before mount', () => {
    const renderer = createDomRenderer()
    expect(renderer.getRootElement()).toBeNull()
  })

  it('returns the .dk-root element after mount', () => {
    const engine = createLayoutEngine()
    const renderer = createDomRenderer()
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)

    const rootEl = renderer.getRootElement()
    expect(rootEl).toBe(container.querySelector('.dk-root'))
    expect(rootEl?.classList.contains('dk-root')).toBe(true)

    renderer.unmount()
  })

  it('returns null again after unmount', () => {
    const engine = createLayoutEngine()
    const renderer = createDomRenderer()
    const container = document.createElement('div'); document.body.appendChild(container)
    renderer.mount(container, engine)
    renderer.unmount()
    expect(renderer.getRootElement()).toBeNull()
  })
})
