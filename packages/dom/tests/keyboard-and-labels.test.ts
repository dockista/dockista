import { afterEach, describe, expect, it } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutNodeConfig } from '@dockista/core'
import { createDomRenderer } from '../src/renderer'
import type { DomRendererOptions } from '../src/renderer'
import { flushEngine } from './helpers'

const panel = (id: string, extra = {}) => ({ type: 'panel' as const, id, panelType: 'a', title: id, ...extra })
const stack = (id: string, ...children: ReturnType<typeof panel>[]) => ({ type: 'stack' as const, id, children })
const row = (...children: LayoutNodeConfig[]) => ({ type: 'row' as const, id: 'root', children })

const cleanups: (() => void)[] = []
afterEach(() => { while (cleanups.length > 0) cleanups.pop()!() })

function mount(root: LayoutNodeConfig, options?: DomRendererOptions) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const engine = createLayoutEngine({ root })
  const renderer = createDomRenderer(options)
  renderer.registerPanel('a', (el) => { el.append(document.createElement('input')) })
  renderer.mount(container, engine)
  cleanups.push(() => { renderer.unmount(); container.remove() })
  const tab = (id: string) => container.querySelector(`[data-tab-panel="${id}"]`) as HTMLElement
  const press = async (key: string, init = {}) => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }))
    await flushEngine()
  }
  const focusedTab = () => (document.activeElement as HTMLElement).dataset.tabPanel
  return { container, engine, tab, press, focusedTab }
}

describe('the keyboard focus stays in the layout', () => {
  it('follows a tab that moves to another stack', async () => {
    const { tab, press, focusedTab, engine } = mount(row(stack('s1', panel('p1'), panel('p2')), stack('s2', panel('p3')), stack('s3', panel('p4'))))
    tab('p1').focus()
    await press('ArrowRight', { ctrlKey: true })
    expect(focusedTab()).toBe('p1')
    await press('ArrowRight', { ctrlKey: true })
    expect(focusedTab()).toBe('p1')
    expect(engine.getParent('p1')!.id).toBe('s3')
  })

  it('goes to the stack that takes the place of the closed one', async () => {
    const { tab, press, focusedTab } = mount(row(stack('s1', panel('p1')), stack('s2', panel('p2')), stack('s3', panel('p3'), panel('p4'))))
    tab('p2').focus()
    await press('Delete')
    expect(focusedTab()).toBe('p3')
    await press('Delete')
    expect(focusedTab()).toBe('p4')
    await press('Delete')
    expect(focusedTab()).toBe('p1')
  })

  it('is not taken from anything else', async () => {
    const { container, engine } = mount(row(stack('s1', panel('p1')), stack('s2', panel('p2'))))
    const input = container.querySelector<HTMLElement>('[data-panel-id="p2"] input')!
    input.focus()
    engine.dispatch({ type: 'removeNode', nodeId: 'p1' })
    await flushEngine()
    expect(document.activeElement).toBe(input)
  })
})

it('the focused panel follows the keyboard focus, in content and on tabs', async () => {
  const { container, engine, tab, press } = mount(row(stack('s1', panel('p1'), panel('p2')), stack('s2', panel('p3'))))
  container.querySelector<HTMLElement>('[data-panel-id="p3"] input')!.focus()
  expect(engine.getState().focusedNodeId).toBe('p3')
  tab('p1').focus()
  expect(engine.getState().focusedNodeId).toBe('p1')
  await press('ArrowRight')
  expect(engine.getState().focusedNodeId).toBe('p2')
})

it('from right to left, the arrow keys follow what is seen', async () => {
  const { container, engine, tab, press, focusedTab } = mount(row(stack('s1', panel('p1'), panel('p2')), stack('s2', panel('p3'))))
  container.style.direction = 'rtl'
  for (const strip of container.querySelectorAll<HTMLElement>('.dk-tabs')) strip.style.direction = 'rtl'
  tab('p1').focus()
  await press('ArrowLeft')
  expect(focusedTab()).toBe('p2')
  await press('ArrowDown') // up and down are not mirrored
  expect(focusedTab()).toBe('p1')
  await press('ArrowLeft', { ctrlKey: true })
  expect(engine.getParent('p1')!.id).toBe('s2')
})

describe('names for screen readers', () => {
  it('a tab and its panel are called like the title, without the close button', async () => {
    const { container, engine, tab } = mount(stack('s1', panel('p1', { title: 'Chart' })))
    const content = container.querySelector('.dk-content')!
    const check = (title: string) => {
      expect(tab('p1').getAttribute('aria-label')).toBe(title)
      expect(tab('p1').title).toBe(title)
      expect(content.getAttribute('aria-labelledby')).toBe(tab('p1').id)
    }
    check('Chart')
    expect(container.querySelector('[role="tablist"]')!.getAttribute('aria-label')).toBe('Tabs')
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'p1', title: 'Rates' })
    await flushEngine()
    check('Rates')
  })

  it('every label can be translated', async () => {
    const { container, engine } = mount({
      type: 'column', children: [row(stack('s1', panel('p1', { title: '$& Chart' })), stack('s2', panel('p2'))), stack('s3', panel('p3'))],
    }, {
      strings: {
        tabs: 'Reiter', closeTab: '{title} schließen',
        resizeColumns: 'Spaltenbreite', resizeRows: 'Zeilenhöhe',
      },
    })
    const label = (selector: string) => container.querySelector(selector)!.getAttribute('aria-label')
    expect(label('.dk-tabs')).toBe('Reiter')
    expect(label('.dk-splitter--horizontal')).toBe('Spaltenbreite')
    expect(label('.dk-splitter--vertical')).toBe('Zeilenhöhe')
    expect(label('.dk-tab__close')).toBe('$& Chart schließen')
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'p1', title: 'Kurs' })
    await flushEngine()
    expect(label('.dk-tab__close')).toBe('Kurs schließen')
  })

  it('references stay inside their layout and survive spaces in an id', () => {
    const root = stack('s1', panel('my panel'))
    const layouts = [mount(root), mount(root)]
    for (const { container, tab } of layouts) {
      const content = container.querySelector('.dk-content')!
      expect(content.id).not.toMatch(/\s/)
      expect(document.querySelectorAll(`[id="${content.id}"]`)).toHaveLength(1)
      expect(tab('my panel').getAttribute('aria-controls')).toBe(content.id)
      expect(content.getAttribute('aria-labelledby')).toBe(tab('my panel').id)
    }
  })
})

describe('keys and clicks that repeat', () => {
  const key = (el: Element, init: KeyboardEventInit) =>
    el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))

  const threeStacks = row(stack('s1', panel('a'), panel('b')), stack('s2', panel('c')), stack('s3', panel('d')))

  it('a held Delete or Backspace closes one tab', () => {
    const { engine, tab } = mount(threeStacks)
    key(tab('a'), { key: 'Delete' })
    engine.flush()
    expect(key(tab('b'), { key: 'Delete', repeat: true })).toBe(false)
    expect(key(tab('b'), { key: 'Backspace', repeat: true })).toBe(false)
    expect(engine.findNode('a')).toBeUndefined()
    expect(engine.findNode('b')).toBeDefined()
  })

  it('a double click on the close button of a stack closes one stack', () => {
    const { container, engine } = mount(threeStacks)
    const click = (detail: number) => {
      container.querySelector('.dk-stack-close')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
      engine.flush()
    }
    click(1)
    click(2)
    expect(engine.findNode('s1')).toBeUndefined()
    expect(engine.findNode('s2')).toBeDefined()
    click(1)
    expect(engine.findNode('s2')).toBeUndefined()
  })

  it('Ctrl+Arrow does not move a tab behind the maximized stack', () => {
    const { engine, tab } = mount(threeStacks)
    engine.dispatch({ type: 'maximize', nodeId: 's1' })
    key(tab('a'), { key: 'ArrowRight', ctrlKey: true })
    expect(engine.getParent('a')!.id).toBe('s1')
    engine.dispatch({ type: 'restore' })
    key(tab('a'), { key: 'ArrowRight', ctrlKey: true })
    expect(engine.getParent('a')!.id).toBe('s2')
  })
})

it('keys with Alt or Meta are not for the tabs, but Ctrl and Shift work', () => {
  const { engine, tab } = mount(row(stack('s1', panel('a'), panel('b')), stack('s2', panel('c'))))
  const press = (id: string, init: KeyboardEventInit) =>
    tab(id).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
  const before = engine.getState().root
  for (const modifier of [{ altKey: true }, { metaKey: true }, { ctrlKey: true, altKey: true }, { ctrlKey: true, metaKey: true }]) {
    for (const key of ['ArrowRight', 'Delete', 'End']) expect(press('a', { key, ...modifier })).toBe(true)
  }
  expect(engine.getState().root).toBe(before)

  press('a', { key: 'ArrowRight', shiftKey: true })
  expect(engine.findNode('s1')).toMatchObject({ activeIndex: 1 })
  press('b', { key: 'ArrowLeft' })
  expect(engine.findNode('s1')).toMatchObject({ activeIndex: 0 })
  press('a', { key: 'ArrowRight', ctrlKey: true })
  expect(engine.getParent('a')!.id).toBe('s2')
})

it('putting the keyboard focus back does not override the panel the application has focused', () => {
  const { engine, tab } = mount(stack('s', panel('a'), panel('b')))
  tab('a').focus()
  engine.dispatch({ type: 'addPanel', targetId: 's', position: 'tab', panel: { id: 'n', panelType: 'a' } })
  engine.dispatch({ type: 'focusPanel', nodeId: 'n' })
  engine.flush()
  expect(engine.getState().focusedNodeId).toBe('n')

  // Without such a choice it still follows the keyboard focus.
  tab('n').focus()
  engine.dispatch({ type: 'removeNode', nodeId: 'n' })
  engine.flush()
  expect(engine.getState().focusedNodeId).toBe('b')
})
