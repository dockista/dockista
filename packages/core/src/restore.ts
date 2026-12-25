import type { LayoutNode, LayoutState, PanelNode, StackNode } from './types'
import { mapRoots, rootsOf } from './surfaces'
import { shallowEqual } from './tree'

/**
 * `target` is an earlier (or later) state of the same engine. The result has the layout of
 * `target` with the content of `current`: a panel that is still open keeps its title and its
 * state, and a stack that has the same tabs in both keeps the tab that is open now. Undoing a
 * move must not throw away what the user typed since, nor switch tabs elsewhere on the screen.
 * Whatever is equal keeps its identity, so a renderer only touches what really changed.
 */
export function restoreLayout(current: LayoutState, target: LayoutState): LayoutState {
  if (target === current) return current
  const nodes = new Map<string, LayoutNode>()
  const index = (node: LayoutNode): void => {
    nodes.set(node.id, node)
    if ('children' in node) for (const child of node.children) index(child)
  }
  rootsOf(current).forEach(index)

  const merge = (node: LayoutNode): LayoutNode => {
    const now = nodes.get(node.id)
    if (node.type === 'panel') return now?.type === 'panel' ? withContentOf(now, node) : node
    const children = (node.children as readonly LayoutNode[]).map(merge)
    const sameChildren =
      now !== undefined && 'children' in now &&
      now.children.length === children.length &&
      children.every((child, i) => child === now.children[i])
    if (node.type === 'stack') {
      const next: StackNode = { ...node, children: children as PanelNode[] }
      if (!sameChildren || now?.type !== 'stack') return next
      const kept: StackNode = { ...next, children: now.children, activeIndex: now.activeIndex, open: now.open }
      return shallowEqual(kept, now) ? now : kept
    }
    if (sameChildren && now?.type === node.type && sameTracks(node, now)) return now
    return { ...node, children }
  }

  const next: LayoutState = {
    ...mapRoots(target, merge),
    // Undo is not a focus command. If the focused panel is gone, the engine drops the id.
    focusedNodeId: current.focusedNodeId ?? target.focusedNodeId,
  }
  const keys = Object.keys(next) as (keyof LayoutState)[]
  return keys.every((key) => next[key] === current[key]) ? current : next
}

/** `panel` as it is in the layout to restore, with the content it has now. */
function withContentOf(now: PanelNode, panel: PanelNode): PanelNode {
  const { title, panelState, icon, badge } = now
  const next: PanelNode = { ...panel, title, panelState, icon, badge }
  return shallowEqual(next, now) ? now : next
}

type Tracks = Extract<LayoutNode, { type: 'row' | 'column' }>

function sameTracks(a: Tracks, b: LayoutNode): boolean {
  if (b.type !== 'row' && b.type !== 'column') return false
  return a.sizes.every((size, i) =>
    size === b.sizes[i] &&
    (a.units?.[i] ?? 'fr') === (b.units?.[i] ?? 'fr') &&
    (a.minSizes?.[i] ?? 0) === (b.minSizes?.[i] ?? 0) &&
    (a.maxSizes?.[i] ?? 0) === (b.maxSizes?.[i] ?? 0))
}
