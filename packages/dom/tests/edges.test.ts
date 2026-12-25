import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { EdgeName, LayoutEngine, LayoutNode } from '@dockista/core'
import { edges } from '../src/edges'
import type { EdgesOptions } from '../src/edges'
import type { FeatureInstance } from '../src/feature'

const panel = (id: string) => ({ type: 'panel' as const, id, panelType: 'x', title: id })
let root: HTMLElement
let engine: LayoutEngine
let feature: FeatureInstance
let headers: Record<string, unknown>

// Stands in for the renderer: draws the tabs, and opens the one that is clicked.
function renderTree(el: HTMLElement, tree: LayoutNode, header?: unknown): void {
  headers[el.parentElement!.dataset.edge!] = header
  if (tree.type !== 'stack') return
  if (el.childElementCount !== tree.children.length) {
    el.replaceChildren(...tree.children.map((c) => {
      const tab = document.createElement('div')
      tab.className = 'dk-tab'
      tab.tabIndex = 0
      tab.dataset.tabPanel = c.id
      tab.addEventListener('click', () => engine.dispatch({ type: 'setActivePanel', stackId: tree.id, panelId: c.id }))
      return tab
    }))
  }
  tree.children.forEach((c, i) => el.children[i].setAttribute('aria-selected', String(i === tree.activeIndex)))
}

function start(options?: EdgesOptions): void {
  headers = {}
  root = document.createElement('div')
  Object.defineProperties(root, { clientWidth: { value: 1000 }, clientHeight: { value: 600 } })
  document.body.append(root)
  engine = createLayoutEngine({
    root: { type: 'stack', id: 'main', children: [panel('m')] },
    edges: {
      left: { size: 200, stack: { type: 'stack', id: 'l', children: [panel('a'), panel('b')] } },
      bottom: { size: 150, collapsed: true, autoHide: true, stack: { type: 'stack', id: 'bot', children: [panel('c'), panel('d')] } },
    },
  })
  feature = edges(options)({ root, engine, appEngine: engine, renderTree, removeLater: (el: HTMLElement) => el.remove(), requestClose: () => {}, text: (_k, fallback) => fallback, dropTargetAt: () => null, showPreview() {}, reveal() {}, panel: () => null! })
  feature.update(engine.getState())
  engine.subscribe((state) => feature.update(state))
}
const edge = (name: EdgeName) => root.querySelector<HTMLElement>(`.dk-edge--${name}`)!
const tab = (id: string) => root.querySelector<HTMLElement>(`[data-tab-panel="${id}"]`)!
const click = (id: string) => { tab(id).click(); engine.flush() }
const area = (name: EdgeName) => engine.getState().edges[name]!
const peeks = (name: EdgeName) => edge(name).classList.contains('dk-edge--peek')
const key = (el: Element, name: string, more = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, composed: true, ...more }))
const pointer = (target: EventTarget, type: string, x: number, more = {}) =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: 0, button: 0, pointerId: 1, ...more }))

beforeEach(() => start())
afterEach(() => { vi.useRealTimers(); feature.destroy(); engine.destroy(); root.remove() })

describe('edge areas', () => {
  it('make room for open areas and for the tabs of folded ones, and give it back', () => {
    expect(edge('left').style.width).toBe('200px')
    expect(root.style.paddingLeft).toBe('200px')
    expect(edge('bottom').classList.contains('dk-edge--closed')).toBe(true)
    // Between the side areas, not below them.
    expect([edge('bottom').style.left, edge('bottom').style.right]).toEqual(['200px', '0px'])
    expect(headers).toEqual({ left: 'left', bottom: 'bottom' })
    engine.dispatch({ type: 'setEdge', edge: 'left', area: null })
    engine.flush()
    expect(edge('left')).toBeNull()
    expect(root.style.paddingLeft).toBe('')
  })

  it('fold when the open tab is clicked, open with any tab, and only switch otherwise', () => {
    click('b')
    expect(area('left')).toMatchObject({ collapsed: false, stack: { activeIndex: 1 } })
    click('b')
    expect(area('left').collapsed).toBe(true)
    expect(edge('left').classList.contains('dk-edge--closed')).toBe(true)
    click('a')
    expect(area('left')).toMatchObject({ collapsed: false, stack: { activeIndex: 0 } })
    key(tab('a'), 'Enter')
    expect(area('left').collapsed).toBe(true)
  })

  it('show an auto-hide panel above the layout without moving it, and never save that', () => {
    click('d')
    expect(peeks('bottom')).toBe(true)
    expect(edge('bottom').style.height).toBe('150px')
    expect(root.style.paddingBottom).not.toBe('150px')
    expect(area('bottom').collapsed).toBe(true)
    click('c')
    expect(peeks('bottom')).toBe(true)
    click('c')
    expect(peeks('bottom')).toBe(false)
  })

  it('hide it on Escape with the focus back on the tab, and when something else is used', () => {
    click('c')
    tab('d').focus()
    key(tab('d'), 'Escape')
    expect(peeks('bottom')).toBe(false)
    expect(document.activeElement).toBe(tab('c'))
    click('c')
    click('c')
    click('c')
    pointer(edge('bottom'), 'pointerdown', 0)
    expect(peeks('bottom')).toBe(true)
    pointer(document.body, 'pointerdown', 0)
    expect(peeks('bottom')).toBe(false)
  })

  it('leave Escape to a menu in the panel', () => {
    click('c')
    tab('c').addEventListener('keydown', (e) => e.preventDefault())
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    event.preventDefault()
    document.dispatchEvent(event)
    expect(peeks('bottom')).toBe(true)
  })

  it('have one button to keep a panel open and fold it again', () => {
    const button = () => feature.controls!(area('bottom').stack)[0]
    click('c')
    expect(button()).toMatchObject({ label: 'Keep open', pressed: false })
    button().run()
    engine.flush()
    expect(peeks('bottom')).toBe(false)
    expect(root.style.paddingBottom).toBe('150px')
    expect(button().pressed).toBe(true)
    expect(feature.controls!({ id: 'main', type: 'stack', children: [], activeIndex: 0 })).toEqual([])
  })

  it('are resized with pointer and keyboard within their limits, in one step per drag', async () => {
    const commands: string[] = []
    engine.subscribe((_, list) => commands.push(...list.map((c) => c.type)))
    const sash = edge('left').querySelector('.dk-edge__sash')!
    pointer(sash, 'pointerdown', 200)
    pointer(window, 'pointermove', 260)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(root.style.paddingLeft).toBe('260px')
    expect(edge('bottom').style.left).toBe('260px')
    pointer(window, 'pointerup', 5000)
    engine.flush()
    expect(area('left').size).toBe(900)
    expect(commands).toEqual(['setEdge'])
    key(sash, 'ArrowLeft')
    key(sash, 'ArrowLeft', { shiftKey: true })
    expect(area('left').size).toBe(840)
    pointer(sash, 'pointerdown', 0)
    pointer(window, 'pointerup', -5000)
    expect(area('left').size).toBe(80)
  })

  it('do nothing while the layout is locked, except showing a panel', () => {
    engine.dispatch({ type: 'setSettings', settings: { locked: true } })
    engine.flush()
    click('a')
    expect(area('left').collapsed).toBe(false)
    key(edge('left').querySelector('.dk-edge__sash')!, 'ArrowRight')
    expect(area('left').size).toBe(200)
    click('c')
    expect(peeks('bottom')).toBe(true)
  })

  it('can open while the pointer rests on a tab, but not for touch', () => {
    feature.destroy()
    root.remove()
    vi.useFakeTimers()
    start({ hoverDelay: 300 })
    pointer(tab('d'), 'pointerover', 0, { pointerType: 'touch' })
    vi.advanceTimersByTime(400)
    expect(peeks('bottom')).toBe(false)
    pointer(tab('d'), 'pointerover', 0, { pointerType: 'mouse' })
    vi.advanceTimersByTime(200)
    expect(peeks('bottom')).toBe(false)
    vi.advanceTimersByTime(200)
    expect(peeks('bottom')).toBe(true)
    expect(area('bottom').stack.activeIndex).toBe(1)
    edge('bottom').dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }))
    vi.advanceTimersByTime(400)
    expect(peeks('bottom')).toBe(false)
  })

  it('leaves nothing behind', () => {
    click('c')
    feature.destroy()
    expect(root.childElementCount).toBe(0)
    expect(root.getAttribute('style') ?? '').toBe('')
  })
})
