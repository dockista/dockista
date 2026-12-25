import { afterEach, describe, expect, it } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig, LayoutNodeConfig, LayoutSettings, PanelNode } from '@dockista/core'
import { createDomRenderer } from '../src/renderer'
import type { DomRendererOptions } from '../src/renderer'
import { flushEngine } from './helpers'

const panel = (id: string, extra = {}) => ({ type: 'panel' as const, id, panelType: 'a', title: id, ...extra })
const stack = (id: string, ...children: ReturnType<typeof panel>[]) => ({ type: 'stack' as const, id, children })
const row = (...children: LayoutNodeConfig[]) => ({ type: 'row' as const, id: 'root', children })

let container: HTMLElement
let renderer: ReturnType<typeof createDomRenderer>
afterEach(() => {
  renderer.unmount()
  container.remove()
})

function mount(config: LayoutConfig, options?: DomRendererOptions) {
  container = document.createElement('div')
  document.body.appendChild(container)
  const engine = createLayoutEngine(config)
  renderer = createDomRenderer(options)
  const log: string[] = []
  for (const type of ['a', 'b']) {
    renderer.registerPanel(type, (el, node) => {
      el.textContent = `${type}:${node.id}`
      log.push(`mount ${type}:${node.id}`)
      return {
        update: (next: PanelNode) => log.push(`update ${type}:${next.id}`),
        dispose: () => log.push(`dispose ${type}:${node.id}`),
      }
    })
  }
  renderer.mount(container, engine)
  log.length = 0
  return { engine, log }
}
const find = (selector: string) => container.querySelector(selector) as HTMLElement
const tabs = () => Array.from(container.querySelectorAll<HTMLElement>('.dk-tab')).map((t) => t.dataset.tabPanel)
const shown = () => Array.from(container.querySelectorAll<HTMLElement>('.dk-content'))
  .filter((el) => !el.hidden).map((el) => el.textContent)

/** The elements that a change touches. */
async function touched(change: () => void): Promise<Set<Element | null>> {
  const records: MutationRecord[] = []
  const observer = new MutationObserver((batch) => { records.push(...batch) })
  observer.observe(container, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true })
  change()
  await flushEngine()
  records.push(...observer.takeRecords())
  // Unlike a browser, happy-dom also records a classList.toggle() that changes nothing.
  const targets = records
    .filter((r) => r.type !== 'attributes' || r.oldValue !== (r.target as Element).getAttribute(r.attributeName!))
    .map(({ target }) => (target instanceof Element ? target : target.parentElement))
  observer.disconnect()
  return new Set(targets.map((el) => el!.closest('[data-tab-panel], [data-node-id], .dk-content')))
}

describe('a change touches only what it changes', () => {
  const four = { root: row(stack('s1', panel('p1'), panel('p2')), stack('s2', panel('p3')), stack('s3', panel('p4')), stack('s4', panel('p5'))) }

  it('a title, a state, the focus and a size', async () => {
    const { engine } = mount(four)
    expect(await touched(() => engine.dispatch({ type: 'setPanelTitle', nodeId: 'p1', title: 'new' })))
      .toEqual(new Set([find('[data-tab-panel="p1"]')]))
    expect(await touched(() => engine.dispatch({ type: 'setPanelState', nodeId: 'p1', state: 1 }))).toEqual(new Set())
    engine.dispatch({ type: 'focusPanel', nodeId: 'p1' })
    await flushEngine()
    expect(await touched(() => engine.dispatch({ type: 'focusPanel', nodeId: 'p3' }))).toEqual(new Set([
      find('[data-tab-panel="p1"]'), find('[data-node-id="s1"]'), find('[data-tab-panel="p3"]'), find('[data-node-id="s2"]'),
    ]))
    expect(await touched(() => engine.dispatch({ type: 'resizeNode', nodeId: 'root', sizes: [2, 1, 1, 1] })))
      .toEqual(new Set([find('[data-node-id="root"]')]))
  })

  it('the icon of the maximize button stays until its meaning changes', async () => {
    const { engine } = mount(four)
    const icon = find('.dk-controls svg')
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'p1', title: 'new' })
    engine.dispatch({ type: 'focusPanel', nodeId: 'p2' })
    await flushEngine()
    expect(find('.dk-controls svg')).toBe(icon)
    engine.dispatch({ type: 'maximize', nodeId: 's1' })
    await flushEngine()
    expect(find('.dk-controls svg')).not.toBe(icon)
  })

  it('inserting a finished node does not update the panels around it', async () => {
    const { engine, log } = mount(four)
    engine.dispatch({ type: 'insertNode', node: panel('new'), targetId: 's1', position: 'left' })
    await flushEngine()
    expect(log).toEqual(['mount a:new'])
  })
})

describe('elements that stay are not moved', () => {
  it('when a neighbour goes, comes, or a tab closes', async () => {
    const { engine } = mount({ root: row(stack('s1', panel('p1')), stack('s2', panel('p2'), panel('p3')), stack('s3', panel('p4'))) })
    const moved: string[] = []
    const proto = Node.prototype
    const { insertBefore, removeChild } = proto
    const note = (node: Node) => { if (node instanceof HTMLElement) moved.push(node.dataset.nodeId ?? node.dataset.panelId ?? '') }
    proto.insertBefore = function <T extends Node>(node: T, before: Node | null) { note(node); return insertBefore.call(this, node, before) as T }
    proto.removeChild = function <T extends Node>(node: T) { note(node); return removeChild.call(this, node) as T }
    try {
      engine.dispatch({ type: 'removeNode', nodeId: 's1' })
      await flushEngine()
      engine.dispatch({ type: 'addPanel', panel: panel('new'), targetId: 's2', position: 'left' })
      await flushEngine()
      engine.dispatch({ type: 'removeNode', nodeId: 'p2' })
      await flushEngine()
    } finally {
      Object.assign(proto, { insertBefore, removeChild })
    }
    for (const id of ['s2', 's3', 'p3', 'p4']) expect(moved).not.toContain(id)
    expect(moved).toContain('new')
  })
})

describe('loadLayout with ids that are on the page already', () => {
  const load = async (engine: ReturnType<typeof createLayoutEngine>, config: LayoutConfig) => {
    engine.dispatch({ type: 'loadLayout', config })
    await flushEngine()
  }

  it('turns a row into a column', async () => {
    const children = [stack('s1', panel('p1')), stack('s2', panel('p2'))]
    const { engine, log } = mount({ root: { type: 'row', id: 'root', children } })
    const content = find('[data-panel-id="p1"]')
    await load(engine, { root: { type: 'column', id: 'root', children } })
    expect(container.querySelector('.dk-row')).toBeNull()
    const column = find('.dk-column')
    expect(column.style.gridTemplateRows).toBe('1fr 4px 1fr')
    expect(column.style.gridTemplateColumns).toBe('')
    expect(column.querySelectorAll('.dk-splitter--vertical')).toHaveLength(1)
    expect(column.querySelectorAll('.dk-splitter--horizontal')).toHaveLength(0)
    expect(find('[data-panel-id="p1"]')).toBe(content)
    expect(log.filter((l) => !l.startsWith('update'))).toEqual([])
  })

  it('mounts a panel again when its type changed', async () => {
    const { engine, log } = mount({ root: stack('s1', panel('p1'), panel('p2')) })
    await load(engine, { root: stack('s1', panel('p1', { panelType: 'b' }), panel('p2')) })
    expect(log.slice(0, 2)).toEqual(['dispose a:p1', 'mount b:p1'])
    expect(shown()).toEqual(['b:p1'])
    expect(container.querySelectorAll('.dk-content')).toHaveLength(2)
  })

  it('tells tabs apart whose ids contain a comma', async () => {
    const { engine } = mount({ root: stack('s1', panel('p,q')) })
    await load(engine, { root: stack('s1', panel('p'), panel('q')) })
    expect(tabs()).toEqual(['p', 'q'])
    expect(shown()).toEqual(['a:p'])
    await load(engine, { root: stack('s1', panel('p,q')) })
    expect(tabs()).toEqual(['p,q'])
    expect(shown()).toEqual(['a:p,q'])
  })

  it('applies showHeaders and tabReorder to the stacks that are there', async () => {
    const root = row(stack('s1', panel('p1'), panel('p2')), stack('s2', panel('p3')))
    const { engine } = mount({ root })
    const settings = (change: Partial<LayoutSettings>) => load(engine, { root, settings: change })
    const dragStarts = () => {
      find('[data-tab-panel="p1"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }))
      document.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, clientX: 50 }))
      const started = container.querySelector('.dk-drag-proxy') !== null
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      return started
    }
    expect(dragStarts()).toBe(true)
    await settings({ tabReorder: false })
    expect(dragStarts()).toBe(false)
    await settings({ showHeaders: false })
    expect(container.querySelector('.dk-header')).toBeNull()
    expect(shown()).toEqual(['a:p1', 'a:p3'])
    await settings({})
    expect(tabs()).toEqual(['p1', 'p2', 'p3'])
    expect(dragStarts()).toBe(true)
  })
})
