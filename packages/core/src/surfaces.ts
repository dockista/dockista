import type { EdgeArea, EdgeName, LayoutNode, LayoutState, StackNode } from './types'
import { findNode, generateId, getParent, getPath } from './tree'

// A layout has several trees: the main one, one per floating group, and one stack per edge.
// The command handlers only know `state.root`. This file picks the tree a command is meant
// for, lets the handler work on it as if it were the main one, and puts the result back.

export const EDGES: readonly EdgeName[] = ['left', 'right', 'top', 'bottom']

export type Surface = 'main' | 'floating' | 'edge'

/** All trees, from back to front. */
export function rootsOf(state: LayoutState): LayoutNode[] {
  const roots: LayoutNode[] = state.root ? [state.root] : []
  for (const name of EDGES) {
    const area = state.edges[name]
    if (area) roots.push(area.stack)
  }
  for (const group of state.floating) roots.push(group.root)
  return roots
}

const treeWith = (state: LayoutState, id: string): LayoutNode | undefined =>
  rootsOf(state).find((root) => findNode(root, id))

export function findIn(state: LayoutState, id: string): LayoutNode | undefined {
  for (const root of rootsOf(state)) {
    const node = findNode(root, id)
    if (node) return node
  }
  return undefined
}

export function stacksOf(state: LayoutState): StackNode[] {
  const stacks: StackNode[] = []
  const collect = (node: LayoutNode): void => {
    if (node.type === 'stack') stacks.push(node)
    else if (node.type !== 'panel') node.children.forEach(collect)
  }
  rootsOf(state).forEach(collect)
  return stacks
}

export function parentIn(state: LayoutState, id: string): LayoutNode | null {
  const tree = treeWith(state, id)
  return tree ? getParent(tree, id) : null
}

export function pathIn(state: LayoutState, id: string): string[] {
  const tree = treeWith(state, id)
  return tree ? getPath(tree, id) : []
}

export function edgeOf(state: LayoutState, stackId: string): EdgeName | undefined {
  return EDGES.find((name) => state.edges[name]?.stack.id === stackId)
}

/** Runs `fn` on every tree. Null removes the tree, and with it its floating group or edge.
 * What did not change keeps its identity. */
export function mapRoots(
  state: LayoutState,
  fn: (root: LayoutNode, surface: Surface) => LayoutNode | null,
): LayoutState {
  const root = state.root && fn(state.root, 'main')

  const groups = state.floating.flatMap((group) => {
    const next = fn(group.root, 'floating')
    return next ? [next === group.root ? group : { ...group, root: next }] : []
  })
  const floating =
    groups.length === state.floating.length && groups.every((g, i) => g === state.floating[i])
      ? state.floating
      : groups

  let edges = state.edges
  for (const name of EDGES) {
    const area = state.edges[name]
    if (!area) continue
    const next = fn(area.stack, 'edge')
    // An edge holds one stack, nothing else.
    if (next === area.stack || (next && next.type !== 'stack')) continue
    edges = { ...edges, [name]: withStack(area, next) }
    if (!edges[name]) delete (edges as Partial<Record<EdgeName, EdgeArea>>)[name]
  }

  return root === state.root && floating === state.floating && edges === state.edges
    ? state
    : { ...state, root, floating, edges }
}

function withStack(area: EdgeArea, next: StackNode | null): EdgeArea | undefined {
  if (next) return { ...area, stack: next }
  // The whole stack was taken out. An edge that is meant to stay gets a new empty one.
  if (!area.stack.keepEmpty) return undefined
  return { ...area, stack: { ...area.stack, id: generateId(), children: [], activeIndex: 0, groups: undefined } }
}

/** Runs a handler on the tree that contains `id`, or on the main tree if none does. */
export function inTreeOf(
  state: LayoutState,
  id: string,
  handler: (state: LayoutState) => LayoutState,
): LayoutState {
  const tree = treeWith(state, id)
  if (!tree || tree === state.root) return handler(state)
  // The handler may end maximizing, but only if the maximized stack is in this tree. A stack
  // that is maximized in the main tree does not cover floating groups.
  const { maximizedNodeId } = state
  const isHere = maximizedNodeId !== null && findNode(tree, maximizedNodeId)
  const local = { ...state, root: tree, maximizedNodeId: isHere ? maximizedNodeId : null }
  const result = handler(local)
  if (result === local) return state
  return mapRoots(
    { ...result, root: state.root, maximizedNodeId: isHere ? result.maximizedNodeId : maximizedNodeId },
    (root) => (root === tree ? result.root : root),
  )
}
