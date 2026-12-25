export interface FrameChannelOptions {
  /** 'latest' (default): listeners get the last value. 'all': they get every value. */
  mode?: 'latest' | 'all'
  /** 'all' only: values kept per key while nobody can take them, default 1000 */
  limit?: number
}

export interface FrameSubscription {
  /** Nothing is delivered until `resume()`, for example while the panel is hidden. */
  pause(): void
  resume(): void
  unsubscribe(): void
}

export interface FrameChannel<T, Listener = (value: T) => void> {
  push(key: string, value: T): void
  /** What is already there comes with the next frame: the last known value, or with 'all' the
   * values nobody has received yet. */
  subscribe(key: string, listener: Listener): FrameSubscription
  /** Delivers now instead of with the next frame. Does nothing when called from a listener. */
  flush(): void
  destroy(): void
}

interface Subscriber<T> {
  listener: (value: T | readonly T[], dropped?: number) => void
  active: boolean
  /** The `total` of the topic when it was last served. */
  seen: number
}

interface Topic<T> {
  /** The newest values, one log for all subscribers. Each reads its share from the end. */
  values: T[]
  /** Pushes so far, and how many of them at least one subscriber has received. */
  total: number
  taken: number
  subscribers: Set<Subscriber<T>>
  activeCount: number
}

const FRAME_TIMEOUT_MS = 250

/**
 * Carries fast data such as ticks past the layout engine. Push as often as you like, a listener
 * is called at most once per frame, or by a slower timer while the page is hidden.
 */
export function createFrameChannel<T>(options?: { mode?: 'latest' }): FrameChannel<T>
/** `dropped` is how many values are missing before the first one because of `limit`. */
export function createFrameChannel<T>(options: {
  mode: 'all'
  limit?: number
}): FrameChannel<T, (values: readonly T[], dropped: number) => void>
export function createFrameChannel<T>(
  options: FrameChannelOptions = {},
): FrameChannel<T, Subscriber<T>['listener']> {
  const all = options.mode === 'all'
  const limit = all ? Math.max(1, options.limit ?? 1000) : 1
  const topics = new Map<string, Topic<T>>()
  // Topics with news for an active subscriber.
  const due = new Set<Topic<T>>()
  // Cancels the scheduled flush. Null when none is scheduled.
  let cancelFlush: (() => void) | null = null
  let flushing = false
  let destroyed = false

  function topicOf(key: string): Topic<T> {
    let topic = topics.get(key)
    if (!topic) {
      topic = { values: [], total: 0, taken: 0, subscribers: new Set(), activeCount: 0 }
      topics.set(key, topic)
    }
    return topic
  }

  function schedule(topic: Topic<T>): void {
    if (destroyed) return
    due.add(topic)
    if (cancelFlush) return
    const hasFrames = typeof requestAnimationFrame === 'function'
    const frame = hasFrames ? requestAnimationFrame(flush) : 0
    // For a frame that never comes, because the page is hidden or there is none.
    const timer = setTimeout(flush, hasFrames ? FRAME_TIMEOUT_MS : 0)
    cancelFlush = () => {
      if (hasFrames) cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }

  function flush(): void {
    if (flushing) return
    cancelFlush?.()
    cancelFlush = null
    // Collected before the first call: what listeners push or subscribe waits for the next frame.
    const calls: (() => void)[] = []
    for (const topic of due) {
      const { total, subscribers } = topic
      for (const subscriber of subscribers) {
        if (!subscriber.active || subscriber.seen === total) continue
        const values = topic.values.slice(-Math.min(limit, total - subscriber.seen))
        calls.push(() => {
          // An earlier listener may have paused or removed this one.
          if (destroyed || !subscriber.active) return
          const dropped = total - subscriber.seen - values.length
          subscriber.seen = topic.taken = total
          if (all) subscriber.listener(values, dropped)
          else subscriber.listener(values[0])
        })
      }
      // Do not keep in memory what everyone has by then.
      if (all) calls.push(() => {
        let oldest = topic.taken
        for (const { seen } of subscribers) oldest = Math.min(oldest, seen)
        topic.values.splice(0, topic.values.length - (topic.total - oldest))
      })
    }
    due.clear()
    flushing = true
    for (const call of calls) {
      try {
        call()
      } catch (err) {
        console.error('[dockista] channel subscriber threw:', err)
      }
    }
    flushing = false
  }

  return {
    push(key, value) {
      if (destroyed) return
      const topic = topicOf(key)
      topic.total++
      topic.values[all ? topic.values.length : 0] = value
      // Not on every push, moving the whole log each time would be slow.
      if (topic.values.length >= 2 * limit) topic.values.splice(0, limit)
      if (topic.activeCount > 0) schedule(topic)
    },
    subscribe(key, listener) {
      const topic = topicOf(key)
      const subscriber: Subscriber<T> = { listener, active: false, seen: all ? topic.taken : 0 }
      topic.subscribers.add(subscriber)
      function setActive(active: boolean): void {
        if (subscriber.active === active || !topic.subscribers.has(subscriber)) return
        subscriber.active = active
        topic.activeCount += active ? 1 : -1
        if (active && subscriber.seen < topic.total) schedule(topic)
      }
      setActive(true)
      return {
        pause: () => setActive(false),
        resume: () => setActive(true),
        unsubscribe() {
          setActive(false)
          topic.subscribers.delete(subscriber)
        },
      }
    },
    flush,
    destroy() {
      destroyed = true
      cancelFlush?.()
      topics.clear()
      due.clear()
    },
  }
}
