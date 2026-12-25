import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import { stacksOf } from '@dockista/core/internal'
import type { LayoutEngine, LayoutState, StackNode } from '@dockista/core'
import { keyboard } from '../src/keyboard'
import type { KeyboardOptions } from '../src/keyboard'
import type { FeatureInstance } from '../src/feature'

const stack = (id: string, ...panels: string[]) => ({
  type: 'stack' as const, id, children: panels.map((p) => ({ type: 'panel' as const, id: p, panelType: 'x', title: p.toUpperCase() })),
})
let root: HTMLElement
let engine: LayoutEngine
let feature: FeatureInstance
// Left column, and two groups on top of each other on the right.
const BOXES: Record<string, [number, number, number, number]> = {
  l: [0, 0, 400, 600], t: [400, 0, 600, 300], u: [400, 300, 600, 300],
}

function draw(state: LayoutState): void {
  root.querySelectorAll('.dk-stack').forEach((el) => el.remove())
  for (const s of stacksOf(state)) {
    const el = document.createElement('div')
    el.className = 'dk-stack'
    el.dataset.nodeId = s.id
    const [left, top, width, height] = BOXES[s.id] ?? [2000, 0, 10, 10]
    el.getBoundingClientRect = () => ({ left, top, right: left + width, bottom: top + height }) as DOMRect
    for (const panel of s.children) {
      const tab = document.createElement('div')
      tab.className = 'dk-tab'
      tab.tabIndex = 0
      tab.dataset.tabPanel = panel.id
      el.append(tab)
    }
    root.append(el)
  }
  feature?.update(state)
}

function start(options?: KeyboardOptions): void {
  root = document.createElement('div')
  root.className = 'dk-root'
  root.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 600 }) as DOMRect
  document.body.append(root)
  engine = createLayoutEngine({
    root: { type: 'row', id: 'row', children: [stack('l', 'a', 'b', 'c'), { type: 'column', id: 'col', children: [stack('t', 'd'), stack('u', 'e')] }] },
  })
  feature = keyboard(options)({ root, engine, appEngine: engine, renderTree: () => {}, removeLater: (el: HTMLElement) => el.remove(), requestClose: () => {}, text: (_k, fallback) => fallback, dropTargetAt: () => null, showPreview() {}, reveal() {}, panel: () => null! })
  draw(engine.getState())
  engine.subscribe(draw)
}
const tab = (id: string) => root.querySelector<HTMLElement>(`[data-tab-panel="${id}"]`)!
const focused = () => (document.activeElement as HTMLElement).dataset.tabPanel
const press = (keys: string, target: Element = document.activeElement!) => {
  const parts = keys.split('+')
  const event = new KeyboardEvent('keydown', {
    key: parts.at(-1), ctrlKey: parts.includes('Ctrl'), altKey: parts.includes('Alt'), shiftKey: parts.includes('Shift'), bubbles: true, cancelable: true, composed: true,
  })
  target.dispatchEvent(event)
  return event
}
const tabsOf = (id: string) => (engine.findNode(id) as StackNode).children.map((c) => c.id)
const hint = () => root.querySelector('.dk-move-hint')!.textContent!
const preview = () => {
  const el = root.querySelector<HTMLElement>('.dk-drop-indicator')!
  if (!el.classList.contains('dk-drop-indicator--visible')) return null
  return ['left', 'top', 'width', 'height'].map((k) => Math.round(parseFloat(el.style.getPropertyValue(k))))
}

beforeEach(() => { start(); tab('a').focus() })
afterEach(() => { feature.destroy(); engine.destroy(); root.remove() })

describe('shortcuts', () => {
  it('step through tabs and groups, around the end, and jump by position on the screen', () => {
    press('Ctrl+Alt+PageDown')
    expect(focused()).toBe('b')
    press('Ctrl+Alt+PageUp')
    press('Ctrl+Alt+PageUp')
    expect(focused()).toBe('c')
    press('F6')
    expect(focused()).toBe('d')
    press('Shift+F6')
    press('Shift+F6')
    expect(focused()).toBe('e')
    press('Ctrl+Alt+ArrowUp')
    expect(focused()).toBe('d')
    press('Ctrl+Alt+ArrowLeft')
    expect(focused()).toBe('c')
    expect(engine.getState().focusedNodeId).toBe('c')
    press('Ctrl+Alt+ArrowLeft')
    expect(focused()).toBe('c')
  })

  it('skip collapsed tab groups and groups behind a maximized one', () => {
    engine.dispatch({ type: 'groupPanels', panelIds: ['b'], group: { id: 'g', collapsed: true } })
    engine.flush()
    tab('a').focus()
    press('Ctrl+Alt+PageDown')
    expect(focused()).toBe('c')
    press('Ctrl+F10')
    expect(engine.getState().maximizedNodeId).toBe('l')
    press('F6')
    expect(focused()).toBe('c')
    press('Ctrl+F10')
    expect(engine.getState().maximizedNodeId).toBeNull()
  })

  it('leave a key alone that a panel used, that is switched off, or that belongs to an inner layout', () => {
    tab('a').addEventListener('keydown', (e) => e.preventDefault(), { once: true })
    press('F6')
    expect(focused()).toBe('a')
    feature.destroy()
    root.remove()
    start({ keymap: { nextGroup: null, pin: 'Ctrl+Shift+F8' } })
    tab('b').focus()
    expect(press('F6').defaultPrevented).toBe(false)
    press('Ctrl+Shift+F8')
    expect(tabsOf('l')).toEqual(['a', 'b', 'c'])
    expect(engine.findNode('a')).toMatchObject({ pinned: true })
    const inner = document.createElement('div')
    inner.className = 'dk-root'
    root.append(inner)
    expect(press('Shift+F6', inner).defaultPrevented).toBe(false)
  })
})

describe('moving a panel', () => {
  it('goes to another group as a tab, with preview and explanation', () => {
    press('Ctrl+F7')
    expect(hint()).toContain('Move A')
    expect(preview()).toEqual([0, 0, 400, 600])
    press('ArrowRight')
    press('ArrowDown')
    expect(hint()).toContain('group of E')
    press('Enter')
    expect(hint()).toContain('as a tab next to E')
    press('Enter')
    expect(tabsOf('u')).toEqual(['e', 'a'])
    expect(focused()).toBe('a')
    expect([hint(), preview()]).toEqual(['', null])
  })

  it('goes beside a group, also its own, and beside the whole layout', () => {
    press('Ctrl+F7')
    press('Enter')
    press('ArrowLeft')
    expect(preview()).toEqual([0, 0, 200, 600])
    press('ArrowRight')
    expect(preview()).toEqual([0, 0, 400, 600])
    press('ArrowRight')
    press('Enter')
    expect(engine.getState().root).toMatchObject({ children: [{ id: 'l' }, { children: [{ id: 'a' }] }, { id: 'col' }] })
    press('Ctrl+F7')
    press('Enter')
    press('Shift+ArrowDown')
    expect(preview()).toEqual([0, 400, 1000, 200])
    press('Enter')
    expect(engine.getState().root).toMatchObject({ type: 'column', children: [{ id: 'row' }, { children: [{ id: 'a' }] }] })
  })

  it('goes back step by step with Escape, and ends with the pointer or when the panel is gone', () => {
    const before = engine.getState().root
    press('Ctrl+F7')
    press('Enter')
    press('Escape')
    expect(hint()).toContain('Move A')
    press('Escape')
    expect(preview()).toBeNull()
    press('Ctrl+F7')
    root.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    expect(preview()).toBeNull()
    expect(engine.getState().root).toBe(before)
    press('Ctrl+F7')
    engine.dispatch({ type: 'removeNode', nodeId: 'a' })
    engine.flush()
    expect(preview()).toBeNull()
  })

  it('respects locks, and keeps all keys to itself meanwhile', () => {
    engine.dispatch({ type: 'updateStack', nodeId: 't', patch: { locked: 'no-drop' } })
    engine.dispatch({ type: 'updateStack', nodeId: 'u', patch: { locked: true } })
    engine.flush()
    tab('a').focus()
    press('Ctrl+F7')
    expect(press('x').defaultPrevented).toBe(true)
    press('ArrowRight')
    expect(hint()).toContain('group of E')
    press('Enter')
    expect(hint()).toContain('right of E')
    press('ArrowLeft')
    expect(hint()).toContain('left of E')
    press('Escape')
    press('Escape')
    engine.dispatch({ type: 'updatePanel', nodeId: 'a', patch: { movable: false } })
    engine.flush()
    tab('a').focus()
    press('Ctrl+F7')
    expect(preview()).toBeNull()
    press('Ctrl+Shift+F7')
    expect(engine.getState().floating).toHaveLength(1)
    expect(focused()).toBe('a')
  })

  it('only offers tabs on an edge area', () => {
    engine.dispatch({ type: 'moveToEdge', nodeId: 'e', edge: 'right' })
    engine.flush()
    const id = engine.getState().edges.right!.stack.id
    BOXES[id] = [1000, 0, 100, 600]
    draw(engine.getState())
    tab('d').focus()
    press('Ctrl+F7')
    press('ArrowRight')
    press('Enter')
    press('ArrowLeft')
    expect(hint()).toContain('as a tab next to E')
    press('Enter')
    expect(engine.getState().edges.right!.stack.children.map((c) => c.id)).toEqual(['e', 'd'])
  })
})
