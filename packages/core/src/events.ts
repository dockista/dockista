import type { LayoutEngine, LayoutState, PanelNode, StackNode, Unsubscribe } from './types'
import { stacksOf } from './surfaces'

/** `stackId` is null for a panel that is the root itself. */
export interface LayoutEvents {
  panelAdded: { panel: PanelNode; stackId: string | null }
  /** `panel` is as it was after the last flush, without changes made right before it closed. */
  panelRemoved: { panel: PanelNode; stackId: string | null }
  /** Now in another stack, or at another place among the tabs that stayed. Not reported for
   * tabs that only shift because of others. */
  panelMoved: { panel: PanelNode; from: string | null; to: string | null; index: number }
  /** Another title, state or flag. */
  panelChanged: { panel: PanelNode; previous: PanelNode }
  /** Null stands for a stack that is empty, new or gone. */
  activePanelChanged: { stackId: string; panel: PanelNode | null; previous: PanelNode | null }
  focusChanged: { nodeId: string | null; previous: string | null }
  maximizedChanged: { stackId: string | null; previous: string | null }
  /** Always the last one. Something `serialize()` saves has changed, other than the title
   * and the state of a panel (see `panelChanged`) and the focus. */
  layoutChanged: {
    state: LayoutState
    previous: LayoutState
    /** 'user' if any of it was done by the user and not by the application. */
    origin?: 'user'
  }
}

export type LayoutEventHandlers = { [K in keyof LayoutEvents]?: (event: LayoutEvents[K]) => void }

type Stacks = Map<string | null, Pick<StackNode, 'children' | 'activeIndex'>>
interface Place { panel: PanelNode; stackId: string | null; index: number }

/**
 * Reports what changed from now on, whichever command caused it. Compares once per flush,
 * so commands that cancel each other out are not reported.
 */
export function observeLayout(engine: LayoutEngine, handlers: LayoutEventHandlers): Unsubscribe {
  let last = engine.getState()

  function emit<K extends keyof LayoutEvents>(name: K, event: LayoutEvents[K]): void {
    try {
      handlers[name]?.(event)
    } catch (err) {
      console.error(`[dockista] ${name} handler threw:`, err)
    }
  }

  const unsubscribe = engine.subscribe((state, commands) => {
    const previous = last
    last = state
    const before = stacksById(previous)
    const after = stacksById(state)
    const old = placesIn(before, after)
    const now = placesIn(after, before)
    for (const [id, { panel, stackId }] of old) {
      if (!now.has(id)) emit('panelRemoved', { panel, stackId })
    }
    for (const [id, { panel, stackId }] of now) {
      if (!old.has(id)) emit('panelAdded', { panel, stackId })
    }
    const taken = new Set(commands.flatMap((c) =>
      c.type === 'moveNode' ? c.sourceId
        : c.type === 'removeNode' || c.type === 'detachNode' || c.type === 'moveToEdge' ? c.nodeId
          : []))
    // By itself, with its tab group, or because it was pinned or grouped.
    const wasTaken = ({ panel: { id, pinned, groupId } }: Place): boolean => {
      const { panel } = now.get(id)!
      return taken.has(id) || taken.has(groupId ?? id) ||
        panel.pinned !== pinned || panel.groupId !== groupId
    }
    for (const [to, stack] of after) {
      if (before.get(to) === stack) continue
      const places = stack.children.flatMap((c) => old.get(c.id) ?? [])
      const kept = inOrder(places.filter((p) => p.stackId === to), wasTaken)
      stack.children.forEach((panel, index) => {
        const place = old.get(panel.id)
        if (place && !kept.has(place)) emit('panelMoved', { panel, from: place.stackId, to, index })
      })
    }
    for (const [id, { panel }] of now) {
      const was = old.get(id)?.panel
      if (was && !same(was, panel)) emit('panelChanged', { panel, previous: was })
    }
    for (const stackId of new Set([...before.keys(), ...after.keys()])) {
      const from = before.get(stackId)
      const to = after.get(stackId)
      if (stackId === null || from === to) continue
      const was = from?.children[from.activeIndex] ?? null
      const panel = to?.children[to.activeIndex] ?? null
      if (was?.id !== panel?.id) emit('activePanelChanged', { stackId, panel, previous: was })
    }
    const { maximizedNodeId: stackId, focusedNodeId: nodeId } = state
    const { maximizedNodeId: maximized, focusedNodeId: focused } = previous
    if (stackId !== maximized) emit('maximizedChanged', { stackId, previous: maximized })
    if (nodeId !== focused) emit('focusChanged', { nodeId, previous: focused })
    if (!same(previous, state, true)) {
      emit('layoutChanged', { state, previous, ...(commands.some((c) => c.origin) ? { origin: 'user' } : {}) })
    }
  })

  return () => {
    // The rest of a running flush must not arrive either.
    handlers = {}
    unsubscribe()
  }
}

/** Every stack of the layout, without looking at the panels. */
function stacksById(state: LayoutState): Stacks {
  const stacks: Stacks = new Map(stacksOf(state).map((stack) => [stack.id, stack]))
  // Floating groups and edges always have a stack, only the main tree can be a bare panel.
  if (state.root?.type === 'panel') stacks.set(null, { children: [state.root], activeIndex: 0 })
  return stacks
}

/** The panels by id, except those in stacks that `other` shares: nothing happened there. */
function placesIn(stacks: Stacks, other: Stacks): Map<string, Place> {
  const places = new Map<string, Place>()
  for (const [stackId, stack] of stacks) {
    if (other.get(stackId) === stack) continue
    stack.children.forEach((panel, index) => places.set(panel.id, { panel, stackId, index }))
  }
  return places
}

/** `places` are the old places of tabs in their new order. Returns the longest selection that
 * is still in the old order; the others have moved. If that leaves a choice (two neighbours
 * swapped), the ones that moved are those a command took from their place. */
function inOrder(places: Place[], wasTaken: (place: Place) => boolean): ReadonlySet<Place> {
  // The search is quadratic, and most changes to a stack do not reorder it.
  if (places.every((p, i) => !i || places[i - 1].index < p.index)) return new Set(places)
  interface Chain { place?: Place; score: number; rest?: Chain }
  const chains: Chain[] = [{ score: 0 }]
  const longest = (index: number): Chain =>
    chains.reduce((a, b) => (b.score > a.score && b.place!.index < index ? b : a))
  for (const place of places) {
    const rest = longest(place.index)
    // One more tab always outweighs any number of taken ones.
    const score = rest.score + places.length + (wasTaken(place) ? 0 : 1)
    chains.push({ place, rest, score })
  }
  const kept = new Set<Place>()
  for (let c = longest(Infinity); c.rest; c = c.rest) kept.add(c.place!)
  return kept
}

/** Deep equality of JSON data. What both sides share is not visited. With `layoutOnly` the
 * title and state of a panel and the focus may differ. */
function same(a: unknown, b: unknown, layoutOnly = false): boolean {
  if (a === b) return true
  const kind = {}.toString.call(a)
  // Anything else, such as a Date, has no keys that could show a difference.
  if (kind !== {}.toString.call(b) || !/(Object|Array)]$/.test(kind)) return false
  const [x, y] = [a, b] as Record<string, unknown>[]
  const ignored = x.type === 'panel' ? ['title', 'panelState'] : ['focusedNodeId']
  return Object.keys({ ...x, ...y }).every((k) =>
    (layoutOnly && ignored.includes(k)) || same(x[k], y[k], layoutOnly))
}
