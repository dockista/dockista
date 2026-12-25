import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLayoutEngine, serialize } from '../src'
import type { LayoutCommand, LayoutConfig, LayoutEngine, RowNode, StackNode } from '../src'
import { observeLayout } from '../src/events'
import type { LayoutEventHandlers, LayoutEvents } from '../src/events'
import { stacksOf } from '../src/surfaces'

const panel = (id: string) => ({ type: 'panel' as const, id, panelType: 'x', title: id, panelState: { n: [0] } })
const stack = (id: string, ...ids: string[]) => ({ type: 'stack' as const, id, children: ids.map(panel) })
const layout: LayoutConfig = {
  root: { type: 'row', id: 'row', sizes: [1, 1], children: [stack('left', 'a', 'b', 'c'), stack('right', 'd', 'e')] },
}

let engine: LayoutEngine
let log: string[]

/** Writes every event as one short line. */
const logger: LayoutEventHandlers = {
  panelRemoved: (e) => log.push(`removed ${e.panel.id} from ${e.stackId}`),
  panelAdded: (e) => log.push(`added ${e.panel.id} to ${e.stackId}`),
  panelMoved: (e) => log.push(`moved ${e.panel.id} ${e.from}>${e.to}@${e.index}`),
  panelChanged: (e) => log.push(`changed ${e.previous.title}>${e.panel.title}`),
  activePanelChanged: (e) => log.push(`active ${e.stackId}: ${e.previous?.id}>${e.panel?.id}`),
  maximizedChanged: (e) => log.push(`maximized ${e.previous}>${e.stackId}`),
  focusChanged: (e) => log.push(`focus ${e.previous}>${e.nodeId}`),
  layoutChanged: () => log.push('layout'),
}

/** Dispatches everything in one flush and returns the events of it. */
const act = (...commands: LayoutCommand[]): string[] => {
  log = []
  for (const c of commands) engine.dispatch(c)
  engine.flush()
  return log
}
const start = (config: LayoutConfig) => {
  engine = createLayoutEngine(config)
  observeLayout(engine, logger)
}
const tab = (sourceId: string, targetId: string, index?: number): LayoutCommand =>
  ({ type: 'moveNode', sourceId, targetId, position: 'tab', index })

beforeEach(() => start(layout))
afterEach(() => vi.restoreAllMocks())

describe('observeLayout', () => {
  it('compares once per flush and reports in a fixed order', () => {
    expect(act(
      { type: 'focusPanel', nodeId: 'd' },
      { type: 'maximize', nodeId: 'right' },
      { type: 'setPanelTitle', nodeId: 'd', title: 'D' },
      tab('b', 'right', 0),
      { type: 'addPanel', targetId: 'right', position: 'tab', panel: { id: 'new', panelType: 'x' } },
      { type: 'removeNode', nodeId: 'a' },
    )).toEqual([
      'removed a from left',
      'added new to right',
      'moved b left>right@0',
      'changed d>D',
      'active left: a>c',
      'active right: d>new',
      'maximized null>right',
      'focus null>d',
      'layout',
    ])
  })

  it('says nothing when a batch leads back to where it started', () => {
    expect(act(tab('a', 'right'), tab('a', 'left', 0), { type: 'setActivePanel', stackId: 'right', panelId: 'd' })).toEqual([])
  })

  it('does not take shifted siblings for moved ones', () => {
    expect(act({ type: 'addPanel', targetId: 'left', position: 'tab', index: 0, panel: { id: 'new', panelType: 'x' } }))
      .toEqual(['added new to left', 'active left: a>new', 'layout'])
    // `new` is still the active tab, only its index is another one.
    act(tab('new', 'left', 3))
    expect(act({ type: 'removeNode', nodeId: 'a' })).toEqual(['removed a from left', 'layout'])
  })

  it.each([
    // Neighbours that swap: which one moved can only be told from the command.
    [tab('a', 'left', 1), 'moved a left>left@1'],
    [tab('b', 'left', 0), 'moved b left>left@0'],
    [tab('a', 'left', 2), 'moved a left>left@2'],
    [tab('c', 'left', 0), 'moved c left>left@0'],
  ])('reports only the dragged tab of a reorder (%#)', (command, moved) => {
    expect(act(command).filter((line) => line.startsWith('moved'))).toEqual([moved])
  })

  it('reports the tab that was pinned or whose group was moved, not the neighbour it passed', () => {
    const moves = (command: LayoutCommand) => act(command).filter((line) => line.startsWith('moved'))
    start({ root: stack('s', 'a', 'b') })
    expect(moves({ type: 'updatePanel', nodeId: 'b', patch: { pinned: true } })).toEqual(['moved b s>s@0'])

    start({ root: stack('s', 'a', 'b', 'c') })
    expect(moves({ type: 'groupPanels', panelIds: ['a', 'c'], group: { id: 'g' } })).toEqual(['moved c s>s@1'])

    start({ root: { ...stack('s', 'a'), children: [panel('a'), { ...panel('b'), groupId: 'g' }], groups: [{ id: 'g', title: '' }] } })
    expect(moves({ type: 'moveNode', sourceId: 'g', targetId: 's', position: 'tab', index: 0 })).toEqual(['moved b s>s@0'])

    start({ edges: { left: { stack: stack('s', 'a', 'b') } } })
    expect(moves({ type: 'moveToEdge', nodeId: 'b', edge: 'left', index: 0 })).toEqual(['moved b s>s@0'])
  })

  it('follows a panel to a floating group and to an edge', () => {
    act({ type: 'floatNode', nodeId: 'a' })
    const { id } = engine.getState().floating[0].root
    expect(log).toEqual([`moved a left>${id}@0`, 'active left: a>b', `active ${id}: undefined>a`, 'layout'])
    expect(act({ type: 'setPanelTitle', nodeId: 'a', title: 'A' })).toEqual(['changed a>A'])

    act({ type: 'moveToEdge', nodeId: 'a', edge: 'left' })
    const edge = engine.getState().edges.left!.stack.id
    expect(log).toEqual([`moved a ${id}>${edge}@0`, `active ${id}: a>undefined`, `active ${edge}: undefined>a`, 'layout'])
    // The stack stays the same one, so none of its panels has moved.
    expect(act({ type: 'floatNode', nodeId: 'right' })).toEqual(['layout'])
  })

  it('reports the fewest moves that explain a new order', () => {
    start({ root: stack('s', ...'abcdefg') })
    expect(act({ type: 'loadLayout', config: { root: stack('s', ...'aebcgdf') } }))
      .toEqual(['moved e s>s@1', 'moved g s>s@4', 'layout'])
  })

  it('reports the panels of a stack that joins another one or is split off', () => {
    expect(act(tab('right', 'left'))).toEqual([
      'moved d right>left@3', 'moved e right>left@4',
      'active left: a>d', 'active right: d>undefined', 'layout',
    ])
    act({ type: 'moveNode', sourceId: 'e', targetId: 'left', position: 'right' })
    const split = (engine.getParent('e') as StackNode).id
    expect(log).toEqual([`moved e left>${split}@0`, `active ${split}: undefined>e`, 'layout'])
  })

  it('takes a panel that is closed and added again in one batch for the same one', () => {
    const again = (id: string, targetId: string, title: string): LayoutCommand[] => [
      { type: 'removeNode', nodeId: id },
      { type: 'addPanel', targetId, position: 'tab', panel: { ...panel(id), title } },
    ]
    expect(act(...again('e', 'left', 'E'))).toEqual(['moved e right>left@3', 'changed e>E', 'active left: a>e', 'layout'])
    start({ root: stack('s', 'a', 'b') })
    expect(act(...again('a', 's', 'a'))).toEqual(['moved a s>s@1', 'layout'])
  })

  it('compares a loaded layout by content, not by reference', () => {
    expect(act({ type: 'loadLayout', config: serialize(engine.getState()) })).toEqual([])
    const root = { ...stack('right', 'e', 'z'), activeIndex: 1 }
    expect(act({ type: 'loadLayout', config: { root } })).toEqual([
      'removed a from left', 'removed b from left', 'removed c from left', 'removed d from right',
      'added z to right',
      'active left: a>undefined', 'active right: d>z',
      'layout',
    ])
    expect(act({ type: 'loadLayout', config: {} }))
      .toEqual(['removed e from right', 'removed z from right', 'active right: z>undefined', 'layout'])
  })

  it('reports a changed title, state or flag of a panel with both versions', () => {
    const seen: LayoutEvents['panelChanged'][] = []
    observeLayout(engine, { panelChanged: (e) => seen.push(e) })
    act({ type: 'setPanelState', nodeId: 'a', state: { n: [1] } })
    // Equal data in a new object.
    act({ type: 'setPanelState', nodeId: 'a', state: { n: [1] } })
    expect(seen.map((e) => [e.previous.panelState, e.panel.panelState])).toEqual([[{ n: [0] }, { n: [1] }]])
    // No keys to compare, so equality cannot be proven.
    act({ type: 'setPanelState', nodeId: 'a', state: { at: new Date(1) } })
    act({ type: 'setPanelState', nodeId: 'a', state: { at: new Date(2) } })
    act({ type: 'setPanelState', nodeId: 'a', state: [] })
    act({ type: 'setPanelState', nodeId: 'a', state: {} })
    act({ type: 'setPanelState', nodeId: 'a', state: null })
    expect(seen).toHaveLength(6)

    start({ root: stack('s', 'a') })
    expect(act({ type: 'loadLayout', config: { root: { ...stack('s'), children: [{ ...panel('a'), closable: false }] } } }))
      .toEqual(['changed a>a', 'layout'])
  })

  it('drops maximized and focused ids together with their node', () => {
    act({ type: 'maximize', nodeId: 'right' }, { type: 'focusPanel', nodeId: 'd' })
    expect(act({ type: 'removeNode', nodeId: 'right' })).toEqual([
      'removed d from right', 'removed e from right', 'active right: d>undefined',
      'maximized right>null', 'focus d>null', 'layout',
    ])
  })

  it('signals autosave for the layout, not for panel content and focus', () => {
    expect(act(
      { type: 'setPanelTitle', nodeId: 'a', title: 'A' },
      { type: 'setPanelState', nodeId: 'a', state: 1 },
      { type: 'focusPanel', nodeId: 'a' },
    )).not.toContain('layout')
    expect(act({ type: 'resizeNode', nodeId: 'row', sizes: [1, 2] })).toEqual(['layout'])
    expect(act({ type: 'resizeNode', nodeId: 'row', sizes: [1, { size: 2, unit: 'px' }] })).toEqual(['layout'])
    expect(act({ type: 'setActivePanel', stackId: 'left', panelId: 'b' })).toEqual(['active left: a>b', 'layout'])
    const saved = serialize(engine.getState())
    expect(act({ type: 'loadLayout', config: { ...saved, settings: { showHeaders: false } } })).toEqual(['layout'])
    // The title of a tab group is not the content of a panel.
    act({ type: 'groupPanels', panelIds: ['a'], group: { id: 'g', title: 'G' } })
    expect(act({ type: 'groupPanels', panelIds: ['a'], group: { id: 'g', title: 'H' } })).toEqual(['layout'])
  })

  it('knows a panel that is the root and in no stack', () => {
    start({ root: panel('a') })
    expect(act({ type: 'setPanelTitle', nodeId: 'a', title: 'A' })).toEqual(['changed a>A'])
    act({ type: 'addPanel', targetId: 'a', position: 'right', panel: { id: 'b', panelType: 'x' } })
    const [left, right] = (engine.getState().root as RowNode).children.map((c) => c.id)
    expect(log).toEqual([
      `added b to ${right}`, `moved a null>${left}@0`,
      `active ${left}: undefined>a`, `active ${right}: undefined>b`, 'layout',
    ])
  })

  it('does not look into the stacks that did not change', () => {
    start({ root: { type: 'row', children: Array.from({ length: 200 }, (_, i) => stack(`s${i}`, `p${i}`, `q${i}`)) } })
    const read = new Set<string>()
    // The panels of a stack can only be reached through `children`.
    for (const node of (engine.getState().root as RowNode).children as StackNode[]) {
      const { children } = node
      Object.defineProperty(node, 'children', { enumerable: true, get: () => (read.add(node.id), children) })
    }
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'p7', title: 'P7' })
    read.clear()
    engine.flush()
    expect(log).toContain('changed p7>P7')
    expect([...read]).toEqual(['s7'])
  })

  it('isolates a handler that throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const added = vi.fn()
    observeLayout(engine, { panelRemoved: () => { throw new Error('x') }, panelAdded: added })
    act(
      { type: 'removeNode', nodeId: 'left' },
      { type: 'addPanel', targetId: 'right', position: 'tab', panel: { panelType: 'x' } },
    )
    expect(error).toHaveBeenCalledTimes(3)
    expect(error.mock.calls[0][0]).toMatch(/^\[dockista\]/)
    expect(added).toHaveBeenCalledOnce()
  })

  it('reports what a handler dispatches with the next flush', () => {
    observeLayout(engine, { panelRemoved: ({ panel: { id } }) => { if (id === 'a') engine.dispatch({ type: 'removeNode', nodeId: 'b' }) } })
    expect(act({ type: 'removeNode', nodeId: 'a' })).toEqual(['removed a from left', 'active left: a>b', 'layout'])
    expect(act()).toEqual(['removed b from left', 'active left: b>c', 'layout'])
  })

  it('is silent from the moment it is unsubscribed, even in the middle of a flush', () => {
    const removed = vi.fn(() => stop())
    const layoutChanged = vi.fn()
    const stop = observeLayout(engine, { panelRemoved: removed, layoutChanged })
    act({ type: 'removeNode', nodeId: 'left' })
    act({ type: 'removeNode', nodeId: 'd' })
    expect(removed).toHaveBeenCalledOnce()
    expect(layoutChanged).not.toHaveBeenCalled()
  })

  // Whoever follows the events must end up with the layout the engine has.
  it('is complete: a copy kept up to date by events alone stays correct', () => {
    // A failed check in a handler would only be logged.
    const error = vi.spyOn(console, 'error')
    let seed = 1
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const saved = () => JSON.stringify({ ...serialize(engine.getState()), focusedNodeId: null }, (_, value) =>
      value?.type === 'panel' ? { ...value, title: '', panelState: null } : value)

    const sorted = (entries: Iterable<unknown[]>) => [...entries].map(String).sort().join()

    for (let round = 0; round < 50; round++) {
      engine = createLayoutEngine(layout)
      const where = new Map<string, string | null>()
      const active = new Map<string, string | undefined>()
      const touched = new Set<string>()
      let changed: boolean
      const read = () => stacksOf(engine.getState())
      for (const s of read()) {
        active.set(s.id, s.children[s.activeIndex].id)
        for (const p of s.children) where.set(p.id, s.id)
      }
      observeLayout(engine, {
        panelRemoved: (e) => { expect(where.get(e.panel.id)).toBe(e.stackId); where.delete(e.panel.id) },
        panelAdded: (e) => { expect(where.has(e.panel.id)).toBe(false); where.set(e.panel.id, e.stackId); touched.add(e.panel.id) },
        panelMoved: (e) => { expect(where.get(e.panel.id)).toBe(e.from); where.set(e.panel.id, e.to); touched.add(e.panel.id) },
        activePanelChanged: (e) => { if (e.panel) active.set(e.stackId, e.panel.id); else active.delete(e.stackId) },
        layoutChanged: () => { changed = true },
      })
      for (let step = 0; step < 12; step++) {
        const before = read()
        const savedBefore = saved()
        touched.clear()
        changed = false
        for (let i = random(4); i >= 0; i--) {
          const ids = read().flatMap((s) => [s.id, ...s.children.map((c) => c.id)])
          const [one, two] = [ids[random(ids.length)] ?? 'x', ids[random(ids.length)] ?? 'x']
          const position = (['tab', 'tab', 'tab', 'left', 'bottom'] as const)[random(5)]
          engine.dispatch(([
            { type: 'moveNode', sourceId: one, targetId: two, position, index: random(4) },
            { type: 'moveNode', sourceId: one, targetId: two, position },
            { type: 'addPanel', targetId: one, position, index: random(4), panel: { panelType: 'x' } },
            { type: 'removeNode', nodeId: one },
            { type: 'splitNode', nodeId: one, into: 'row', ratio: 0.5 },
            { type: 'maximize', nodeId: one },
            { type: 'floatNode', nodeId: one },
            { type: 'moveToEdge', nodeId: one, edge: 'left', index: random(4) },
            { type: 'updatePanel', nodeId: one, patch: { pinned: random(2) > 0 } },
            { type: 'groupPanels', panelIds: [one, two], group: { id: 'g', title: `${random(3)}` } },
          ] as LayoutCommand[])[random(10)])
        }
        engine.flush()
        const after = read()
        expect(sorted(where)).toBe(sorted(after.flatMap((s) => s.children.map((p) => [p.id, s.id]))))
        expect(sorted(active)).toBe(
          sorted(after.filter((s) => s.children.length).map((s) => [s.id, s.children[s.activeIndex].id])))
        expect(changed).toBe(saved() !== savedBefore)
        // Without the reported panels the order of the others is still the old one.
        const rest = (s?: StackNode) => s?.children.map((p) => p.id).filter((id) => !touched.has(id)) ?? []
        for (const s of after) {
          const old = before.find((b) => b.id === s.id)
          expect(`${rest(s)}`).toBe(`${rest(old).filter((id) => where.get(id) === s.id)}`)
        }
      }
    }
    expect(error).not.toHaveBeenCalled()
  })
})
