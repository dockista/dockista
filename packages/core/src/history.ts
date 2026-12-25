import type { LayoutCommand, LayoutEngine, LayoutState, Unsubscribe } from './types'
import { applyCommand } from './commands'
import { isShown } from './invariants'
import { collectIds, removeNode } from './tree'
import { findIn, mapRoots, rootsOf } from './surfaces'

export interface HistoryOptions {
  /** Steps that can be undone. The oldest one drops out. Default 50. */
  depth?: number
  /** Resizing the same row or column again within this time continues the last step, so a
   * splitter drag is one step. In ms, default 400. */
  coalesceMs?: number
  /** Only what the user does is a step. What the application dispatches is treated as in
   * `skip`. Default false. */
  userOnly?: boolean
}

export interface LayoutHistory {
  /** Goes back one step. False if there is none. */
  undo(): boolean
  /** Repeats the step undone last. False if there is none. */
  redo(): boolean
  /** Forgets all steps, for example after the app has built its start layout. */
  clear(): void
  /** What `fn` dispatches is not a step, and undoing an earlier step does not take it back:
   * it is applied to the older layouts, too. Where that is impossible, for example because its
   * target did not exist yet, it is missing after going back that far. A panel it adds needs
   * an `id`, or each of these layouts gets another panel. The same goes for ids the engine
   * generates, such as that of a new window: in the older layouts they are others. */
  skip(fn: () => void): void
  readonly canUndo: boolean
  readonly canRedo: boolean
  /** Called after every change of `canUndo` or `canRedo`. */
  subscribe(listener: () => void): Unsubscribe
  destroy(): void
}

// Only these make a step. Switching tabs, focus, titles and panel state are not layout
// changes, and undoing them would surprise more than it helps.
const STEPS: ReadonlySet<LayoutCommand['type']> = new Set([
  'addPanel', 'removeNode', 'insertNode', 'moveNode', 'resizeNode', 'splitNode', 'maximize', 'restore',
  'floatNode', 'setFloatingBounds', 'dockNode', 'moveToEdge', 'setEdge', 'updatePanel', 'updateStack',
  'groupPanels', 'distributeSizes',
])
// Nor are these fields, and a counter in a badge would soon push out every real step.
const CONTENT: ReadonlySet<string> = new Set(['title', 'icon', 'badge', 'open'])

function isStep(command: LayoutCommand, before: LayoutState): boolean {
  if (command.type === 'setActivePanel') {
    // This one puts a tab back that was hidden or folded away, which is more than a switch.
    const stack = findIn(before, command.stackId)
    return stack?.type === 'stack' && stack.children.some((c, i) => c.id === command.panelId && !isShown(stack, i))
  }
  return STEPS.has(command.type) && !('patch' in command && Object.keys(command.patch).every((key) => CONTENT.has(key)))
}

/**
 * Undo and redo for layout changes. Records what is dispatched from now on; commands that
 * arrive in the same frame are one step. Loading a layout starts over.
 */
export function createHistory(engine: LayoutEngine, options: HistoryOptions = {}): LayoutHistory {
  const depth = Math.max(1, options.depth ?? 50)
  const coalesceMs = options.coalesceMs ?? 400
  const listeners = new Set<() => void>()
  // States are immutable and share everything that did not change, so keeping whole states
  // costs little more than a list of changes and cannot drift from the engine.
  let past: LayoutState[] = []
  let future: LayoutState[] = []
  let last = engine.getState()
  // The row, column or floating group the newest step resized or moved, and when.
  let resizing: { nodeId: string; at: number } | null = null
  // Panels that live elsewhere now, for example in another window. Older states still
  // contain them, and bringing them back would show the same panel twice.
  const away = new Set<string>()
  const skipped = new WeakSet<LayoutCommand>()

  function notifyIfNot(before: string): void {
    if (before === flags()) return
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch (err) {
        console.error('[dockista] history subscriber threw:', err)
      }
    }
  }
  const flags = (): string => `${past.length > 0}${future.length > 0}`

  function record(state: LayoutState, commands: readonly LayoutCommand[]): void {
    const before = last
    last = state
    // Our own command: undo() and redo() have already moved the steps.
    if (commands.some((c) => c.type === 'restoreLayout')) return
    const flagsBefore = flags()
    trackAway(before, state, commands)
    if (options.userOnly) for (const c of commands) if (!c.origin && isStep(c, before)) skipped.add(c)
    const steps = commands.filter((c) => !skipped.has(c) && isStep(c, before))
    if (commands.some((c) => c.type === 'loadLayout')) {
      past = []
      future = []
      resizing = null
    } else if (steps.length > 0) {
      const now = Date.now()
      const resized = onlyResized(steps)
      const continues = resized !== null && resizing?.nodeId === resized && now - resizing.at <= coalesceMs
      if (!continues) {
        past.push(before)
        if (past.length > depth) past.shift()
      }
      future = []
      resizing = resized === null ? null : { nodeId: resized, at: now }
    }
    // Something that comes back, for example from another window, takes several commands. In a
    // layout that still has it, the first one fails, and the others must not change it either.
    const isReturn = commands.some((command) => command.type === 'insertNode' && skipped.has(command))
    const replay = commands.filter((command) => skipped.delete(command) || (isReturn && command.type === 'detachNode'))
    if (replay.length > 0) {
      const apply = (older: LayoutState): LayoutState => (isReturn ? applyAll(older, replay) : replay.reduce(applyTo, older))
      past = past.map(apply)
      future = future.map(apply)
    }
    notifyIfNot(flagsBefore)
  }

  function applyAll(state: LayoutState, commands: readonly LayoutCommand[]): LayoutState {
    try {
      return commands.reduce(applyCommand, state)
    } catch {
      return state
    }
  }

  function applyTo(state: LayoutState, command: LayoutCommand): LayoutState {
    try {
      return applyCommand(state, command)
    } catch {
      return state // It adds a panel that is still open in this one.
    }
  }

  function trackAway(before: LayoutState, state: LayoutState, commands: readonly LayoutCommand[]): void {
    for (const command of commands) {
      if (command.type !== 'detachNode') continue
      const node = findIn(before, command.nodeId)
      if (node) for (const id of collectIds(node)) away.add(id)
    }
    // Back again, no matter which command brought it.
    if (away.size > 0) for (const root of rootsOf(state)) for (const id of collectIds(root)) away.delete(id)
  }

  function withoutAway(state: LayoutState): LayoutState {
    let next = state
    for (const id of away) next = mapRoots(next, (root) => removeNode(root, id))
    return next
  }

  function step(from: LayoutState[], to: LayoutState[]): boolean {
    // Commands of this frame are not recorded yet, and undo has to start with them.
    engine.flush()
    const flagsBefore = flags()
    const before = engine.getState()
    let command: LayoutCommand | null = null
    // A step may have nothing left to change, for example if all it did was add a panel
    // that lives in another window now. Skip it, or the shortcut would seem broken.
    while (!command && from.length > 0) {
      const candidate: LayoutCommand = { type: 'restoreLayout', state: withoutAway(from[from.length - 1]) }
      if (applyCommand(before, candidate) !== before) command = candidate
      else from.pop()
    }
    if (command) engine.dispatch(command)
    // An interceptor may have refused it. Then the step stays.
    const moved = engine.getState() !== before
    if (moved) {
      from.pop()
      to.push(before)
    }
    resizing = null
    engine.flush()
    notifyIfNot(flagsBefore)
    return moved
  }

  const unsubscribe = engine.subscribe(record)

  return {
    undo: () => step(past, future),
    redo: () => step(future, past),
    clear() {
      engine.flush()
      const flagsBefore = flags()
      past = []
      future = []
      resizing = null
      notifyIfNot(flagsBefore)
    },
    skip(fn) {
      // As the last interceptor it sees the commands as they will be applied. Marking them also
      // works inside a transaction or a listener, where they are delivered later.
      const stop = engine.intercept((command) => { skipped.add(command) })
      try {
        fn()
      } finally {
        stop()
      }
    },
    get canUndo() { return past.length > 0 },
    get canRedo() { return future.length > 0 },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    destroy() {
      unsubscribe()
      listeners.clear()
      past = []
      future = []
    },
  }
}

/** The node id if the steps do nothing but resize or move one row, column or group. */
function onlyResized(steps: readonly LayoutCommand[]): string | null {
  let id: string | null = null
  for (const command of steps) {
    const target =
      command.type === 'resizeNode' ? command.nodeId
      : command.type === 'setFloatingBounds' ? command.groupId
      : command.type === 'setEdge' ? command.edge
      : null
    if (target === null || (id !== null && id !== target)) return null
    id = target
  }
  return id
}
