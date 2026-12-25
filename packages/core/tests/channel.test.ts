import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFrameChannel } from '../src/channel'

// The test decides when a frame happens.
let frames: Map<number, () => void>
const runFrame = () => { const due = [...frames.values()]; frames.clear(); due.forEach((run) => run()) }

beforeEach(() => {
  vi.useFakeTimers()
  frames = new Map()
  let nextId = 1
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => { frames.set(nextId, run); return nextId++ })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('latest', () => {
  it('calls each listener once per frame with the last value of its key only', () => {
    const channel = createFrameChannel<number>()
    const a = vi.fn()
    const b = vi.fn()
    channel.subscribe('a', a)
    channel.subscribe('b', b)
    for (let i = 1; i <= 1000; i++) channel.push('a', i)
    expect(a).not.toHaveBeenCalled()
    expect(frames.size).toBe(1)
    runFrame()
    expect(a.mock.calls).toEqual([[1000]])
    expect(b).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(a).toHaveBeenCalledOnce()
  })

  it('gives a new listener the last known value with the next frame', () => {
    const channel = createFrameChannel<number | undefined>()
    const early = vi.fn()
    const late = vi.fn()
    channel.subscribe('a', early)
    channel.push('a', 1)
    channel.push('a', undefined)
    runFrame()
    channel.subscribe('a', late)
    expect(late).not.toHaveBeenCalled()
    runFrame()
    expect(late.mock.calls).toEqual([[undefined]])
    expect(early).toHaveBeenCalledOnce()
  })

  it('delivers the newest value once after resume, and nothing if there was no push', () => {
    const channel = createFrameChannel<number>()
    const listener = vi.fn()
    const subscription = channel.subscribe('a', listener)
    channel.push('a', 1)
    // Before the frame, so the value is still owed.
    subscription.pause()
    runFrame()
    channel.push('a', 2)
    channel.push('a', 3)
    runFrame()
    expect(listener).not.toHaveBeenCalled()
    subscription.resume()
    subscription.resume()
    runFrame()
    expect(listener.mock.calls).toEqual([[3]])
    subscription.pause()
    subscription.resume()
    expect(frames.size).toBe(0)
  })
})

describe('all', () => {
  it('delivers everything since the last delivery in order', () => {
    const channel = createFrameChannel<number>({ mode: 'all' })
    const listener = vi.fn()
    channel.subscribe('a', listener)
    channel.push('a', 1)
    channel.push('a', 2)
    runFrame()
    channel.push('a', 3)
    runFrame()
    // The first array is the listener's to keep, so 3 must not show up in it.
    expect(listener.mock.calls).toEqual([[[1, 2], 0], [[3], 0]])
  })

  it('drops the oldest beyond the limit and reports how many, once', () => {
    const channel = createFrameChannel<number>({ mode: 'all', limit: 3 })
    const listener = vi.fn()
    const subscription = channel.subscribe('a', listener)
    subscription.pause()
    for (let i = 1; i <= 100; i++) channel.push('a', i)
    expect(frames.size).toBe(0)
    subscription.resume()
    runFrame()
    channel.push('a', 101)
    runFrame()
    expect(listener.mock.calls).toEqual([[[98, 99, 100], 97], [[101], 0]])
  })

  it('keeps the backlog of a paused listener while another one takes its values', () => {
    const channel = createFrameChannel<number>({ mode: 'all', limit: 3 })
    const live = vi.fn()
    const hidden = vi.fn()
    channel.subscribe('a', live)
    const subscription = channel.subscribe('a', hidden)
    subscription.pause()
    for (const value of [1, 2, 3, 4]) {
      channel.push('a', value)
      runFrame()
    }
    subscription.resume()
    channel.push('a', 5)
    runFrame()
    expect(live.mock.calls.map(([values]) => values)).toEqual([[1], [2], [3], [4], [5]])
    expect(hidden.mock.calls).toEqual([[[3, 4, 5], 2]])
  })

  it('gives a new listener what nobody has received yet, and nothing older', () => {
    const channel = createFrameChannel<number>({ mode: 'all', limit: 2 })
    const first = vi.fn()
    const second = vi.fn()
    for (const value of [1, 2, 3]) channel.push('a', value)
    expect(frames.size).toBe(0)
    channel.subscribe('a', first)
    runFrame()
    channel.subscribe('a', second)
    expect(frames.size).toBe(0)
    channel.push('a', 4)
    runFrame()
    expect(first.mock.calls).toEqual([[[2, 3], 1], [[4], 0]])
    expect(second.mock.calls).toEqual([[[4], 0]])
  })

  it('does not keep delivered values in memory when a listener pushes on every delivery', async () => {
    vi.useRealTimers()
    // Not as literals, the package has no node types.
    const [v8, vm] = await Promise.all(['node:v8', 'node:vm'].map((name) => import(name)))
    v8.setFlagsFromString('--expose_gc')
    const channel = createFrameChannel<object>({ mode: 'all' })
    channel.subscribe('a', () => channel.push('a', {}))
    channel.subscribe('a', () => {})
    const delivered = Array.from({ length: 10 }, () => {
      const value = {}
      channel.push('a', value)
      channel.flush()
      return new WeakRef(value)
    })
    // A WeakRef holds its target until the task ends.
    await new Promise((resolve) => setTimeout(resolve))
    vm.runInNewContext('gc')()
    const kept = delivered.filter((ref) => ref.deref()).length
    // After the count: this also ends the timer for the last push.
    channel.destroy()
    // The last one may still be on the stack.
    expect(kept).toBeLessThan(2)
  })

  it('stays fast with many listeners on one key', () => {
    vi.useRealTimers()
    const channel = createFrameChannel<number>({ mode: 'all' })
    for (let i = 0; i < 5000; i++) channel.subscribe('a', () => {})
    // The best of several runs, so that a busy machine does not matter.
    const times = Array.from({ length: 5 }, () => {
      const start = performance.now()
      channel.push('a', 1)
      channel.flush()
      return performance.now() - start
    })
    expect(Math.min(...times)).toBeLessThan(40)
  })
})

describe('scheduling', () => {
  it('asks for no frame while nobody would receive anything', () => {
    const channel = createFrameChannel<number>()
    channel.push('a', 1)
    channel.subscribe('unknown', vi.fn())
    const subscription = channel.subscribe('b', vi.fn())
    subscription.pause()
    channel.push('b', 1)
    subscription.unsubscribe()
    subscription.resume()
    channel.push('b', 2)
    expect(frames.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('delivers after a short wait, and only once, when the frame does not come', () => {
    const channel = createFrameChannel<number>()
    const listener = vi.fn()
    channel.subscribe('a', listener)
    channel.push('a', 1)
    vi.advanceTimersByTime(1000)
    expect(listener).toHaveBeenCalledOnce()
    runFrame()
    expect(listener).toHaveBeenCalledOnce()
  })

  it('delivers after the task without a DOM, and a listener that always pushes does not block it', async () => {
    vi.unstubAllGlobals()
    expect(typeof requestAnimationFrame).toBe('undefined')
    const channel = createFrameChannel<number>()
    const seen: number[] = []
    channel.subscribe('a', (value) => {
      seen.push(value)
      // The bound only keeps a broken version from hanging the test.
      if (value < 50) channel.push('a', value + 1)
    })
    channel.push('a', 0)
    channel.push('a', 1)
    expect(seen).toEqual([])
    for (let i = 0; i < 100; i++) await Promise.resolve()
    expect(seen).toEqual([])
    vi.advanceTimersToNextTimer()
    expect(seen).toEqual([1])
    vi.advanceTimersToNextTimer()
    expect(seen).toEqual([1, 2])
    channel.destroy()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('during delivery', () => {
  it('keeps a push for the next frame, also for listeners that are still to come', () => {
    const channel = createFrameChannel<number>()
    const seen: string[] = []
    channel.subscribe('a', (value) => {
      seen.push(`first ${value}`)
      if (value > 1) return
      channel.push('a', 2)
      channel.push('b', 2)
      channel.flush()
    })
    channel.subscribe('a', (value) => { seen.push(`second ${value}`) })
    channel.subscribe('b', (value) => { seen.push(`b ${value}`) })
    channel.push('a', 1)
    channel.push('b', 1)
    runFrame()
    expect(seen).toEqual(['first 1', 'second 1', 'b 1'])
    runFrame()
    expect(seen.slice(3)).toEqual(['first 2', 'second 2', 'b 2'])
    expect(frames.size).toBe(0)
  })

  it('goes on after a listener that throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const channel = createFrameChannel<number>()
    const listener = vi.fn()
    channel.subscribe('a', () => { throw new Error('broken') })
    channel.subscribe('a', listener)
    channel.push('a', 1)
    runFrame()
    channel.push('a', 2)
    runFrame()
    expect(listener.mock.calls).toEqual([[1], [2]])
    expect(error).toHaveBeenCalledTimes(2)
  })

  it('skips a listener that was paused or removed just now, without losing the backlog', () => {
    const channel = createFrameChannel<number>({ mode: 'all' })
    const paused = vi.fn()
    const removed = vi.fn()
    const own = channel.subscribe('a', () => {
      own.unsubscribe()
      pausedSubscription.pause()
      removedSubscription.unsubscribe()
      channel.push('a', 2)
    })
    const pausedSubscription = channel.subscribe('a', paused)
    const removedSubscription = channel.subscribe('a', removed)
    channel.push('a', 1)
    runFrame()
    expect(paused).not.toHaveBeenCalled()
    pausedSubscription.resume()
    runFrame()
    expect(paused.mock.calls).toEqual([[[1, 2], 0]])
    expect(removed).not.toHaveBeenCalled()
  })

  it('keeps what the only listener could not take for the next one', () => {
    const channel = createFrameChannel<number>({ mode: 'all' })
    const next = vi.fn()
    channel.subscribe('a', () => subscription.unsubscribe())
    const subscription = channel.subscribe('b', vi.fn())
    channel.push('a', 1)
    channel.push('b', 1)
    runFrame()
    channel.subscribe('b', next)
    runFrame()
    expect(next.mock.calls).toEqual([[[1], 0]])
  })

  it('serves a listener added by a listener with the next frame', () => {
    const channel = createFrameChannel<number>()
    let calls = 0
    // Each one adds another: must be one per frame, not a loop.
    const add = () => { channel.subscribe('a', () => { if (++calls < 50) add() }) }
    add()
    channel.push('a', 1)
    runFrame()
    expect(calls).toBe(1)
    runFrame()
    expect(calls).toBe(2)
  })
})

describe('flush and destroy', () => {
  it('flush delivers at once and only once', () => {
    const channel = createFrameChannel<number>()
    const listener = vi.fn()
    channel.subscribe('a', listener)
    channel.push('a', 1)
    channel.flush()
    expect(listener).toHaveBeenCalledOnce()
    expect(frames.size).toBe(0)
    channel.flush()
    vi.runAllTimers()
    expect(listener).toHaveBeenCalledOnce()
  })

  it('destroy ends everything, even in the middle of a delivery', () => {
    const channel = createFrameChannel<number>()
    const listener = vi.fn()
    channel.subscribe('a', () => channel.destroy())
    const subscription = channel.subscribe('a', listener)
    channel.push('a', 1)
    runFrame()
    channel.push('a', 2)
    subscription.pause()
    subscription.resume()
    channel.subscribe('a', listener)
    channel.flush()
    expect(listener).not.toHaveBeenCalled()
    expect(frames.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
