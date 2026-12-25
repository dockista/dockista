import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHistory, createLayoutEngine } from '@dockista/core'
import type { LayoutEngine } from '@dockista/core'
import { floating } from '../src/floating'
import type { FloatingOptions } from '../src/floating'
import type { FeatureInstance } from '../src/feature'

const panel = (id: string) => ({ type: 'panel' as const, id, panelType: 'x', title: id.toUpperCase() })
let root: HTMLElement
let engine: LayoutEngine
let size: { width: number; height: number }
let feature: FeatureInstance
const closed: string[] = []
const trees = new Map<HTMLElement, string>()

function start(options?: FloatingOptions): void {
  root = document.createElement('div')
  size = { width: 1000, height: 600 }
  Object.defineProperties(root, { clientWidth: { get: () => size.width }, clientHeight: { get: () => size.height } })
  document.body.append(root)
  engine = createLayoutEngine({ root: { type: 'stack', id: 's', children: ['a', 'b', 'c'].map(panel) } })
  feature = floating(options)({
    root, engine, appEngine: engine,
    renderTree: (el, tree) => trees.set(el, tree.id),
    removeLater: (el: HTMLElement) => el.remove(), requestClose: (ids) => closed.push(...ids),
    text: (_key, fallback) => fallback, dropTargetAt: () => null, showPreview() {}, reveal() {}, panel: () => null!,
  })
  engine.subscribe((state) => feature.update(state))
}
const float = (nodeId: string, x = 100, y = 50) => {
  engine.dispatch({ type: 'floatNode', nodeId, bounds: { x, y, width: 300, height: 200 } })
  engine.flush()
}
const windows = () => [...root.querySelectorAll<HTMLElement>('.dk-float')]
const boxOf = (el: HTMLElement) => ['left', 'top', 'width', 'height'].map((k) => parseFloat(el.style.getPropertyValue(k)))
const bounds = (i = 0) => { const { x, y, width, height } = engine.getState().floating[i]; return [x, y, width, height] }
const pointer = (target: EventTarget, type: string, x: number, y: number, more = {}) =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1, ...more }))
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
const key = (el: Element, name: string, more = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }))

beforeEach(() => { closed.length = 0; trees.clear() })
afterEach(() => { feature.destroy(); engine.destroy(); root.remove(); document.body.className = '' })

describe('floating windows', () => {
  it('shows a named window per group in stacking order and removes it again', () => {
    start()
    float('a')
    float('b')
    const [a, b] = windows()
    expect(boxOf(a)).toEqual([100, 50, 300, 200])
    expect(a.getAttribute('aria-label')).toBe('A')
    expect(trees.get(a.querySelector('.dk-float__body')!)).toBe(engine.getParent('a')!.id)
    pointer(a.querySelector('.dk-float__body')!, 'pointerdown', 0, 0)
    engine.flush()
    expect(windows()).toEqual([a, b])
    expect([a.style.zIndex, b.style.zIndex]).toEqual(['2', '1'])
    engine.dispatch({ type: 'removeNode', nodeId: 'a' })
    engine.flush()
    expect(windows()).toEqual([b])
  })

  it('moves with the pointer, tells the engine once, and undo puts it back', async () => {
    start()
    float('a')
    const history = createHistory(engine)
    const commands: string[] = []
    engine.subscribe((_, list) => commands.push(...list.map((c) => c.type)))
    const [win] = windows()
    pointer(win.querySelector('.dk-float__bar')!, 'pointerdown', 10, 10)
    pointer(window, 'pointermove', 30, 20)
    pointer(window, 'pointermove', 999, 999, { pointerId: 2 })
    await frame()
    expect(boxOf(win)).toEqual([120, 60, 300, 200])
    expect(bounds()).toEqual([100, 50, 300, 200])
    pointer(window, 'pointerup', 60, 30)
    engine.flush()
    expect(bounds()).toEqual([150, 70, 300, 200])
    expect(boxOf(win)).toEqual([150, 70, 300, 200])
    expect(commands).toEqual(['setFloatingBounds'])
    history.undo()
    expect(boxOf(win)).toEqual([100, 50, 300, 200])
  })

  it('puts the window back on Escape and leaves no listeners or classes behind', async () => {
    start()
    float('a')
    const [win] = windows()
    pointer(win.querySelector('.dk-float__grip--se')!, 'pointerdown', 0, 0)
    pointer(window, 'pointermove', 50, 50)
    await frame()
    expect(boxOf(win)).toEqual([100, 50, 350, 250])
    expect(document.body.className).toBe('dk-dragging')
    key(document.body, 'Escape')
    expect(boxOf(win)).toEqual([100, 50, 300, 200])
    expect(document.body.className).toBe('')
    pointer(window, 'pointermove', 90, 90)
    await frame()
    expect(bounds()).toEqual([100, 50, 300, 200])
  })

  it('stops the drag if the group disappears meanwhile', async () => {
    start()
    float('a')
    pointer(windows()[0].querySelector('.dk-float__bar')!, 'pointerdown', 0, 0)
    pointer(window, 'pointermove', 9, 9)
    await frame()
    engine.dispatch({ type: 'removeNode', nodeId: 'a' })
    engine.flush()
    expect(document.body.className).toBe('')
    pointer(window, 'pointerup', 9, 9)
    expect(engine.getState().floating).toEqual([])
  })

  it('can be moved and resized with the keyboard, several times within a frame', () => {
    start()
    float('a')
    const bar = windows()[0].querySelector('.dk-float__bar')!
    key(bar, 'ArrowRight')
    key(bar, 'ArrowRight')
    key(bar, 'ArrowDown', { shiftKey: true })
    key(bar, 'ArrowLeft', { ctrlKey: true })
    expect(bounds()).toEqual([120, 51, 290, 200])
  })

  it('docks and closes by button, but not while the layout is locked', () => {
    start()
    float('a')
    float('s')
    expect(engine.getState().root).toBeNull()
    const button = (i: number, name: string) => windows()[i].querySelector<HTMLElement>(`.dk-float__${name}`)!
    button(0, 'close').click()
    expect(closed).toEqual([engine.getState().floating[0].id])
    button(1, 'dock').click()
    engine.flush()
    expect(engine.getState().root).toMatchObject({ id: 's' })
    engine.dispatch({ type: 'setSettings', settings: { locked: true } })
    engine.flush()
    button(0, 'dock').click()
    key(windows()[0].querySelector('.dk-float__bar')!, 'ArrowRight')
    expect(bounds()).toEqual([100, 50, 300, 200])
  })

  it('stays reachable in a small layout without forgetting its place', () => {
    start()
    float('a', 5000, 400)
    expect(boxOf(windows()[0])).toEqual([900, 400, 300, 200])
    expect(bounds()[0]).toBe(5000)
  })

  it('stays in the corner it was put into when the layout grows', () => {
    start()
    float('a', 600, 50)
    key(windows()[0].querySelector('.dk-float__bar')!, 'ArrowRight')
    expect(engine.getState().floating[0]).toMatchObject({ x: 90, anchorX: 'right', y: 50 })
    size = { width: 1400, height: 900 }
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'a', title: 'A2' })
    engine.flush()
    expect(boxOf(windows()[0])).toEqual([1010, 50, 300, 200])
  })

  it('lets the app adjust the position and tells it when the drag is over', async () => {
    const end = vi.fn()
    const adjust = vi.fn(() => ({ move: (r: { x: number; y: number; width: number; height: number }) => ({ ...r, y: 7 }), end }))
    start({ adjust })
    float('a')
    float('b', 500, 300)
    pointer(windows()[0].querySelector('.dk-float__bar')!, 'pointerdown', 0, 0)
    pointer(window, 'pointerup', 5, 5)
    expect(bounds().slice(0, 2)).toEqual([500, 300])
    expect(boxOf(windows()[0])).toEqual([105, 7, 300, 200])
    expect(adjust).toHaveBeenCalledWith(expect.objectContaining({ others: [{ x: 500, y: 300, width: 300, height: 200 }] }))
    expect(end).toHaveBeenCalledOnce()
  })
})
