import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutEngine, StackNode } from '@dockista/core'
import { contextMenu } from '../src/context-menu'
import type { ContextMenuOptions } from '../src/context-menu'
import type { FeatureInstance } from '../src/feature'

let root: HTMLElement
let engine: LayoutEngine
let feature: FeatureInstance
const closing: string[][] = []

function start(options?: ContextMenuOptions): void {
  root = document.createElement('div')
  root.className = 'dk-root'
  document.body.append(root)
  engine = createLayoutEngine({
    root: {
      type: 'stack', id: 's',
      children: ['a', 'b', 'c', 'd'].map((id) => ({ type: 'panel', id, panelType: 'x', title: id.toUpperCase(), pinned: id === 'a', closable: id !== 'd' })),
    },
  })
  for (const id of ['a', 'b', 'c', 'd']) {
    const tab = document.createElement('div')
    tab.className = 'dk-tab'
    tab.dataset.tabPanel = id
    root.append(tab)
  }
  feature = contextMenu(options)({
    root, engine, appEngine: engine, renderTree: () => {}, removeLater: (el: HTMLElement) => el.remove(), requestClose: (ids) => closing.push([...ids]), text: (_k, fallback) => fallback, dropTargetAt: () => null, showPreview() {}, reveal() {}, panel: () => null!,
  })
}
const rightClick = (id: string) => {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 5, clientY: 5 })
  root.querySelector(`[data-tab-panel="${id}"]`)!.dispatchEvent(event)
  return event
}
const items = () => [...root.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
const item = (label: string) => items().find((el) => el.textContent === label)!
const isOff = (label: string) => item(label).getAttribute('aria-disabled') === 'true'
const choose = (id: string, label: string) => { rightClick(id); item(label).click() }
const tabs = () => (engine.findNode('s') as StackNode).children.map((c) => c.id)

beforeEach(() => { closing.length = 0; start() })
afterEach(() => { feature.destroy(); root.remove() })

describe('tab menu', () => {
  it('closes what it says, but no pinned or protected tab along with others', () => {
    choose('b', 'Close')
    choose('b', 'Close others')
    choose('b', 'Close to the right')
    choose('c', 'Close all')
    choose('a', 'Close')
    expect(closing).toEqual([['b'], ['c'], ['c'], ['b', 'c'], ['a']])
    rightClick('d')
    expect(isOff('Close')).toBe(true)
    expect(isOff('Close to the right')).toBe(true)
  })

  it('splits, maximizes, floats, docks and pins', () => {
    choose('c', 'Pin')
    expect(tabs()).toEqual(['a', 'c', 'b', 'd'])
    rightClick('c')
    expect(item('Pin').getAttribute('aria-checked')).toBe('true')
    choose('b', 'Maximize')
    expect(engine.getState().maximizedNodeId).toBe('s')
    choose('b', 'Restore')
    choose('b', 'Float')
    expect(tabs()).toEqual(['a', 'c', 'd'])
    choose('b', 'Dock')
    expect(tabs()).toEqual(['a', 'c', 'b', 'd'])
    choose('b', 'Split right')
    expect(engine.getState().root).toMatchObject({ type: 'row', children: [{ id: 's' }, { children: [{ id: 'b' }] }] })
    rightClick('b')
    expect(isOff('Split down')).toBe(true)
  })

  it('offers only what is possible in a locked layout and on an edge', () => {
    engine.dispatch({ type: 'setSettings', settings: { locked: true } })
    rightClick('b')
    expect(['Close', 'Float', 'Split right'].map(isOff)).toEqual([true, true, true])
    engine.dispatch({ type: 'setSettings', settings: { locked: false } })
    engine.dispatch({ type: 'moveToEdge', nodeId: 'b', edge: 'left' })
    rightClick('b')
    expect(['Close', 'Maximize', 'Split down'].map(isOff)).toEqual([false, true, true])
  })

  it('takes own entries, and shows nothing for an empty list', () => {
    feature.destroy()
    root.remove()
    const run = vi.fn()
    start({ items: (panel, stack) => (panel.id === 'a' ? [] : ['close', 'separator', { label: `${panel.title} of ${stack.id}`, run }]) })
    choose('b', 'B of s')
    expect(run).toHaveBeenCalledOnce()
    expect(rightClick('a').defaultPrevented).toBe(true)
    expect(items()).toEqual([])
  })

  it('leaves everything else, and the tabs of a nested layout, alone', () => {
    const inner = document.createElement('div')
    inner.className = 'dk-root'
    inner.innerHTML = '<div class="dk-tab" data-tab-panel="a"></div>'
    root.append(inner)
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    inner.firstElementChild!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    feature.destroy()
    expect(rightClick('b').defaultPrevented).toBe(false)
  })
})
