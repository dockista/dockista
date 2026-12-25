import { describe, it, expect } from 'vitest'
import { createDomRenderer } from '../src/renderer'
import { createLayoutEngine } from '@dockista/core'
import { flushEngine } from './helpers'

// `strings` overrides the built-in English aria-labels/titles the
// renderer produces (Close, Maximize, Restore, Pop out). Omitted entirely (the
// default) must reproduce the exact English text Phases 6/10 shipped -- no dead
// option, no behavior change for a host that never sets it.
function mount(strings?: Record<string, string>) {
  const engine = createLayoutEngine({
    root: {
      type: 'stack', id: 's1',
      children: [{ type: 'panel', id: 'c1', panelType: 'chart', title: 'Chart' }],
    },
  })
  const renderer = createDomRenderer(strings ? { strings } : undefined)
  const container = document.createElement('div')
  document.body.appendChild(container)
  renderer.mount(container, engine)
  return { engine, renderer, container }
}

describe('i18n strings option', () => {
  it('without strings, every control uses the English defaults', () => {
    const { container, renderer } = mount()

    const closeBtn = container.querySelector('.dk-stack-close') as HTMLButtonElement
    expect(closeBtn.getAttribute('aria-label')).toBe('Close')
    expect(closeBtn.title).toBe('Close')

    const maxBtn = container.querySelector('.dk-controls button') as HTMLButtonElement
    expect(maxBtn.getAttribute('aria-label')).toBe('Maximize')
    expect(maxBtn.title).toBe('Maximize')

    const tabCloseBtn = container.querySelector('.dk-tab__close') as HTMLButtonElement
    expect(tabCloseBtn.getAttribute('aria-label')).toBe('Close Chart')

    renderer.unmount()
  })

  it('with strings overrides, control aria-labels use the overridden text; missing keys fall back to English', async () => {
    const { container, engine, renderer } = mount({ close: 'Fermer', maximize: 'Agrandir' })

    const closeBtn = container.querySelector('.dk-stack-close') as HTMLButtonElement
    expect(closeBtn.getAttribute('aria-label')).toBe('Fermer')

    const maxBtn = container.querySelector('.dk-controls button') as HTMLButtonElement
    expect(maxBtn.getAttribute('aria-label')).toBe('Agrandir')

    const tabCloseBtn = container.querySelector('.dk-tab__close') as HTMLButtonElement
    expect(tabCloseBtn.getAttribute('aria-label')).toBe('Fermer Chart')

    // 'restore' was never overridden -- falls back to the English default.
    engine.dispatch({ type: 'maximize', nodeId: 's1' })
    await flushEngine()
    expect(maxBtn.getAttribute('aria-label')).toBe('Restore')

    renderer.unmount()
  })
})
