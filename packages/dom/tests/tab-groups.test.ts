import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutCommand, LayoutConfig, LayoutEngine, StackNode, TabGroup } from '@dockista/core'
import { openMenu } from '../src/menu'
import { pinnedTabs } from '../src/pinned'
import { createDomRenderer } from '../src/renderer'
import type { DomRendererOptions } from '../src/renderer'
import { GROUP_COLORS, tabGroupItems, tabGroups } from '../src/tab-groups'
import type { TabGroupsOptions } from '../src/tab-groups'

const panel = (id: string, extra = {}) => ({ type: 'panel' as const, id, panelType: 'x', title: id.toUpperCase(), ...extra })
/** a and d stand alone, b and c are the group g. */
const grouped = (group: Partial<TabGroup> = {}, extra = {}) => ({
  type: 'stack' as const, id: 's', ...extra,
  children: [panel('a'), panel('b', { groupId: 'g' }), panel('c', { groupId: 'g', closable: false }), panel('d')],
  groups: [{ id: 'g', title: 'Rates', color: 'blue', ...group }],
})

let engine: LayoutEngine
let root: HTMLElement
let renderer: ReturnType<typeof createDomRenderer>
function mount(config: LayoutConfig['root'] = grouped(), options: TabGroupsOptions = {}, more: DomRendererOptions = {}, host?: HTMLElement): void {
  engine = createLayoutEngine({ root: config })
  renderer = createDomRenderer({ features: [tabGroups(options)], ...more })
  const container = document.createElement('div')
  if (host) host.attachShadow({ mode: 'open' }).append(container)
  document.body.append(host ?? container)
  renderer.mount(container, engine)
  root = renderer.getRootElement()!
}
function run(...commands: LayoutCommand[]): void {
  for (const command of commands) engine.dispatch(command)
  engine.flush()
}
const all = (selector: string) => [...root.querySelectorAll<HTMLElement>(selector)]
const chip = (id = 'g') => root.querySelector<HTMLElement>(`[data-tab-group="${id}"]`)!
const tab = (id: string) => root.querySelector<HTMLElement>(`[data-tab-panel="${id}"]`)!
const color = (el: HTMLElement) => el.style.getPropertyValue('--dk-tab-group-color')
const stack = (id = 's') => engine.findNode(id) as StackNode
const group = () => stack().groups?.[0]
/** The strip as it looks: chips by title, tabs by id, folded ones left out. */
const strip = () => all('.dk-tab, .dk-tab-group').filter((el) => !el.hidden).map((el) => el.dataset.tabPanel ?? el.textContent)
const key = (el: Element, name: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, composed: true }))
const item = (label: string) => all('[role^="menuitem"]').find((el) => (el.getAttribute('aria-label') ?? el.textContent) === label)!
const field = () => root.querySelector<HTMLInputElement>('.dk-group-title')!
function open(el = chip(), init: MouseEventInit = { button: 2, clientX: 5, clientY: 5 }): MouseEvent {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ...init })
  el.dispatchEvent(event)
  return event
}
function choose(label: string): void {
  open()
  item(label).click()
  engine.flush()
}

afterEach(() => {
  renderer.unmount()
  document.body.replaceChildren()
})

describe('the button of a group', () => {
  it('stands in front of the tabs of its group, which show its colour', () => {
    mount()
    expect(strip()).toEqual(['a', 'Rates', 'b', 'c', 'd'])
    expect(chip().tagName).toBe('BUTTON')
    expect(all('.dk-tab').map(color)).toEqual(['', 'var(--dk-group-blue)', 'var(--dk-group-blue)', ''])
    expect(all('.dk-tab--grouped').map((el) => el.dataset.tabPanel)).toEqual(['b', 'c'])
  })

  it('folds and unfolds the tabs and keeps the focus', () => {
    mount(grouped({}, { activeIndex: 1 }))
    chip().focus()
    chip().click()
    engine.flush()
    expect(strip()).toEqual(['a', 'Rates', 'd'])
    expect(chip().getAttribute('aria-expanded')).toBe('false')
    expect(stack().children[stack().activeIndex].groupId).toBeUndefined()
    expect(document.activeElement).toBe(chip())
    chip().click()
    engine.flush()
    expect(strip()).toEqual(['a', 'Rates', 'b', 'c', 'd'])
    expect(chip().getAttribute('aria-expanded')).toBe('true')
  })

  it('leaves the open tab in view if there is nothing else to show', () => {
    mount({ type: 'stack', id: 's', activeIndex: 1, children: [panel('b', { groupId: 'g' }), panel('c', { groupId: 'g' })], groups: [{ id: 'g', title: 'Rates' }] })
    chip().click()
    engine.flush()
    expect(strip()).toEqual(['Rates', 'c'])
  })

  it('does not fold at the end of a drag, but does so from the keyboard right after it', () => {
    mount()
    const at = (type: string, x: number) => new PointerEvent(type, { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: x })
    // Any drag will do, the button hears of all of them.
    tab('a').dispatchEvent(at('pointerdown', 0))
    document.dispatchEvent(at('pointermove', 50))
    document.dispatchEvent(at('pointerup', 50))
    chip().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(group()!.collapsed).toBeUndefined()
    chip().click()
    expect(group()!.collapsed).toBe(true)
  })

  it('arrow keys skip folded tabs', () => {
    mount(grouped({ collapsed: true }))
    tab('a').focus()
    key(tab('a'), 'ArrowRight')
    expect(document.activeElement).toBe(tab('d'))
    expect(group()!.collapsed).toBe(true)
  })

  it('is the same element after every change, also in another stack', () => {
    mount({ type: 'row', children: [grouped(), { type: 'stack', id: 't', children: [panel('x')] }] })
    const el = chip()
    run({ type: 'addPanel', targetId: 's', position: 'tab', panel: { id: 'n', panelType: 'x' } }, { type: 'updateStack', nodeId: 's', patch: { groups: [{ id: 'g', title: 'New' }] } })
    expect(chip()).toBe(el)
    expect(el.textContent).toBe('New')
    run({ type: 'moveNode', sourceId: 'g', targetId: 't', position: 'tab' })
    expect(chip()).toBe(el)
    expect(el.closest<HTMLElement>('.dk-stack')!.dataset.nodeId).toBe('t')
    expect(all('.dk-tab-group')).toHaveLength(1)
  })

  it('keeps the focus next to the row break of pinned tabs', () => {
    mount({ ...grouped(), children: [panel('p', { pinned: true }), panel('b', { groupId: 'g' }), panel('d')] }, {}, { features: [pinnedTabs({ row: true }), tabGroups()] })
    chip().focus()
    chip().click()
    engine.flush()
    expect(document.activeElement).toBe(chip())
    expect(chip().previousElementSibling!.className).toBe('dk-tabs__break')
  })

  it('has a name without a title, and an app can draw it', () => {
    const render = vi.fn((g: TabGroup, el: HTMLElement) => { el.textContent = `* ${(g.data as { n: number }).n}` })
    mount(grouped({ title: '', data: { n: 7 } }), { render })
    expect(chip().getAttribute('aria-label')).toBe('Tab group Blue')
    expect(chip().textContent).toBe('* 7')
    expect(render.mock.lastCall![0].id).toBe('g')
  })

  it('takes CSS colours and drops what is none', () => {
    vi.stubGlobal('CSS', { supports: (_property: string, value: string) => value === '#123456' })
    mount(grouped({ color: '#123456' }))
    expect(color(tab('b'))).toBe('#123456')
    run({ type: 'updateStack', nodeId: 's', patch: { groups: [{ id: 'g', title: 'x', color: 'url(//evil)' }] } })
    expect(color(tab('b'))).toBe('')
    expect(color(chip())).toBe('')
    vi.unstubAllGlobals()
  })
})

describe('structure for screen readers', () => {
  it('the tablist owns the tabs and no button, and the strip is one again without groups', () => {
    mount(grouped({}, { header: 'left' }))
    const lists = all('[role="tablist"]')
    expect(lists).toHaveLength(1)
    expect(lists[0].childElementCount).toBe(0)
    expect(lists[0].getAttribute('aria-owns')).toBe(all('.dk-tab').map((el) => el.id).join(' '))
    expect(lists[0].getAttribute('aria-label')).toBe('Tabs')
    expect(lists[0].getAttribute('aria-orientation')).toBe('vertical')
    expect(root.querySelector('.dk-tabs')!.getAttribute('role')).toBe('toolbar')
    run({ type: 'updateStack', nodeId: 's', patch: { groups: undefined } })
    expect(all('[role="tablist"]')).toEqual(all('.dk-tabs'))
    expect(all('.dk-tab-group, .dk-tab--grouped')).toEqual([])
    expect(color(tab('b'))).toBe('')
  })

  it('an accordion has no groups', () => {
    mount(grouped({ collapsed: true }, { mode: 'accordion' }))
    expect(strip()).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('the menu of a group', () => {
  it('renames with Enter or by closing it, but not with Escape, and gives the focus back', () => {
    mount()
    const type = (title: string) => { open(); field().focus(); field().value = title }
    chip().focus()
    type(' FX ')
    key(field(), 'Enter')
    engine.flush()
    expect(field()).toBeNull()
    expect(chip().textContent).toBe('FX')
    expect(document.activeElement).toBe(chip())
    type('Lost')
    key(field(), 'Escape')
    engine.flush()
    expect(field()).toBeNull()
    expect(chip().textContent).toBe('FX')
    type('Kept')
    item('Collapse').click()
    engine.flush()
    expect(group()).toMatchObject({ title: 'Kept', collapsed: true })
  })

  it('offers the colours as a row for the arrow keys', () => {
    mount(grouped({ color: 'red' }))
    open()
    const row = root.querySelector('[role="group"]')!
    expect([...row.children].map((el) => el.getAttribute('aria-checked') === 'true')).toEqual(GROUP_COLORS.map((c) => c === 'red'))
    item('Red').focus()
    key(item('Red'), 'ArrowRight')
    expect(document.activeElement).toBe(item('Orange'))
    root.dir = 'rtl'
    key(item('Orange'), 'ArrowRight')
    key(item('Red'), 'ArrowRight')
    key(item('Blue'), 'ArrowRight')
    expect(document.activeElement).toBe(item('Grey'))
    item('Grey').click()
    engine.flush()
    expect(group()!.color).toBe('grey')
    expect(color(chip())).toBe('var(--dk-group-grey)')
    expect(root.querySelector('.dk-menu')).toBeNull()
  })

  it('ungroups in one step, and the focus goes to a tab', () => {
    mount()
    chip().focus()
    choose('Ungroup')
    expect(strip()).toEqual(['a', 'b', 'c', 'd'])
    expect(stack().children.some((c) => c.groupId)).toBe(false)
    expect(document.activeElement).toBe(tab('a'))
  })

  it('closes the panels that can be closed, after asking', () => {
    const canClose = vi.fn(() => true)
    mount(grouped(), {}, { canClose })
    choose('Close group')
    expect(canClose).toHaveBeenCalledOnce()
    expect(strip()).toEqual(['a', 'Rates', 'c', 'd'])
    open()
    expect(item('Close group').getAttribute('aria-disabled')).toBe('true')
  })

  it('only folds in a locked layout', () => {
    mount()
    run({ type: 'setSettings', settings: { locked: true } })
    open()
    expect(field()).toBeNull()
    expect(all('[role^="menuitem"]').filter((el) => !el.hasAttribute('aria-disabled')).map((el) => el.textContent)).toEqual(['Collapse'])
  })

  it('an app can replace the entries, and can show none', () => {
    const own = vi.fn()
    const menu = vi.fn<NonNullable<TabGroupsOptions['menu']>>((g, s, entries) => (g.title ? [entries.at(-1)!, { label: `${g.id} in ${s.id}`, run: own }] : []))
    mount(grouped(), { menu })
    choose('g in s')
    expect(own).toHaveBeenCalledOnce()
    run({ type: 'updateStack', nodeId: 's', patch: { groups: [{ id: 'g', title: '' }] } })
    expect(open().defaultPrevented).toBe(true)
    expect(root.querySelector('.dk-menu')).toBeNull()
  })

  it('opens at the button from the keyboard, also in a shadow root', () => {
    mount(grouped(), {}, {}, document.createElement('div'))
    chip().getBoundingClientRect = () => new DOMRect(40, 10, 60, 24)
    const width = vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(800)
    const height = vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(600)
    chip().focus()
    open(chip(), {})
    const el = root.querySelector<HTMLElement>('.dk-menu')!
    expect([el.style.left, el.style.top]).toEqual(['40px', '34px'])
    width.mockRestore()
    height.mockRestore()
    field().value = 'Lost'
    key(field(), 'Escape')
    expect(group()!.title).toBe('Rates')
  })
})

describe('tabGroupItems', () => {
  const show = (id: string) => {
    const s = stack()
    const context = { engine, text: (_key: string, fallback: string) => fallback }
    openMenu(tabGroupItems(s.children.find((c) => c.id === id)!, s, context), { label: 'x', at: { x: 0, y: 0 }, container: root })
    return all('[role^="menuitem"]').map((el) => el.textContent)
  }
  const pick = (id: string, label: string) => { show(id); item(label).click(); engine.flush() }

  it('makes groups with a colour of their own, and moves tabs in and out', () => {
    mount(grouped({ title: '$& 1' }))
    expect(show('a')).toEqual(['Add to new group', 'Add to $& 1'])
    expect(show('b')).toEqual(['Add to new group', 'Remove from group'])
    pick('d', 'Add to new group')
    expect(stack().groups!.map((g) => g.color)).toEqual(['blue', 'red'])
    expect(strip()).toEqual(['a', '$& 1', 'b', 'c', '', 'd'])
    pick('a', 'Add to $& 1')
    expect(strip()).toEqual(['$& 1', 'a', 'b', 'c', '', 'd'])
    pick('d', 'Remove from group')
    expect(strip()).toEqual(['$& 1', 'a', 'b', 'c', 'd'])
  })

  it('can do nothing in a locked layout', () => {
    mount()
    run({ type: 'setSettings', settings: { locked: true } })
    show('b')
    expect(all('[role="menuitem"]:not([aria-disabled])')).toEqual([])
  })
})

it('destroy leaves nothing behind', () => {
  const features: ReturnType<ReturnType<typeof tabGroups>>[] = []
  mount(grouped({ collapsed: true }), {}, { features: [(context) => (features[0] = tabGroups()(context))] })
  features[0].destroy()
  expect(all('.dk-tab-group, .dk-tab--grouped, .dk-tab[hidden], .dk-tablist')).toEqual([])
  expect(all('.dk-tab').map(color).join('')).toBe('')
  expect(root.querySelector('.dk-tabs')!.getAttribute('role')).toBe('tablist')
})
