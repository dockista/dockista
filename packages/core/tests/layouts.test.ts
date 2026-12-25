import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLayoutEngine } from '../src'
import { createLayoutStore } from '../src/layouts'
import type { LayoutEngine } from '../src'
import type { LayoutStorage } from '../src/layouts'

const layout = { root: { type: 'stack' as const, id: 's', children: [{ type: 'panel' as const, id: 'a', panelType: 'x' }, { type: 'panel' as const, id: 'b', panelType: 'x' }] } }
let data: Map<string, string>
let storage: LayoutStorage
let engine: LayoutEngine
const problems: unknown[] = []
const store = () => createLayoutStore(engine, { storage, onProblem: (p) => problems.push(p) })
const close = (nodeId: string) => { engine.dispatch({ type: 'removeNode', nodeId }); engine.flush() }

beforeEach(() => {
  vi.useFakeTimers()
  problems.length = 0
  data = new Map()
  storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) } }
  engine = createLayoutEngine(layout)
})
afterEach(() => { vi.useRealTimers() })

describe('layout store', () => {
  it('saves, lists, loads and removes named layouts, also with awkward names', () => {
    const s = store()
    expect(s.save('Morning')).toBe(true)
    close('a')
    s.save('__proto__')
    expect(s.names().sort()).toEqual(['Morning', '__proto__'])
    expect(s.load('Morning')).toBe(true)
    expect(engine.findNode('a')).toBeDefined()
    expect(s.load('__proto__')).toBe(true)
    expect(engine.findNode('a')).toBeUndefined()
    s.remove('Morning')
    expect(s.names()).toEqual(['__proto__'])
    expect(s.load('Morning')).toBe(false)
    expect(s.load('toString')).toBe(false)
  })

  it('autosaves under constant changes, and once more when it is stopped', () => {
    const stop = store().autosave(500)
    for (let i = 0; i < 40; i++) {
      engine.dispatch({ type: 'setPanelTitle', nodeId: 'a', title: `t${i}` })
      engine.flush()
      vi.advanceTimersByTime(20)
    }
    expect(data.size).toBe(1)
    close('b')
    stop()
    engine = createLayoutEngine()
    expect(store().restore()).toBe(true)
    expect(engine.findNode('a')).toMatchObject({ title: 't39' })
    expect(engine.findNode('b')).toBeUndefined()
  })

  it('keeps the layout on the screen if nothing usable was saved', () => {
    const before = engine.getState()
    expect(store().restore()).toBe(false)
    expect(problems).toEqual([])
    data.set('dockista', '{broken')
    expect(store().restore()).toBe(false)
    data.set('dockista', JSON.stringify({ current: { root: { type: 'nonsense' } } }))
    expect(store().restore()).toBe(false)
    expect(engine.getState()).toBe(before)
    expect(problems).toHaveLength(2)
  })

  it('reports a full storage instead of throwing', () => {
    storage.setItem = () => { throw new Error('quota') }
    expect(store().save('x')).toBe(false)
    expect(problems).toHaveLength(1)
  })
})
