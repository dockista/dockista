import type { CommandInterceptor, LayoutConfig, LayoutCommand, LayoutEngine, LayoutState, LayoutNode, Unsubscribe } from './types'
import { deserialize } from './serialization'
import { applyCommand } from './commands'
import { generateId } from './tree'
import { findIn, parentIn, pathIn } from './surfaces'

const FRAME_TIMEOUT_MS = 250

export function createLayoutEngine(initialConfig?: LayoutConfig): LayoutEngine {
  let state: LayoutState = deserialize(initialConfig ?? {})
  const listeners = new Set<(state: LayoutState, commands: readonly LayoutCommand[]) => void>()
  const instanceId = generateId()

  // RAF batching: coalesce multiple dispatches into one notification per frame.
  // pendingCommands accumulates every command dispatched since the last flush so
  // subscribers see the full batch.
  let pendingCommands: LayoutCommand[] = []
  // Cancels the scheduled flush. Null when none is scheduled.
  let cancelFlush: (() => void) | null = null
  let flushing = false
  let openTransactions = 0
  const interceptors = new Set<CommandInterceptor>()
  let destroyed = false

  function flush(): void {
    // A flush inside a flush would show later listeners the new batch before the old one, and
    // one inside a transaction would tell them of changes that may still be taken back.
    if (flushing || openTransactions > 0) return
    cancelFlush?.()
    cancelFlush = null
    if (pendingCommands.length === 0) return
    const commands = pendingCommands
    pendingCommands = []
    // A listener may dispatch. The others still get the state that belongs to `commands`;
    // the new command reaches everyone with the next flush.
    const snapshot = state
    flushing = true
    // A copy, because the set would also reach a listener that joins during this loop. That
    // one may have read a newer state already and would take `snapshot` for a revert.
    for (const listener of [...listeners]) {
      if (!listeners.has(listener)) continue
      // one throwing subscriber must not prevent the others from being notified.
      try {
        listener(snapshot, commands)
      } catch (err) {
        console.error('[dockista] engine subscriber threw:', err)
      }
    }
    flushing = false
  }

  function scheduleFlush(command: LayoutCommand): void {
    pendingCommands.push(command)
    if (cancelFlush) return
    // Browsers stop requestAnimationFrame while the page is hidden. Waiting for it would
    // starve listeners such as autosave and keep every command in memory. A command from a
    // listener waits for the timer below: one that dispatches on every call would
    // otherwise never let the task end.
    const hidden = typeof document !== 'undefined' && document.hidden
    if (typeof requestAnimationFrame !== 'function' || (hidden && !flushing)) {
      let cancelled = false
      cancelFlush = () => { cancelled = true }
      queueMicrotask(() => { if (!cancelled) flush() })
      return
    }
    const frame = requestAnimationFrame(flush)
    // For a frame that never comes: the page is hidden by now, or it is an iframe outside
    // the visible area.
    const timer = setTimeout(flush, FRAME_TIMEOUT_MS)
    cancelFlush = () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }

  function askInterceptors(command: LayoutCommand): LayoutCommand | null {
    let current = command
    for (const interceptor of interceptors) {
      try {
        const answer = interceptor(current, state)
        if (answer === false) return null
        if (typeof answer === 'object') current = current.origin ? { origin: current.origin, ...answer } : answer
      } catch (err) {
        // A rule that cannot decide must not let through what it was meant to stop.
        console.error('[dockista] command interceptor threw:', err)
        return null
      }
    }
    return current
  }

  return {
    instanceId,

    dispatch(command: LayoutCommand): void {
      if (destroyed) return
      const allowed = askInterceptors(command)
      if (!allowed) return
      const next = applyCommand(state, allowed)
      if (next === state) return
      state = next
      scheduleFlush(allowed)
    },

    intercept(interceptor: CommandInterceptor): Unsubscribe {
      interceptors.add(interceptor)
      return () => { interceptors.delete(interceptor) }
    },

    transaction(fn: () => void): void {
      flush()
      const before = state
      const pendingBefore = pendingCommands.length
      openTransactions++
      try {
        fn()
      } catch (err) {
        // Listeners have not heard of any of it, so taking it back is enough.
        state = before
        pendingCommands.length = pendingBefore
        throw err
      } finally {
        openTransactions--
      }
      flush()
    },

    flush,

    getState(): LayoutState {
      return state
    },

    subscribe(listener: (state: LayoutState, commands: readonly LayoutCommand[]) => void): Unsubscribe {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },

    // cancel the pending flush (if any) and clear listeners so a dispatch queued
    // before destroy never delivers, and nothing leaks once the engine is torn down.
    destroy(): void {
      destroyed = true
      cancelFlush?.()
      cancelFlush = null
      pendingCommands = []
      listeners.clear()
      interceptors.clear()
    },

    findNode(id: string): LayoutNode | undefined {
      return findIn(state, id)
    },

    getParent(id: string): LayoutNode | null {
      return parentIn(state, id)
    },

    getPath(id: string): string[] {
      return pathIn(state, id)
    },
  }
}
