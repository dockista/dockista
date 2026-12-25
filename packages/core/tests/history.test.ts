import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHistory, createLayoutEngine, serialize } from '../src'
import type { LayoutConfig, LayoutEngine, LayoutHistory, PanelNode, RowNode, StackNode } from '../src'

const panel = (id: string) => ({ type: 'panel' as const, id, panelType: 'x', title: id, panelState: { n: 0 } })
const layout: LayoutConfig = {
  root: {
    type: 'row', id: 'row', sizes: [1, 1],
    children: [
      { type: 'stack', id: 'left', children: [panel('a'), panel('b')] },
      { type: 'stack', id: 'right', children: [panel('c'), panel('d')] },
    ],
  },
}

let engine: LayoutEngine
let history: LayoutHistory
const node = <T>(id: string) => engine.findNode(id) as T
const tabs = (id: string) => node<StackNode | undefined>(id)?.children.map((c) => c.id)
const sizes = () => node<RowNode>('row').sizes

beforeEach(() => {
  vi.useFakeTimers()
  engine = createLayoutEngine(layout)
  history = createHistory(engine)
})
afterEach(() => {
  vi.useRealTimers()
})

/** One user action: everything in it is flushed together. */
const act = (...commands: Parameters<LayoutEngine['dispatch']>[0][]) => {
  for (const c of commands) engine.dispatch(c)
  engine.flush()
}

describe('history', () => {
  it('undoes and redoes layout changes, newest first', () => {
    const start = serialize(engine.getState())
    act({ type: 'moveNode', sourceId: 'a', targetId: 'right', position: 'tab' })
    act({ type: 'removeNode', nodeId: 'c' })
    const end = serialize(engine.getState())
    expect(history.canUndo).toBe(true)

    expect(history.undo()).toBe(true)
    expect(tabs('right')).toEqual(['c', 'd', 'a'])
    expect(history.undo()).toBe(true)
    expect(serialize(engine.getState())).toEqual(start)
    expect(history.undo()).toBe(false)

    history.redo()
    history.redo()
    expect(serialize(engine.getState())).toEqual(end)
    expect(history.redo()).toBe(false)
  })

  it('keeps what the user typed since, and brings a closed panel back with its last state', () => {
    act({ type: 'setPanelState', nodeId: 'c', state: { n: 1 } })
    act({ type: 'removeNode', nodeId: 'c' })
    act({ type: 'setPanelState', nodeId: 'a', state: { n: 2 } }, { type: 'setPanelTitle', nodeId: 'a', title: 'A' })
    history.undo()
    expect(node<PanelNode>('c').panelState).toEqual({ n: 1 })
    expect(node<PanelNode>('a')).toMatchObject({ title: 'A', panelState: { n: 2 } })
  })

  it('undoes and redoes pinning and grouping of a panel that is still open', () => {
    act({ type: 'updatePanel', nodeId: 'b', patch: { pinned: true } })
    act({ type: 'groupPanels', panelIds: ['c', 'd'], group: { id: 'g' } })
    history.undo()
    expect(node('c')).not.toHaveProperty('groupId', 'g')
    history.undo()
    expect(tabs('left')).toEqual(['a', 'b'])
    history.redo()
    history.redo()
    expect(tabs('left')).toEqual(['b', 'a'])
    expect(node('d')).toMatchObject({ groupId: 'g' })
  })

  it('shows a closed or moved tab again if it was the open one', () => {
    act({ type: 'setActivePanel', stackId: 'left', panelId: 'b' })
    act({ type: 'removeNode', nodeId: 'b' })
    act({ type: 'moveNode', sourceId: 'c', targetId: 'left', position: 'tab' })
    history.undo()
    expect(node<StackNode>('right').activeIndex).toBe(0)
    history.undo()
    expect(node<StackNode>('left').activeIndex).toBe(1)
  })

  it('does not switch tabs in stacks the step did not touch', () => {
    act({ type: 'removeNode', nodeId: 'c' })
    act({ type: 'setActivePanel', stackId: 'left', panelId: 'b' })
    const left = node('left')
    history.undo()
    expect(node('left')).toBe(left)
    expect(tabs('right')).toEqual(['c', 'd'])
  })

  it('takes a splitter drag as one step and a later drag as another', () => {
    for (let i = 1; i <= 5; i++) {
      act({ type: 'resizeNode', nodeId: 'row', sizes: [1 + i / 10, 1 - i / 10] })
      vi.advanceTimersByTime(16)
    }
    vi.advanceTimersByTime(1000)
    act({ type: 'resizeNode', nodeId: 'row', sizes: [1.8, 0.2] })
    history.undo()
    expect(sizes()).toEqual([1.5, 0.5])
    history.undo()
    expect(sizes()).toEqual([1, 1])
    expect(history.canUndo).toBe(false)
  })

  it('ignores tab switches, focus, titles and panel state', () => {
    act({ type: 'setActivePanel', stackId: 'left', panelId: 'b' })
    act({ type: 'focusPanel', nodeId: 'b' })
    act({ type: 'setPanelTitle', nodeId: 'b', title: 'B' })
    act({ type: 'setPanelState', nodeId: 'b', state: 1 })
    expect(history.canUndo).toBe(false)
  })

  it('includes commands that are not flushed yet', () => {
    engine.dispatch({ type: 'removeNode', nodeId: 'a' })
    expect(history.undo()).toBe(true)
    expect(tabs('left')).toEqual(['a', 'b'])
  })

  it('drops redo after a new step, and the oldest step beyond the depth', () => {
    history.destroy()
    history = createHistory(engine, { depth: 2 })
    act({ type: 'removeNode', nodeId: 'a' })
    act({ type: 'removeNode', nodeId: 'c' })
    act({ type: 'maximize', nodeId: 'right' })
    history.undo()
    expect(engine.getState().maximizedNodeId).toBeNull()
    act({ type: 'moveNode', sourceId: 'b', targetId: 'right', position: 'tab' })
    expect(history.canRedo).toBe(false)
    expect([history.undo(), history.undo(), history.undo()]).toEqual([true, true, false])
    expect(tabs('left')).toEqual(['b'])
  })

  it('never brings back a panel that lives in another window', () => {
    act({ type: 'addPanel', targetId: 'left', position: 'tab', panel: { id: 'p', panelType: 'x' } })
    act({ type: 'removeNode', nodeId: 'c' })
    act({ type: 'detachNode', nodeId: 'p' })
    history.undo()
    expect(tabs('left')).toEqual(['a', 'b'])
    expect(tabs('right')).toEqual(['c', 'd'])
    // The step that added it has nothing left to undo.
    expect(history.undo()).toBe(false)
    act({ type: 'insertNode', node: { type: 'panel', id: 'p', panelType: 'x' }, targetId: 'left', position: 'tab' })
    act({ type: 'removeNode', nodeId: 'p' })
    history.undo()
    expect(tabs('left')).toEqual(['a', 'b', 'p'])
  })

  it('does not count badges, icons and expanded panels as steps, and never brings old ones back', () => {
    act({ type: 'removeNode', nodeId: 'c' })
    act({ type: 'removeNode', nodeId: 'd' })
    history.undo()
    act({ type: 'updatePanel', nodeId: 'a', patch: { badge: '3', icon: 'star' } })
    act({ type: 'updateStack', nodeId: 'left', patch: { open: ['a', 'b'] } })
    expect(history.canRedo).toBe(true)
    history.undo()
    expect(tabs('right')).toEqual(['c', 'd'])
    expect(node('a')).toMatchObject({ badge: '3', icon: 'star' })
    expect(node('left')).toMatchObject({ open: ['a', 'b'] })
  })

  it('can hide a panel again that setActivePanel has shown', () => {
    act({ type: 'updatePanel', nodeId: 'b', patch: { hidden: true } })
    act({ type: 'setActivePanel', stackId: 'left', panelId: 'b' })
    history.undo()
    expect(node('b')).toMatchObject({ hidden: true })
    history.undo()
    expect(node<PanelNode>('b').hidden).toBeUndefined()
    expect(history.canUndo).toBe(false)
  })

  it('skip() makes no step, and undo and redo leave alone what it did', () => {
    act({ type: 'removeNode', nodeId: 'c' })
    act({ type: 'removeNode', nodeId: 'a' })
    history.undo()
    // Together with a real step in the same frame, and inside a transaction.
    engine.dispatch({ type: 'splitNode', nodeId: 'right', into: 'column', ratio: 0.5 })
    engine.transaction(() => history.skip(() => {
      engine.dispatch({ type: 'addPanel', targetId: 'left', position: 'tab', panel: { id: 'n', panelType: 'x' } })
      engine.dispatch({ type: 'updatePanel', nodeId: 'b', patch: { hidden: true } })
      engine.dispatch({ type: 'removeNode', nodeId: 'd' })
    }))
    const check = (right?: string[]) => {
      expect(tabs('left')).toEqual(['a', 'b', 'n'])
      expect(node('b')).toMatchObject({ hidden: true })
      expect(tabs('right')).toEqual(right)
    }
    history.undo()
    check(undefined)
    history.undo()
    check(['c'])
    expect(history.canUndo).toBe(false)
    history.redo()
    check(undefined)
    history.redo()
    check(undefined)
    expect(history.canRedo).toBe(false)
  })

  it('skip() leaves redo possible and does not swallow what is dispatched after an error', () => {
    act({ type: 'removeNode', nodeId: 'c' })
    history.undo()
    expect(() => history.skip(() => {
      engine.dispatch({ type: 'updatePanel', nodeId: 'a', patch: { pinned: true } })
      throw new Error('x')
    })).toThrow('x')
    engine.flush()
    expect([history.canUndo, history.canRedo]).toEqual([false, true])
    act({ type: 'removeNode', nodeId: 'b' })
    expect(history.canUndo).toBe(true)
  })

  it('starts over when a layout is loaded, and on clear()', () => {
    act({ type: 'removeNode', nodeId: 'a' })
    act({ type: 'loadLayout', config: layout })
    expect(history.canUndo).toBe(false)
    act({ type: 'removeNode', nodeId: 'a' })
    history.clear()
    expect(history.undo()).toBe(false)
    expect(tabs('left')).toEqual(['b'])
  })

  it('tells subscribers when the buttons have to change, and isolates one that throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const seen: [boolean, boolean][] = []
    history.subscribe(() => { throw new Error('x') })
    history.subscribe(() => seen.push([history.canUndo, history.canRedo]))
    act({ type: 'removeNode', nodeId: 'a' })
    act({ type: 'removeNode', nodeId: 'c' })
    history.undo()
    history.undo()
    expect(seen).toEqual([[true, false], [true, true], [false, true]])
    expect(error).toHaveBeenCalledTimes(3)
    error.mockRestore()
  })
})
