import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { EdgeAreaConfig, LayoutEngine, PanelNodeConfig, StackNode, StackNodeConfig } from '@dockista/core'
import { edges } from '../src/edges'
import { createDomRenderer } from '../src/renderer'
import type { DomRenderer } from '../src/renderer'
import { tabList } from '../src/tab-list'
import type { TabListOptions } from '../src/tab-list'

// The built core these tests run against may be older than its source.
vi.mock('@dockista/core', async (original) => ({
  ...(await original<object>()),
  createRecency: (await import('../../core/src/recent')).createRecency,
}))

let measureAll: () => void
let observed: Set<Element>
class FakeObserver {
  own = new Set<Element>()
  constructor(callback: (entries: { target: Element }[]) => void) {
    const before = measureAll
    measureAll = () => { before(); if (this.own.size) callback([...this.own].map((target) => ({ target }))) }
  }
  observe(el: Element) { this.own.add(el); observed.add(el) }
  unobserve(el: Element) { this.own.delete(el); observed.delete(el) }
  disconnect() { this.own.forEach((el) => this.unobserve(el)) }
}

let host: HTMLElement
let engine: LayoutEngine
let renderer: DomRenderer

const panel = (id: string, more: Partial<PanelNodeConfig> = {}): PanelNodeConfig => ({ type: 'panel', id, panelType: 'x', title: id, ...more })
const many = (n: number) => Array.from({ length: n }, (_, i) => panel(`p${i}`))

function start(children: PanelNodeConfig[], options?: TabListOptions, more: Partial<StackNodeConfig> = {}, left?: EdgeAreaConfig): void {
  engine = createLayoutEngine({
    root: { type: 'row', children: [{ type: 'stack', id: 's', children, ...more }, { type: 'stack', id: 't', children: [panel('Orders'), panel('Trades')] }] },
    edges: left && { left },
  })
  renderer = createDomRenderer({ features: [edges(), tabList(options)] })
  renderer.mount(host, engine)
}
const $ = (selector: string) => host.querySelector<HTMLElement>(selector)!
const button = () => $('[data-node-id="s"] .dk-control--tabs')
const options = () => [...host.querySelectorAll<HTMLElement>('[role="option"]')]
const labels = () => options().map((el) => el.querySelector('.dk-list__label')!.textContent)
const chosen = () => options().filter((el) => el.getAttribute('aria-selected') === 'true').map((el) => el.querySelector('.dk-list__label')!.textContent)
const field = () => host.querySelector<HTMLInputElement>('input[role="combobox"]')!
const press = (key: string, more: KeyboardEventInit = {}) =>
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true, ...more }))
const type = (text: string) => {
  field().value = text
  field().dispatchEvent(new Event('input', { bubbles: true }))
}
const size = (el: Element, values: Record<string, number>) => {
  for (const [name, value] of Object.entries(values)) Object.defineProperty(el, name, { value, configurable: true, writable: true })
}
const active = (id: string) => {
  const stack = engine.findNode(id) as StackNode
  return stack.children[stack.activeIndex].id
}

beforeEach(() => {
  measureAll = () => {}
  observed = new Set()
  vi.stubGlobal('ResizeObserver', FakeObserver)
  host = document.createElement('div')
  document.body.append(host)
})
afterEach(() => {
  renderer.unmount()
  host.remove()
  vi.unstubAllGlobals()
})

describe('the button', () => {
  it('can only be seen while tabs do not fit', () => {
    start(many(3))
    const strip = $('[data-node-id="s"] .dk-tabs')
    expect(button().style.visibility).toBe('hidden')
    size(strip, { clientWidth: 100, scrollWidth: 300 })
    measureAll()
    expect(button().style.visibility).toBe('')
    size(strip, { clientWidth: 300 })
    measureAll()
    expect(button().style.visibility).toBe('hidden')
  })

  it('goes by the height when tabs have several rows, and shows the row of the open tab', () => {
    start(many(6), { rows: 2 }, { activeIndex: 5 })
    const strip = $('[data-node-id="s"] .dk-tabs')
    expect(strip.classList.contains('dk-tabs--rows')).toBe(true)
    expect(strip.style.getPropertyValue('--dk-tab-rows')).toBe('2')
    size(strip, { clientWidth: 100, scrollWidth: 100, clientHeight: 64, scrollHeight: 96 })
    size($('[data-tab-panel="p5"]'), { offsetTop: 64, offsetHeight: 32 })
    measureAll()
    expect(button().style.visibility).toBe('')
    expect(strip.scrollTop).toBe(32)
  })

  it('is always there with `all`, and lets go of headers that are gone', () => {
    start(many(2), { all: true })
    measureAll()
    expect(button().style.visibility).toBe('')
    engine.dispatch({ type: 'removeNode', nodeId: 's' })
    engine.flush()
    // The next change after the header has gone.
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'Orders', title: 'x' })
    engine.flush()
    expect([...observed].filter((el) => !el.isConnected)).toEqual([])
  })

  it('opens the list and closes it again', () => {
    start(many(2), { all: true })
    button().click()
    expect(button().getAttribute('aria-expanded')).toBe('true')
    expect($('[role="dialog"]').getAttribute('aria-label')).toBe('Tabs')
    button().click()
    expect($('[role="dialog"]')).toBeNull()
    expect(button().getAttribute('aria-expanded')).toBe('false')
  })
})

describe('the list of a stack', () => {
  it('has sections, marks the open tab and starts there', () => {
    start([panel('a', { pinned: true }), panel('b', { groupId: 'g' }), panel('c')], { all: true }, {
      activeIndex: 2, groups: [{ id: 'g', title: 'Risk', collapsed: true }],
    })
    button().focus()
    button().click()
    const groups = [...host.querySelectorAll('[role="listbox"] > [role="group"]')]
    expect(groups.map((el) => [el.getAttribute('aria-label'), el.querySelectorAll('[role="option"]').length]))
      .toEqual([['Pinned', 1], ['Risk', 1], ['Other tabs', 1]])
    expect(options().map((el) => el.getAttribute('aria-current'))).toEqual([null, null, 'true'])
    expect(chosen()).toEqual(['c'])
    // Few entries need no search. The list itself has the focus and says which one is chosen.
    expect(field()).toBeNull()
    expect(document.activeElement).toBe($('[role="listbox"]'))
    press('ArrowUp')
    expect(document.activeElement!.getAttribute('aria-activedescendant')).toBe(options()[1].id)
    press('Enter')
    expect($('[role="dialog"]')).toBeNull()
    expect(active('s')).toBe('b')
    // The tab of a collapsed group opens the group.
    expect((engine.findNode('s') as StackNode).groups![0].collapsed).toBeFalsy()
    expect(engine.getState().focusedNodeId).toBe('b')
    expect((document.activeElement as HTMLElement).dataset.tabPanel).toBe('b')
  })

  it('finds every word, whatever the case and the accents, and says how many there are', () => {
    start([...many(8), panel('Crédit Agricole'), panel('credit note')], { all: true })
    button().focus()
    button().click()
    expect(document.activeElement).toBe(field())
    expect(field().getAttribute('aria-controls')).toBe($('[role="listbox"]').id)
    type('agri CREDIT')
    expect(labels()).toEqual(['Crédit Agricole'])
    expect($('[role="status"].dk-list__status').textContent).toBe('Results: 1')
    type('nothing')
    expect(field().hasAttribute('aria-activedescendant')).toBe(false)
    press('Enter')
    expect($('[role="dialog"]')).not.toBeNull()
    type('credit')
    press('ArrowDown')
    expect(chosen()).toEqual(['credit note'])
    press('ArrowDown')
    expect(chosen()).toEqual(['Crédit Agricole'])
    press('Escape')
    expect($('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(button())
    expect(active('s')).toBe('p0')
  })

  it('does not take the Enter that opened it or ends the input of an input method', () => {
    start(many(8), { all: true })
    button().click()
    press('Enter', { repeat: true })
    press('Enter', { isComposing: true })
    press('Enter', { keyCode: 229 })
    expect($('[role="dialog"]')).not.toBeNull()
  })
})

describe('the list of all panels', () => {
  const F9 = { shortcut: 'F9' }
  const focusTab = (id: string) => {
    $(`[data-tab-panel="${id}"]`).click()
    engine.flush()
    $(`[data-tab-panel="${id}"]`).focus()
  }

  it('starts at the panel used before, and names the tabs around it', () => {
    start([panel('a'), panel('b'), panel('c', { closable: false })], F9)
    focusTab('b')
    focusTab('Trades')
    press('F9')
    expect(labels()).toEqual(['Trades', 'b', 'a', 'Orders', 'c'])
    expect(chosen()).toEqual(['b'])
    expect(options()[1].querySelector('.dk-list__hint')!.textContent).toBe('with a, c')
    press('Enter')
    expect((document.activeElement as HTMLElement).dataset.tabPanel).toBe('b')
  })

  it('leaves out what the app hides, and shows what a maximized stack covers', () => {
    start(many(2), F9)
    engine.dispatch({ type: 'maximize', nodeId: 't' })
    engine.flush()
    focusTab('Orders')
    press('F9')
    const row = options().find((el) => el.textContent!.startsWith('p1'))!
    row.click()
    expect(engine.getState().maximizedNodeId).toBeNull()
    expect(active('s')).toBe('p1')
    engine.dispatch({ type: 'updateStack', nodeId: 's', patch: { hidden: true } })
    engine.flush()
    focusTab('Orders')
    press('F9')
    expect(labels()).toEqual(['Orders', 'Trades'])
  })

  it('opens a collapsed area, and only shows the panel if the area hides again', () => {
    const area = (autoHide: boolean): EdgeAreaConfig => ({ collapsed: true, autoHide, stack: { type: 'stack', id: 'e', children: [panel('x1'), panel('x2')] } })
    const jump = (): void => {
      focusTab('Orders')
      // The maximized stack covers the areas as well.
      engine.dispatch({ type: 'maximize', nodeId: 't' })
      engine.flush()
      press('F9')
      options().find((el) => el.textContent!.startsWith('x2'))!.click()
      engine.flush()
      expect(engine.getState().maximizedNodeId).toBeNull()
    }
    start(many(1), F9, {}, area(false))
    jump()
    expect(active('e')).toBe('x2')
    expect(engine.getState().edges.left!.collapsed).toBe(false)
    renderer.unmount()

    start(many(1), F9, {}, area(true))
    jump()
    expect(engine.getState().edges.left!.collapsed).toBe(true)
    expect($('.dk-edge').classList.contains('dk-edge--peek')).toBe(true)
    expect((document.activeElement as HTMLElement).dataset.tabPanel).toBe('x2')
  })

  it('opens from the rest of the page, but not out of a text field there or after unmounting', () => {
    start(many(1), { shortcut: 'Ctrl+P' })
    const [button, input] = ['button', 'input'].map((name) => document.body.appendChild(document.createElement(name)))
    const pressOn = (el: HTMLElement) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true, composed: true }))
    pressOn(input)
    expect($('[role="dialog"]')).toBeNull()
    pressOn(button)
    expect($('[role="dialog"]')).not.toBeNull()
    renderer.unmount()
    expect(pressOn(button)).toBe(true)
    button.remove()
    input.remove()
  })

  it('leaves letters to a text field, but not a shortcut with Ctrl', () => {
    start(many(1), { shortcut: 'Shift+P' })
    const input = document.createElement('input')
    $('.dk-content').append(input)
    input.focus()
    press('P', { shiftKey: true })
    expect($('[role="dialog"]')).toBeNull()
    renderer.unmount()
    start(many(1), { shortcut: 'Ctrl+P' })
    $('.dk-content').append(input)
    input.focus()
    press('p', { ctrlKey: true })
    expect($('[role="dialog"]')).not.toBeNull()
  })
})
