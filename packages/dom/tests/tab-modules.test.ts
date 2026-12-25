import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutCommand, LayoutConfig, LayoutEngine, PanelNode, StackNode } from '@dockista/core'
import { accordion, addButton, createDomRenderer, crossSplitters, customTabs, emptyState, headerSlots, pinnedTabs, renameTabs, tabGroups, tabIcons } from '../src'
import type { DomRendererOptions, PanelApi } from '../src'

const panel = (id: string, extra = {}) => ({ type: 'panel' as const, id, panelType: 'x', title: id.toUpperCase(), ...extra })
const stack = (id: string, children: ReturnType<typeof panel>[], extra = {}) => ({ type: 'stack' as const, id, children, ...extra })

let engine: LayoutEngine
let root: HTMLElement
let renderer: ReturnType<typeof createDomRenderer>
function mount(config: LayoutConfig['root'], options: DomRendererOptions): void {
  engine = createLayoutEngine({ root: config })
  renderer = createDomRenderer(options)
  const container = document.createElement('div')
  document.body.append(container)
  renderer.mount(container, engine)
  root = renderer.getRootElement()!
}
function run(...commands: LayoutCommand[]): void {
  for (const command of commands) engine.dispatch(command)
  engine.flush()
}
const tab = (id: string) => root.querySelector<HTMLElement>(`[data-tab-panel="${id}"]`)!
const texts = (selector: string) => [...root.querySelectorAll(selector)].map((el) => el.textContent)
const key = (el: Element, name: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
const double = (el: Element) => el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
const contentOf = (id: string) => root.querySelector<HTMLElement>(`[data-panel-id="${id}"]`)!

afterEach(() => {
  renderer.unmount()
  document.body.replaceChildren()
})

describe('customTabs', () => {
  it('calls a factory once per panel, and its element moves along with everything in it', () => {
    const calls: string[] = []
    const factory = vi.fn((el: HTMLElement, p: PanelNode) => {
      el.append(document.createElement('i'))
      return { update: (n: PanelNode) => { calls.push(`update ${n.title}`) }, dispose: () => { calls.push(`dispose ${p.id}`) } }
    })
    mount({ type: 'row', children: [stack('s', [panel('a', { tabType: 'mine' }), panel('b')]), stack('t', [panel('c')])] }, { features: [customTabs({ mine: factory })] })
    const el = tab('a').querySelector('.dk-tab__custom')!
    expect(tab('b').querySelector('.dk-tab__custom')).toBeNull()

    run({ type: 'moveNode', sourceId: 'a', targetId: 't', position: 'tab' })
    expect(tab('a').querySelector('.dk-tab__custom')).toBe(el)
    run({ type: 'setPanelTitle', nodeId: 'a', title: 'New' })
    run({ type: 'removeNode', nodeId: 'a' })
    expect(factory).toHaveBeenCalledOnce()
    expect(calls.slice(-2)).toEqual(['update New', 'dispose a'])
  })

  it('gives the tab a panel object that changes and closes the panel', async () => {
    let api!: PanelApi
    const canClose = vi.fn(() => true)
    mount(stack('s', [panel('a'), panel('b')]), { canClose, features: [customTabs({}, (_el, p, a) => { if (p.id === 'b') api = a })] })
    api.setTitle('Named')
    api.activate()
    expect(api.node!.title).toBe('Named')
    expect((engine.findNode('s') as StackNode).activeIndex).toBe(1)
    api.close()
    expect(canClose).toHaveBeenCalledOnce()
    expect(api.node).toBeUndefined()
  })

  it('a factory that throws is reported once and leaves the other tabs alone', () => {
    const onError = vi.fn()
    mount(stack('s', [panel('a', { tabType: 'bad' }), panel('b', { tabType: 'good' })]), {
      onError,
      features: [customTabs({ bad: () => { throw new Error('no') }, good: (el) => { el.textContent = 'ok' } })],
    })
    run({ type: 'setPanelTitle', nodeId: 'b', title: 'Again' })
    expect(tab('b').querySelector('.dk-tab__custom')!.textContent).toBe('ok')
    expect(onError).toHaveBeenCalledOnce()
  })
})

it('tabIcons shows icon and badge and follows their changes', () => {
  mount(stack('s', [panel('a', { icon: 'chart', badge: '3' }), panel('b')]), {
    features: [tabIcons((name) => Object.assign(document.createElement('b'), { textContent: name }))],
  })
  expect([texts('.dk-tab__icon'), texts('.dk-tab__badge')]).toEqual([['chart'], ['3']])
  expect(tab('a').getAttribute('aria-label')).toBe('A')
  run({ type: 'updatePanel', nodeId: 'a', patch: { icon: undefined, badge: '4' } })
  expect([texts('.dk-tab__icon'), texts('.dk-tab__badge')]).toEqual([[], ['4']])
})

it('headerSlots keeps its elements when the tabs change and disposes them with the stack', () => {
  const dispose = vi.fn()
  const update = vi.fn()
  mount({ type: 'row', children: [stack('s', [panel('a'), panel('b')]), stack('t', [panel('c')])] }, {
    features: [headerSlots({ left: (el, s) => { el.textContent = s.id; return { update, dispose } }, right: () => {} })],
  })
  const el = root.querySelector('.dk-slot--left')!
  run({ type: 'moveNode', sourceId: 'c', targetId: 's', position: 'tab' })
  expect(root.querySelectorAll('.dk-slot--left')).toHaveLength(1)
  expect(root.querySelector('[data-node-id="s"] > .dk-header')!.firstElementChild).toBe(el)
  expect(update.mock.lastCall![0].children).toHaveLength(3)
  expect(dispose).toHaveBeenCalledOnce()
})

it('addButton hands over the stack as it is now', () => {
  const onAdd = vi.fn()
  mount(stack('s', [panel('a')]), { features: [addButton(onAdd)] })
  run({ type: 'addPanel', targetId: 's', position: 'tab', panel: { id: 'b', panelType: 'x' } })
  root.querySelector<HTMLElement>('.dk-add')!.click()
  expect(onAdd.mock.calls[0][0].children).toHaveLength(2)
})

describe('renameTabs', () => {
  const input = () => root.querySelector<HTMLInputElement>('.dk-tab__input')
  it('saves with Enter, drops the text with Escape, and gives the focus back to the tab', () => {
    mount(stack('s', [panel('a')]), { features: [renameTabs()] })
    key(tab('a'), 'F2')
    expect(document.activeElement).toBe(input())
    input()!.value = ' Report '
    key(input()!, 'Enter')
    engine.flush()
    expect(tab('a').querySelector('.dk-tab__title')!.textContent).toBe('Report')
    expect(document.activeElement).toBe(tab('a'))

    double(tab('a').querySelector('.dk-tab__title')!)
    input()!.value = 'x'
    key(input()!, 'Escape')
    engine.flush()
    expect(tab('a').title).toBe('Report')
    expect(input()).toBeNull()
  })

  it('keys in the field do not reach the tab, and an empty title is not saved', () => {
    mount(stack('s', [panel('a')]), { features: [renameTabs()] })
    double(tab('a'))
    input()!.value = ''
    key(input()!, 'Delete')
    input()!.blur()
    engine.flush()
    expect(tab('a').title).toBe('A')
  })

  it('does nothing in a locked layout', () => {
    mount(stack('s', [panel('a')]), { features: [renameTabs()] })
    run({ type: 'setSettings', settings: { locked: true } })
    key(tab('a'), 'F2')
    expect(input()).toBeNull()
  })
})

it('pinnedTabs marks pinned tabs, its button unpins, and a second row starts behind them', () => {
  mount(stack('s', [panel('a', { pinned: true }), panel('b')]), { features: [pinnedTabs({ row: true })] })
  expect(tab('a').classList.contains('dk-tab--pinned')).toBe(true)
  expect(tab('b').previousElementSibling!.className).toBe('dk-tabs__break')
  tab('a').querySelector<HTMLElement>('.dk-tab__pin')!.click()
  engine.flush()
  expect((engine.findNode('a') as PanelNode).pinned).toBeUndefined()
  expect(root.querySelector('.dk-tab--pinned, .dk-tab__pin, .dk-tabs__break, .dk-header--pinned-row')).toBeNull()
})

it('emptyState shows and hides for an empty layout and for empty stacks', () => {
  const dispose = vi.fn()
  mount(stack('s', [panel('a')], { keepEmpty: true }), { features: [emptyState((el, s) => { el.textContent = s?.id ?? 'nothing'; return dispose })] })
  expect(texts('.dk-empty')).toEqual([])
  run({ type: 'removeNode', nodeId: 'a' })
  expect(texts('.dk-stack > .dk-empty')).toEqual(['s'])
  run({ type: 'addPanel', targetId: 's', position: 'tab', panel: { panelType: 'x' } })
  expect(dispose).toHaveBeenCalledOnce()
  run({ type: 'loadLayout', config: {} })
  expect(texts('.dk-empty')).toEqual(['nothing'])
})

describe('accordion', () => {
  const open = () => ['a', 'b', 'c'].filter((id) => !contentOf(id).hidden)
  it('shows the open sections, each right behind its tab, and closes one with a second click', () => {
    mount(stack('s', [panel('a'), panel('b'), panel('c')], { mode: 'accordion', open: ['a', 'c'] }), { features: [accordion()] })
    expect(open()).toEqual(['a', 'c'])
    expect([tab('b').style.order, contentOf('b').style.order, tab('c').style.order]).toEqual(['3', '4', '5'])
    expect(tab('b').getAttribute('aria-expanded')).toBe('false')
    tab('b').click()
    engine.flush()
    expect(open()).toEqual(['a', 'b', 'c'])
    tab('a').click()
    key(tab('c'), 'Enter')
    engine.flush()
    expect(open()).toEqual(['b'])
  })

  it('without a list only the active one is open, and back in tabs mode nothing is left', () => {
    mount(stack('s', [panel('a'), panel('b'), panel('c')], { mode: 'accordion' }), { features: [accordion()] })
    tab('b').click()
    engine.flush()
    expect(open()).toEqual(['b'])
    run({ type: 'updateStack', nodeId: 's', patch: { mode: undefined } })
    expect(open()).toEqual(['b'])
    expect(root.querySelector('.dk-stack--accordion, [aria-expanded]')).toBeNull()
    expect(tab('a').style.order).toBe('')
  })
})

it('crossSplitters drags both splitters where they meet, and only there', () => {
  mount({
    type: 'column', id: 'col', children: [
      { type: 'row', id: 'top', children: [stack('a', [panel('a1')]), stack('b', [panel('b1')])] },
      stack('c', [panel('c1')]),
    ],
  }, { features: [crossSplitters()] })
  const [vertical, horizontal] = [root.querySelector<HTMLElement>('.dk-splitter--vertical')!, root.querySelector<HTMLElement>('.dk-splitter--horizontal')!]
  vertical.getBoundingClientRect = () => new DOMRect(0, 100, 400, 4)
  horizontal.getBoundingClientRect = () => new DOMRect(200, 0, 4, 100)
  const press = (x: number, y: number) => {
    vertical.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y }))
    const dragging = root.querySelectorAll('.dk-splitter--dragging').length
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }))
    return dragging
  }
  expect(press(201, 101)).toBe(2)
  expect(press(300, 101)).toBe(1)
  expect(root.querySelectorAll('.dk-splitter--dragging')).toHaveLength(0)
})

it('the middle button closes a tab, but not one that cannot be closed', () => {
  mount(stack('s', [panel('a'), panel('b', { closable: false })]), {})
  for (const id of ['a', 'b']) tab(id).dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }))
  engine.flush()
  expect((engine.findNode('s') as StackNode).children.map((c) => c.id)).toEqual(['b'])
})

it('a hidden panel keeps its tab hidden, also with tab groups', () => {
  mount(stack('s', [panel('a'), panel('b', { hidden: true })]), { features: [tabGroups()] })
  expect(tab('b').hidden).toBe(true)
  run({ type: 'groupPanels', panelIds: ['b'], group: { id: 'g', title: 'G' } })
  expect(tab('b').hidden).toBe(true)
})

it('two layouts with the same dragGroup exchange panels', () => {
  mount(stack('s', [panel('a'), panel('b', { panelState: { n: 1 } })]), { dragGroup: 'desk' })
  const other = createLayoutEngine({ root: stack('t', [panel('z')]) })
  const second = createDomRenderer({ dragGroup: 'desk' })
  const container = document.createElement('div')
  document.body.append(container)
  second.mount(container, other)
  const place = (el: Element, x: number) => { el.getBoundingClientRect = () => new DOMRect(x, 0, 400, 300) }
  for (const el of [root, root.querySelector('.dk-stack')!]) place(el, 0)
  for (const el of [second.getRootElement()!, container.querySelector('.dk-stack')!]) place(el, 500)
  tab('b').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: 5, clientY: 5 }))
  document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 700, clientY: 150 }))
  document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 700, clientY: 150 }))
  expect(engine.findNode('b')).toBeUndefined()
  expect((other.findNode('b') as PanelNode).panelState).toEqual({ n: 1 })
  second.unmount()
})
