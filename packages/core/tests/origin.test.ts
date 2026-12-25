import { describe, expect, it } from 'vitest'
import { createHistory, createLayoutEngine, observeLayout } from '../src'
import type { LayoutCommand } from '../src'

const create = () => createLayoutEngine({
  root: { type: 'row', id: 'r', children: ['a', 'b'].map((id) => ({ type: 'stack', id: `s${id}`, children: [{ type: 'panel', id, panelType: 't', title: id }] })) },
})
const byUser = (command: LayoutCommand): LayoutCommand => ({ ...command, origin: 'user' })

describe('the origin of a command', () => {
  it('reaches listeners and events, also when an interceptor replaces the command', () => {
    const engine = create()
    const seen: unknown[] = []
    engine.subscribe((_s, commands) => seen.push(...commands.map((c) => c.origin)))
    observeLayout(engine, { layoutChanged: ({ origin }) => seen.push(`changed by ${origin}`) })
    engine.intercept((c) => (c.type === 'removeNode' ? { type: 'updateStack', nodeId: 'sa', patch: { hidden: true } } : undefined))
    engine.dispatch(byUser({ type: 'removeNode', nodeId: 'a' }))
    engine.flush()
    engine.dispatch({ type: 'updateStack', nodeId: 'sa', patch: { hidden: undefined } })
    engine.flush()
    expect(seen).toEqual(['user', 'changed by user', undefined, 'changed by undefined'])
  })

  it('leaves what the application does out of a history with userOnly, and keeps it on undo', () => {
    const engine = create()
    const history = createHistory(engine, { userOnly: true })
    engine.dispatch({ type: 'addPanel', targetId: 'sa', position: 'tab', panel: { id: 'c', panelType: 't' } })
    engine.flush()
    expect(history.canUndo).toBe(false)
    engine.dispatch(byUser({ type: 'removeNode', nodeId: 'b' }))
    engine.flush()
    engine.dispatch({ type: 'addPanel', targetId: 'sa', position: 'tab', panel: { id: 'd', panelType: 't' } })
    engine.flush()
    history.undo()
    expect(['a', 'b', 'c', 'd'].filter((id) => engine.findNode(id))).toEqual(['a', 'b', 'c', 'd'])
    expect(history.canUndo).toBe(false)
  })

  it('does not change older layouts halfway when something comes back from another window', () => {
    const engine = create()
    const history = createHistory(engine, { userOnly: true })
    const before = engine.getState().root
    engine.dispatch(byUser({ type: 'floatNode', nodeId: 'sb' }))
    engine.flush()
    const node = engine.findNode('sb')!
    engine.dispatch({ type: 'detachNode', nodeId: 'sb' })
    engine.flush()
    // As a pop-out docks something that was floating: first anywhere, then where it was.
    engine.dispatch({ type: 'insertNode', node: node as never, targetId: 'sa', position: 'right' })
    engine.dispatch({ type: 'floatNode', nodeId: 'sb' })
    engine.flush()
    expect(history.undo()).toBe(true)
    expect(engine.getState().floating).toEqual([])
    expect(engine.getState().root).toEqual(before)
  })
})
