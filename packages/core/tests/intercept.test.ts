import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createHistory, createLayoutEngine } from '../src'
import type { LayoutEngine, StackNode } from '../src'

const panel = (id: string) => ({ type: 'panel' as const, id, panelType: 'x' })
let engine: LayoutEngine
const tabs = () => (engine.findNode('s') as StackNode).children.map((c) => c.id)
beforeEach(() => {
  engine = createLayoutEngine({ root: { type: 'stack', id: 's', children: [panel('a'), panel('b'), panel('c')] } })
})

describe('intercept', () => {
  it('drops or replaces a command before anything changes', () => {
    const stop = engine.intercept((c) => !(c.type === 'removeNode' && c.nodeId === 'a'))
    engine.intercept((c) => (c.type === 'removeNode' && c.nodeId === 'b' ? { type: 'setPanelTitle', nodeId: 'b', title: 'kept' } : undefined))
    const before = engine.getState()
    engine.dispatch({ type: 'removeNode', nodeId: 'a' })
    expect(engine.getState()).toBe(before)
    engine.dispatch({ type: 'removeNode', nodeId: 'b' })
    expect(engine.findNode('b')).toMatchObject({ title: 'kept' })
    stop()
    engine.dispatch({ type: 'removeNode', nodeId: 'a' })
    expect(tabs()).toEqual(['b', 'c'])
  })

  it('drops the command if a rule throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    engine.intercept(() => { throw new Error('x') })
    engine.dispatch({ type: 'removeNode', nodeId: 'a' })
    expect(tabs()).toEqual(['a', 'b', 'c'])
    expect(error).toHaveBeenCalledOnce()
    error.mockRestore()
  })
})

describe('transaction', () => {
  it('is one notification and one undo step, separate from what came before', () => {
    const history = createHistory(engine)
    const batches: number[] = []
    engine.subscribe((_, commands) => batches.push(commands.length))
    engine.dispatch({ type: 'removeNode', nodeId: 'a' })
    engine.transaction(() => {
      engine.dispatch({ type: 'removeNode', nodeId: 'b' })
      engine.dispatch({ type: 'splitNode', nodeId: 's', into: 'row', ratio: 0.5 })
    })
    expect(batches).toEqual([1, 2])
    history.undo()
    expect(tabs()).toEqual(['b', 'c'])
  })

  it('takes everything back if it throws', () => {
    const listener = vi.fn()
    engine.subscribe(listener)
    const before = engine.getState()
    expect(() => engine.transaction(() => {
      engine.dispatch({ type: 'removeNode', nodeId: 'b' })
      throw new Error('stop')
    })).toThrow('stop')
    expect(engine.getState()).toBe(before)
    engine.flush()
    expect(listener).not.toHaveBeenCalled()
  })

  it('works nested: the inner one can fail alone', () => {
    engine.transaction(() => {
      engine.dispatch({ type: 'removeNode', nodeId: 'a' })
      try {
        engine.transaction(() => {
          engine.dispatch({ type: 'removeNode', nodeId: 'b' })
          throw new Error('inner')
        })
      } catch { /* carry on */ }
    })
    expect(tabs()).toEqual(['b', 'c'])
  })

  it('tells nobody about a nested one that worked if the outer one fails', () => {
    const listener = vi.fn()
    engine.subscribe(listener)
    expect(() => engine.transaction(() => {
      engine.transaction(() => engine.dispatch({ type: 'removeNode', nodeId: 'a' }))
      engine.flush()
      throw new Error('outer')
    })).toThrow('outer')
    engine.flush()
    expect(listener).not.toHaveBeenCalled()
    expect(tabs()).toEqual(['a', 'b', 'c'])
  })
})

it('undo that is refused by a rule keeps its steps', () => {
  const history = createHistory(engine)
  engine.dispatch({ type: 'removeNode', nodeId: 'a' })
  engine.flush()
  const stop = engine.intercept((c) => c.type !== 'restoreLayout')
  expect(history.undo()).toBe(false)
  expect(history.canUndo).toBe(true)
  stop()
  expect(history.undo()).toBe(true)
  expect(tabs()).toEqual(['a', 'b', 'c'])
})
