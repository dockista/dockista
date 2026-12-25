import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLayoutEngine } from '../src/engine'
import type { LayoutCommand, LayoutState } from '../src/types'

const title = (value: string): LayoutCommand => ({ type: 'setPanelTitle', nodeId: 'a', title: value })
const titleOf = (state: LayoutState) => (state.root as any).children[0].title
const createEngine = () => createLayoutEngine({
  root: { type: 'stack', id: 's', children: [{ type: 'panel', id: 'a', panelType: 't', title: 'start' }] },
})

// A page in which the test decides when a frame happens and whether it is hidden.
let frames: Map<number, () => void>
let page: { hidden: boolean }
const runFrame = () => { const due = [...frames.values()]; frames.clear(); due.forEach((run) => run()) }

beforeEach(() => {
  vi.useFakeTimers()
  frames = new Map()
  page = { hidden: false }
  let nextId = 1
  vi.stubGlobal('document', page)
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => { frames.set(nextId, run); return nextId++ })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('when listeners are notified', () => {
  it('once per frame while the page is visible', async () => {
    const engine = createEngine()
    const listener = vi.fn()
    engine.subscribe(listener)
    engine.dispatch(title('1'))
    engine.dispatch(title('2'))
    await Promise.resolve()
    expect(listener).not.toHaveBeenCalled()
    runFrame()
    expect(listener).toHaveBeenCalledOnce()
    vi.runAllTimers()
    expect(listener).toHaveBeenCalledOnce()
  })

  it('right after the task while the page is hidden, because no frame will come', async () => {
    page.hidden = true
    const engine = createEngine()
    const listener = vi.fn()
    engine.subscribe(listener)
    engine.dispatch(title('1'))
    engine.dispatch(title('2'))
    expect(listener).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(listener).toHaveBeenCalledOnce()
    expect(listener.mock.calls[0][1]).toEqual([title('1'), title('2')])
    engine.dispatch(title('3'))
    await Promise.resolve()
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('without blocking a hidden page when a listener dispatches on every call', async () => {
    page.hidden = true
    const engine = createEngine()
    let calls = 0
    engine.subscribe(() => { if (++calls < 50) engine.dispatch(title(`${calls}`)) })
    engine.dispatch(title('first'))
    for (let i = 0; i < 100; i++) await Promise.resolve()
    expect(calls).toBe(1)
    vi.advanceTimersByTime(1000)
    expect(calls).toBeGreaterThan(1)
  })

  it('after a short wait when the page is hidden before the frame comes', () => {
    const engine = createEngine()
    const listener = vi.fn()
    engine.subscribe(listener)
    engine.dispatch(title('1'))
    page.hidden = true
    vi.advanceTimersByTime(1000)
    expect(listener).toHaveBeenCalledOnce()
    runFrame()
    expect(listener).toHaveBeenCalledOnce()
  })
})

describe('flush', () => {
  it('notifies at once and only once', () => {
    const engine = createEngine()
    const listener = vi.fn()
    engine.subscribe(listener)
    engine.dispatch(title('1'))
    engine.flush()
    expect(listener).toHaveBeenCalledOnce()
    expect(listener.mock.calls[0][1]).toEqual([title('1')])
    runFrame()
    vi.runAllTimers()
    expect(listener).toHaveBeenCalledOnce()
  })

  it('does nothing without a pending change and after destroy', () => {
    const engine = createEngine()
    const listener = vi.fn()
    engine.subscribe(listener)
    engine.flush()
    engine.dispatch(title('1'))
    engine.destroy()
    engine.flush()
    expect(listener).not.toHaveBeenCalled()
  })

  it.each([false, true])('gives every listener the state that belongs to the commands (listener flushes: %s)', (flushInside) => {
    const engine = createEngine()
    const seen: [string, string[]][] = []
    engine.subscribe((_, commands) => {
      if (titleOf(engine.getState()) !== 'first') return
      expect(commands).toHaveLength(1)
      engine.dispatch(title('second'))
      if (flushInside) engine.flush()
    })
    engine.subscribe((state, commands) => { seen.push([titleOf(state), commands.map((c: any) => c.title)]) })
    engine.dispatch(title('first'))
    engine.flush()
    runFrame()
    expect(seen).toEqual([['first', ['first']], ['second', ['second']]])
  })

  it('never shows an older state to a listener that joins during the notification', () => {
    const engine = createEngine()
    const seen: string[] = []
    let joined = false
    engine.subscribe(() => {
      if (joined) return
      joined = true
      engine.dispatch(title('second'))
      seen.push(titleOf(engine.getState()))
      engine.subscribe((state) => seen.push(titleOf(state)))
    })
    engine.dispatch(title('first'))
    engine.flush()
    runFrame()
    expect(seen).toEqual(['second', 'second'])
  })

  it('skips a listener that another one removes during the notification', () => {
    const engine = createEngine()
    const removed = vi.fn()
    engine.subscribe(() => unsubscribe())
    const unsubscribe = engine.subscribe(removed)
    engine.dispatch(title('1'))
    engine.flush()
    expect(removed).not.toHaveBeenCalled()
  })
})
