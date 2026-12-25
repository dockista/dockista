import { describe, it, expect, vi } from 'vitest'
import { createDomRenderer } from '../src/renderer'
import { ICONS } from '../src/icons'
import { createLayoutEngine } from '@dockista/core'
import { flushEngine } from './helpers'

const SVG_NS = 'http://www.w3.org/2000/svg'

// static SVG icons used to be assigned via `btn.innerHTML = ICONS.x`
// (a plain string). Under a strict CSP with `require-trusted-types-for 'script'`
// (common at banks), every innerHTML assignment throws and crashes header rendering.
// icons.ts now exports createElementNS-based BUILDER functions instead of strings, and
// renderer.ts builds+appends the returned SVGElement instead of parsing HTML.
describe('SVG icon builders (Trusted Types safety)', () => {
  it('ICONS exposes builder FUNCTIONS, not SVG strings', () => {
    // Meaningful RED against the old code: ICONS.close etc. used to be plain strings.
    expect(typeof ICONS.close).toBe('function')
    expect(typeof ICONS.maximize).toBe('function')
    expect(typeof ICONS.restore).toBe('function')
    expect(typeof ICONS.popout).toBe('function')
    expect(typeof ICONS.dropdown).toBe('function')
  })

  it('each builder returns a fresh SVGElement built via createElementNS', () => {
    const a = ICONS.close()
    const b = ICONS.close()
    expect(a instanceof SVGElement).toBe(true)
    expect(a.namespaceURI).toBe(SVG_NS)
    expect(a.tagName.toLowerCase()).toBe('svg')
    // Fresh instance every call — never a shared/cached node reused across buttons.
    expect(a).not.toBe(b)
  })

  it('never assigns innerHTML/insertAdjacentHTML/outerHTML while mounting tab controls', () => {
    // The behavioral guard for the grep gate: if any code path still parses HTML
    // strings to build icons, this setter fires. Genuine RED on the old code, which
    // called `btn.innerHTML = ICONS.x` at mount for both the close and maximize buttons.
    const setSpy = vi.spyOn(Element.prototype, 'innerHTML', 'set')
    const adjSpy = vi.spyOn(Element.prototype, 'insertAdjacentHTML')

    const container = document.createElement('div')
    document.body.appendChild(container)
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }],
      },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    expect(setSpy).not.toHaveBeenCalled()
    expect(adjSpy).not.toHaveBeenCalled()

    renderer.unmount()
    setSpy.mockRestore()
    adjSpy.mockRestore()
  })

  it('the close and maximize control buttons each contain a real <svg> built via createElementNS', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }],
      },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const closeSvg = container.querySelector('.dk-tab__close svg')
    const maxSvg = container.querySelector('.dk-controls button svg')
    expect(closeSvg).toBeInstanceOf(SVGElement)
    expect(maxSvg).toBeInstanceOf(SVGElement)
    expect(closeSvg?.namespaceURI).toBe(SVG_NS)
    expect(maxSvg?.namespaceURI).toBe(SVG_NS)

    renderer.unmount()
  })

  it('patchMaxBtn swaps the icon content between maximize and restore', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [{ type: 'panel', id: 'c1', panelType: 'a', title: 'A' }],
      },
    })
    const renderer = createDomRenderer()
    renderer.mount(container, engine)

    const maxBtn = container.querySelector('.dk-controls button') as HTMLElement
    // Maximize icon is a bare rect (no path).
    expect(maxBtn.querySelector('svg > rect')).toBeTruthy()
    expect(maxBtn.querySelector('svg > path')).toBeNull()

    engine.dispatch({ type: 'maximize', nodeId: 's1' })
    await flushEngine()

    // Restore icon adds a path alongside the rect — content actually changed, not just
    // the aria-label (covered separately in accessibility.test.ts).
    expect(maxBtn.querySelector('svg > rect')).toBeTruthy()
    expect(maxBtn.querySelector('svg > path')).toBeTruthy()

    engine.dispatch({ type: 'restore' })
    await flushEngine()

    expect(maxBtn.querySelector('svg > path')).toBeNull()

    renderer.unmount()
  })
})
