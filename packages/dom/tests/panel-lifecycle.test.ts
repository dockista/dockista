import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHistory, createLayoutEngine } from '@dockista/core'
import type { LayoutCommand, LayoutConfig, LayoutEngine, PanelNode, RowNode } from '@dockista/core'
import { createDomRenderer, edges } from '../src'
import type { DomRendererOptions, PanelHandle } from '../src'
import { stubPanes } from './helpers'

const panel = (id: string, extra = {}) => ({ type: 'panel' as const, id, panelType: 'x', title: id, ...extra })
const stack = (id: string, ...children: ReturnType<typeof panel>[]) => ({ type: 'stack' as const, id, children })

let engine: LayoutEngine
let renderer: ReturnType<typeof createDomRenderer>
let root: HTMLElement
let log: string[]
function mount(config: LayoutConfig, options?: DomRendererOptions, handle?: (id: string) => PanelHandle): void {
  log = []
  engine = createLayoutEngine(config)
  renderer = createDomRenderer(options)
  renderer.registerPanel('x', (el, node) => {
    log.push(`mount ${node.id}`)
    el.append(`Content of ${node.id}`)
    return handle?.(node.id)
  })
  const container = document.createElement('div')
  document.body.append(container)
  renderer.mount(container, engine)
  root = renderer.getRootElement()!
}
function run(...commands: LayoutCommand[]): void {
  for (const command of commands) engine.dispatch(command)
  engine.flush()
}
const content = (id: string) => root.querySelector<HTMLElement>(`[data-panel-id="${id}"]`)
const el = (id: string) => root.querySelector<HTMLElement>(`[data-node-id="${id}"]`)!
const open = (stackId: string, panelId: string): LayoutCommand => ({ type: 'setActivePanel', stackId, panelId })

afterEach(() => {
  renderer.unmount()
  document.body.replaceChildren()
})

describe('panels in the back', () => {
  it("'lazy' panels are created when they are shown for the first time, and then stay", () => {
    mount({ root: stack('s', panel('a'), panel('b', { render: 'lazy' }), panel('c', { render: 'lazy' })) })
    expect(log).toEqual(['mount a'])
    run(open('s', 'b'))
    run(open('s', 'a'))
    expect(log).toEqual(['mount a', 'mount b'])
    expect(content('b')!.textContent).toBe('Content of b')
  })

  it("'detach' takes the content out of the document and brings the same element back", () => {
    mount({ root: stack('s', panel('a', { render: 'detach' }), panel('b')) })
    const a = content('a')
    run(open('s', 'b'))
    expect(content('a')).toBeNull()
    run(open('s', 'a'))
    expect(content('a')).toBe(a)
    expect(log).toEqual(['mount a', 'mount b'])
  })

  it('the option applies to all panels that do not say it themselves', () => {
    mount({ root: { type: 'row', children: [stack('s', panel('a'), panel('b')), stack('t', panel('c'))] } }, { render: 'lazy' })
    expect(log).toEqual(['mount a', 'mount c'])
  })

  it('a lazy panel in a folded area is created when the area shows it', () => {
    mount({ root: stack('s', panel('a')), edges: { left: { stack: stack('e', panel('b', { render: 'lazy' })), collapsed: true, autoHide: true } } }, { features: [edges()] })
    expect(log).toEqual(['mount a'])
    root.querySelector<HTMLElement>('[data-tab-panel="b"]')!.click()
    expect(log).toEqual(['mount a', 'mount b'])
  })
})

it('panels hear when they become visible, active or move to another part', () => {
  const calls: string[] = []
  mount({ root: { type: 'row', children: [stack('s', panel('a'), panel('b')), stack('t', panel('c'))] } }, { features: [edges()] }, (id) => ({
    onVisible: (visible) => calls.push(`${id} ${visible ? 'visible' : 'hidden'}`),
    onActive: (active) => calls.push(`${id} ${active ? 'active' : 'inactive'}`),
    onLocation: (location) => calls.push(`${id} ${location}`),
  }))
  const since = (fn: () => void) => { calls.length = 0; fn(); return [...calls].sort() }
  expect(since(() => run(open('s', 'b'), { type: 'focusPanel', nodeId: 'b' }))).toEqual(['a hidden', 'b active', 'b visible'])
  expect(since(() => run({ type: 'maximize', nodeId: 't' }))).toEqual(['b hidden'])
  expect(since(() => run({ type: 'restore' }))).toEqual(['b visible'])
  expect(since(() => run({ type: 'moveToEdge', nodeId: 'b', edge: 'left' }))).toEqual(['a visible', 'b edge'])
})

it('getState is asked before a panel closes, so undo brings back what was in it', () => {
  let text = 'saved'
  mount({ root: stack('s', panel('a', { panelState: { text } }), panel('b')) }, undefined, (id) => (id === 'a' ? { getState: () => ({ text }) } : {}))
  const history = createHistory(engine)
  text = 'typed later'
  renderer.collectState()
  expect((engine.findNode('a') as PanelNode).panelState).toEqual({ text: 'typed later' })
  text = 'typed last'
  root.querySelector<HTMLElement>('[data-tab-panel="a"] .dk-tab__close')!.click()
  engine.flush()
  history.undo()
  expect((engine.findNode('a') as PanelNode).panelState).toEqual({ text: 'typed last' })
})

it('updateOptions changes labels, buttons and the splitter without creating the panels again', () => {
  mount({ root: { type: 'row', id: 'r', children: [stack('s', panel('a')), stack('t', panel('b'))] } })
  const before = content('a')
  renderer.updateOptions({ strings: { maximize: 'Groß' }, splitterSize: 9, buttons: { close: false } })
  expect(el('r').style.gridTemplateColumns).toBe('1fr 9px 1fr')
  expect(root.querySelector('.dk-controls button')!.getAttribute('aria-label')).toBe('Groß')
  expect(root.querySelector('.dk-stack-close')).toBeNull()
  expect(content('a')).toBe(before)
  expect(log).toHaveLength(2)
})

describe('hidden parts and limits', () => {
  const three = { type: 'row' as const, id: 'r', children: [stack('s', panel('a')), stack('t', panel('b')), stack('u', panel('c'))] }

  it('a hidden stack takes no space, keeps its size, and the splitter works on its neighbours', () => {
    mount({ root: { ...three, sizes: [1, 2, 1] } })
    run({ type: 'updateStack', nodeId: 't', patch: { hidden: true } })
    expect(el('r').style.gridTemplateColumns).toBe('1fr 0px 0px 4px 1fr')
    expect(el('t').classList.contains('dk-hidden')).toBe(true)
    const splitters = [...root.querySelectorAll<HTMLElement>('.dk-splitter')]
    expect(splitters.map((s) => s.hidden)).toEqual([true, false])

    stubPanes(el('r'), [200, 0, 200])
    splitters[1].dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 1, clientX: 200 }))
    document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 100, buttons: 1 }))
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 100 }))
    engine.flush()
    expect((engine.findNode('r') as RowNode).sizes).toEqual([0.5, 2, 1.5])
    run({ type: 'updateStack', nodeId: 't', patch: { hidden: undefined } })
    expect(el('t').classList.contains('dk-hidden')).toBe(false)
  })

  it('a hidden panel has no tab, and a stack of nothing else is hidden', () => {
    mount({ root: three })
    run({ type: 'addPanel', targetId: 's', position: 'tab', panel: { id: 'd', panelType: 'x' } }, { type: 'updatePanel', nodeId: 'd', patch: { hidden: true } })
    expect(root.querySelector<HTMLElement>('[data-tab-panel="d"]')!.hidden).toBe(true)
    expect(content('a')!.hidden).toBe(false)
    run({ type: 'updatePanel', nodeId: 'b', patch: { hidden: true } })
    expect(el('t').classList.contains('dk-hidden')).toBe(true)
  })

  it('the strictest panel decides the smallest and the largest size', () => {
    mount({ root: { type: 'row', id: 'r', children: [stack('s', panel('a', { minWidth: 120 }), panel('b', { minWidth: 200, maxWidth: 260 })), stack('t', panel('c'))] } })
    expect(el('r').style.gridTemplateColumns).toBe('minmax(200px, 1fr) 4px minmax(0px, 1fr)')
    stubPanes(el('r'), [500, 500])
    run({ type: 'resizeNode', nodeId: 'r', sizes: [2, 1] })
    expect(el('r').style.gridTemplateColumns).toBe('260px 4px minmax(0px, 1fr)')
  })
})

it('liveResize false changes the sizes only when the splitter is released', () => {
  mount({ root: { type: 'row', id: 'r', children: [stack('s', panel('a')), stack('t', panel('b'))] } }, { liveResize: false })
  stubPanes(el('r'), [200, 200])
  const splitter = root.querySelector<HTMLElement>('.dk-splitter')!
  const listener = vi.fn()
  engine.subscribe(listener)
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  splitter.dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 1, clientX: 200 }))
  document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 250, buttons: 1 }))
  frames.splice(0).forEach((cb) => cb(0))
  expect(splitter.style.transform).toBe('translateX(50px)')
  expect(listener).not.toHaveBeenCalled()
  document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 250 }))
  vi.unstubAllGlobals()
  expect(splitter.style.transform).toBe('')
  expect((engine.findNode('r') as RowNode).sizes).toEqual([1.25, 0.75])
})
