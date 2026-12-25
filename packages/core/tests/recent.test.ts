import { beforeEach, describe, expect, it } from 'vitest'
import { createHistory, createLayoutEngine } from '../src'
import { createRecency } from '../src/recent'
import type { LayoutEngine, StackNode } from '../src'

const panel = (id: string, more = {}) => ({ type: 'panel' as const, id, panelType: 'x', ...more })
let engine: LayoutEngine

beforeEach(() => {
  engine = createLayoutEngine({
    root: {
      type: 'row', children: [
        { type: 'stack', id: 's', activeIndex: 1, children: [panel('a'), panel('b'), panel('c'), panel('d', { closable: false })] },
        { type: 'stack', id: 't', children: [panel('e'), panel('f')] },
      ],
    },
  })
})
const open = (stackId: string, panelId: string): void => {
  engine.dispatch({ type: 'setActivePanel', stackId, panelId })
  engine.flush()
}
const active = () => {
  const stack = engine.findNode('s') as StackNode
  return stack.children[stack.activeIndex].id
}
const close = (nodeId: string): void => {
  engine.dispatch({ type: 'removeNode', nodeId })
  engine.flush()
}

describe('createRecency', () => {
  it('lists what was used last first, and what never was at the end in layout order', () => {
    const recency = createRecency(engine)
    expect(recency.list()).toEqual(['b', 'e', 'a', 'c', 'd', 'f'])
    open('t', 'f')
    open('s', 'c')
    engine.dispatch({ type: 'focusPanel', nodeId: 'e' })
    engine.flush()
    expect(recency.list()).toEqual(['e', 'c', 'f', 'b', 'a', 'd'])
    close('c')
    expect(recency.list()).not.toContain('c')
    recency.destroy()
    open('s', 'a')
    expect(recency.list().indexOf('a')).toBeGreaterThan(recency.list().indexOf('f'))
  })

  it('opens the tab used before the closed one, together with the closing and in one step', () => {
    createRecency(engine, { reopenLast: true })
    const history = createHistory(engine)
    open('s', 'd')
    open('s', 'a')
    const seen: string[] = []
    engine.subscribe(() => seen.push(active()))
    close('a')
    expect(seen).toEqual(['d'])
    // One in the back leaves the open tab alone.
    close('b')
    expect(active()).toBe('d')
    history.undo()
    history.undo()
    expect(history.canUndo).toBe(false)
    expect(active()).toBe('a')
  })

  it('leaves the neighbour to the engine without the option', () => {
    createRecency(engine)
    open('s', 'd')
    open('s', 'b')
    close('b')
    expect(active()).toBe('a')
  })

  it('keeps the tab open if the closing is refused', async () => {
    createRecency(engine, { reopenLast: true })
    open('s', 'd')
    engine.dispatch({ type: 'removeNode', nodeId: 'd' })
    expect(active()).toBe('d')
    open('s', 'c')
    engine.intercept((c) => c.type !== 'removeNode')
    engine.dispatch({ type: 'removeNode', nodeId: 'c' })
    await Promise.resolve()
    expect(active()).toBe('c')
  })

  it('does not end maximizing for a tab that closes behind the maximized stack', () => {
    createRecency(engine, { reopenLast: true })
    open('s', 'a')
    engine.dispatch({ type: 'maximize', nodeId: 't' })
    close('a')
    expect(engine.getState().maximizedNodeId).toBe('t')
  })
})
