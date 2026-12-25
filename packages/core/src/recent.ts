import type { LayoutEngine, StackNode } from './types'
import { isShown } from './invariants'
import { observeLayout } from './events'
import { findIn, pathIn, stacksOf } from './surfaces'

export interface RecencyOptions {
  /** When the open tab of a stack is closed, the one used before it opens instead of its
   * neighbour. */
  reopenLast?: boolean
}

export interface Recency {
  /** The ids of all panels. Those that were active or focused last come first, those that never
   * were come last, in the order of the layout. */
  list(): string[]
  destroy(): void
}

const openTab = (stack: StackNode) => stack.children[stack.activeIndex]

/** Remembers in which order the panels of a layout are used, from now on. */
export function createRecency(engine: LayoutEngine, { reopenLast = false }: RecencyOptions = {}): Recency {
  // The last one is the newest.
  const used = new Set<string>()
  const use = (id: string | null | undefined): void => {
    if (!id) return
    used.delete(id)
    used.add(id)
  }

  const start = engine.getState()
  // From back to front, so that the first tabs of the layout come first here as well.
  for (const stack of stacksOf(start).reverse()) use(openTab(stack)?.id)
  use(start.focusedNodeId)

  function list(): string[] {
    const state = engine.getState()
    const all = stacksOf(state).flatMap((stack) => stack.children.map((c) => c.id))
    if (state.root?.type === 'panel') all.unshift(state.root.id)
    const open = new Set(all)
    return [...new Set([...[...used].reverse(), ...all])].filter((id) => open.has(id))
  }

  const stopObserving = observeLayout(engine, {
    panelRemoved: ({ panel }) => used.delete(panel.id),
    activePanelChanged: ({ panel }) => use(panel?.id),
    focusChanged: ({ nodeId }) => use(nodeId),
  })

  const stopIntercepting = reopenLast && engine.intercept((command, state) => {
    if (command.type !== 'removeNode') return
    const { nodeId } = command
    // A tab, or the tab group it is in.
    const leaves = (c: StackNode['children'][number] | undefined): boolean => c?.id === nodeId || (!!c?.groupId && c.groupId === nodeId)
    const stack = stacksOf(state).find((s) => leaves(openTab(s)))
    if (!stack || stack.children.some((c) => leaves(c) && c.closable === false)) return
    // Opening a tab behind the maximized stack would end maximizing.
    const { maximizedNodeId } = state
    if (maximizedNodeId && maximizedNodeId !== stack.id && pathIn(state, maximizedNodeId)[0] === pathIn(state, stack.id)[0]) return
    const next = list().find((id) => stack.children.some((c, i) => c.id === id && !leaves(c) && isShown(stack, i)))
    if (!next) return
    const before = openTab(stack)
    // In the same frame as the closing, so nobody sees the neighbour in between. Undo knows only
    // steps that change the layout, and this is none.
    engine.dispatch({ type: 'setActivePanel', stackId: stack.id, panelId: next })
    // Another rule may still refuse the closing. Not by id: the app may have opened another panel
    // with the same one.
    queueMicrotask(() => {
      if (findIn(engine.getState(), before.id) === before) engine.dispatch({ type: 'setActivePanel', stackId: stack.id, panelId: before.id })
    })
  })

  return {
    list,
    destroy() {
      stopObserving()
      if (stopIntercepting) stopIntercepting()
    },
  }
}
