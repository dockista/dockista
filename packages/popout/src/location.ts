import type {
  LayoutCommand, LayoutConfig, LayoutNode, LayoutNodeConfig, LayoutState, RowNode, ColumnNode, SizeSpec, EdgeName, FloatingPlace,
} from '@dockista/core'
import { applyCommand, serialize, tryDeserialize } from '@dockista/core'
import { edgeOf, findIn, findNode, generateId, getParent, rootsOf } from '@dockista/core/internal'

type Container = RowNode | ColumnNode

/** Where a popped-out node was. Plain JSON, so that it survives a reload of the main window. */
export interface Location {
  /** Only for a panel: its stack, and all tabs of it in order. */
  stack?: { id: string; closable?: boolean; tabs: string[] }
  /** The rows and columns around the node (or around its stack), the innermost first. A row or
   * column that is left with one child disappears; then the next one out is the reference. */
  levels: Level[]
  /** Only for a node that was not in the main layout. */
  floating?: FloatingPlace
  edge?: EdgeName
}

interface Level {
  id: string
  type: 'row' | 'column'
  /** The slot the node was in, itself or with one of the levels before. */
  index: number
  slots: Slot[]
}

interface Slot {
  id: string
  track: SizeSpec
  /** Only for a row or column. What is inside stands in for it when it has disappeared. */
  children?: Slot[]
}

/** What an engine and a scratch copy of a layout have in common. */
export interface Tree {
  getState(): LayoutState
  dispatch(command: LayoutCommand): void
}

/** A tree to try commands on without touching the engine. */
export function scratchTree(state: LayoutState): Tree {
  return {
    getState: () => state,
    dispatch(command) { state = applyCommand(state, command) },
  }
}

export function panelIds(node: LayoutNode | LayoutNodeConfig | null | undefined): string[] {
  if (!node) return []
  if (node.type === 'panel') return node.id ? [node.id] : []
  return (node.children as (LayoutNode | LayoutNodeConfig)[]).flatMap(panelIds)
}

function isContainer(node: LayoutNode | null | undefined): node is Container {
  return node?.type === 'row' || node?.type === 'column'
}

function childrenOf(node: LayoutNode | null | undefined): readonly LayoutNode[] {
  return node && node.type !== 'panel' ? node.children : []
}

export function locate(state: LayoutState, nodeId: string): Location {
  const root = rootsOf(state).find((tree) => findNode(tree, nodeId))!
  let node = findNode(root, nodeId)!
  const location: Location = { levels: [] }
  const window = state.floating.find((group) => group.root === root)
  if (window) {
    const { x, y, width, height, anchorX, anchorY } = window
    location.floating = { x, y, width, height, anchorX, anchorY }
  }
  location.edge = edgeOf(state, root.id)
  const stack = node.type === 'panel' ? getParent(root, nodeId) : null
  if (stack?.type === 'stack') {
    location.stack = { id: stack.id, closable: stack.closable, tabs: stack.children.map((c) => c.id) }
    node = stack
  }
  for (let parent = getParent(root, node.id); isContainer(parent); parent = getParent(root, node.id)) {
    location.levels.push({ id: parent.id, type: parent.type, index: parent.children.indexOf(node), slots: slotsOf(parent) })
    node = parent
  }
  return location
}

function slotsOf(node: Container): Slot[] {
  return node.children.map((child, i) => ({
    id: child.id,
    track: trackOf(node, i),
    ...(isContainer(child) ? { children: slotsOf(child) } : {}),
  }))
}

function trackOf(node: Container, index: number): SizeSpec {
  const minSize = node.minSizes?.[index]
  const maxSize = node.maxSizes?.[index]
  return { size: node.sizes[index], unit: node.units?.[index] ?? 'fr', ...(minSize ? { minSize } : {}), ...(maxSize ? { maxSize } : {}) }
}

/**
 * Puts the content of a popped-out window back to where it was, or as close to it as the layout
 * still allows. A panel that is in the layout already is left out.
 */
export function dock(tree: Tree, location: Location, config: LayoutConfig): void {
  // Checked as a whole first, so that nothing below can fail halfway.
  const result = tryDeserialize(config)
  if ('error' in result) throw result.error
  const { root } = tree.getState()
  const content = result.state.root && withoutTaken(serialize(result.state).root!, tree.getState())
  if (!content) return

  const { stack, levels } = location
  // The window wraps a single panel in a stack of its own. If the original stack is gone, that
  // one takes its place, so that other windows with a panel from it find it again.
  const node: LayoutNodeConfig =
    stack && content.type === 'stack' ? { ...content, id: stack.id, closable: stack.closable } : content
  const target = stack && findIn(tree.getState(), stack.id)
  if ((location.floating || location.edge) && target?.type !== 'stack') {
    // Its window or area may be gone by now. Commands can only move what is in the layout.
    const id = node.id ?? generateId()
    tree.dispatch({ type: 'insertNode', node: { ...node, id }, targetId: root?.id ?? '', position: 'right' })
    const inserted = findIn(tree.getState(), id) ? id : panelIds(node)[0]
    if (location.edge) tree.dispatch({ type: 'moveToEdge', nodeId: inserted, edge: location.edge })
    else tree.dispatch({ type: 'floatNode', nodeId: inserted, bounds: location.floating })
    return
  }
  if (!root && !target) {
    tree.dispatch({ type: 'insertNode', node, targetId: '', position: 'tab' })
    return
  }

  if (stack && target?.type === 'stack') {
    const own = stack.tabs.indexOf(panelIds(content)[0])
    const tabs = target.children.map((c) => c.id)
    const next = stack.tabs.slice(own + 1).find((id) => tabs.includes(id))
    const previous = stack.tabs.slice(0, Math.max(own, 0)).reverse().find((id) => tabs.includes(id))
    const index = next ? tabs.indexOf(next) : previous ? tabs.indexOf(previous) + 1 : tabs.length
    tree.dispatch({ type: 'insertNode', node: content, targetId: stack.id, position: 'tab', index })
    return
  }

  if (!root || levels.some((level) => dockBeside(tree, level, node))) return

  // Nothing that was around it is left.
  const anyStack = stack && firstStack(root)
  if (anyStack) tree.dispatch({ type: 'insertNode', node: content, targetId: anyStack.id, position: 'tab' })
  else tree.dispatch({ type: 'insertNode', node, targetId: root.id, position: 'right' })
}

function firstStack(node: LayoutNode): LayoutNode | undefined {
  if (node.type === 'stack') return node
  if (node.type === 'panel') return undefined
  for (const child of node.children) {
    const found = firstStack(child)
    if (found) return found
  }
  return undefined
}

/** What is now where `slot` was: its node, or what is left of what was in it. */
function survivors(root: LayoutNode, slot: Slot): LayoutNode[] {
  const node = findNode(root, slot.id)
  // The id alone does not prove it. When rows and columns are merged, the one that stays can end
  // up with only a part of what it had.
  if (node && stackIds(slot).every((id) => !findNode(root, id) || findNode(node, id))) return [node]
  const nodes = (slot.children ?? []).flatMap((child) => survivors(root, child))
  // A row or column with nothing else in it stands for them. It is the old one with a new id.
  for (;;) {
    const parent = nodes.map((n) => getParent(root, n.id)).find((p) => childrenOf(p).length > 0 && childrenOf(p).every((c) => nodes.includes(c)))
    if (!parent) return nodes
    nodes.splice(nodes.indexOf(childrenOf(parent)[0]), childrenOf(parent).length, parent)
  }
}

function stackIds(slot: Slot): string[] {
  return slot.children ? slot.children.flatMap(stackIds) : [slot.id]
}

function dockBeside(tree: Tree, level: Level, node: LayoutNodeConfig): boolean {
  const root = tree.getState().root!
  const own = level.slots[level.index].track
  const isLeft = (slot: Slot): boolean => survivors(root, slot).length > 0
  const next = level.slots.slice(level.index + 1).find(isLeft)
  const slot = next ?? level.slots.slice(0, level.index).reverse().find(isLeft)
  if (!slot) return false

  const left = survivors(root, slot)
  const parent = getParent(root, (next ? left[0] : left[left.length - 1]).id)
  const group = left.filter((n) => !parent || childrenOf(parent).includes(n))
  const neighbour = next ? group[0] : group[group.length - 1]

  const position = level.type === 'row' ? (next ? 'left' : 'right') : (next ? 'top' : 'bottom')
  if (isContainer(parent) && parent.type === level.type) {
    const { now, then, members } = frSizes(parent, level)
    const scale = own.unit === 'fr' && then > 0 ? now / then : 1
    const scaled = { ...own, size: own.size * scale }
    // The row around the node was merged into this one, see replaceNodes. What is left of it
    // still has the space the whole row had, so the node takes its part from that.
    const isMerged = parent.id !== level.id && members.length < parent.children.length
    const track = trackIn(parent, neighbour)
    const standsForRow = parent.id !== level.id &&
      (track.unit !== slot.track.unit || (track.unit !== 'fr' && track.size !== slot.track.size))
    if (standsForRow || (isMerged && (own.unit !== 'fr' || slot.track.unit !== 'fr'))) {
      // A row with a fixed size in it, or with one itself, is not merged. It comes back.
      const children = members.map((n) => toConfig(tree, n))
      const sizes = tracksAgain(parent, members, level.slots)
      const at = members.indexOf(neighbour) + (next ? 0 : 1)
      children.splice(at, 0, node)
      sizes.splice(at, 0, scaled)
      replaceNodes(tree, parent, members, { type: level.type, children, sizes })
      return true
    }
    tree.dispatch({ type: 'insertNode', node, targetId: neighbour.id, position, size: scaled })
    if (isMerged) {
      const factor = then / (then + own.size)
      const shrink = (track: SizeSpec): SizeSpec => ({ ...track, size: track.size * factor })
      keepSizes(tree, parent, (child) =>
        (!child ? shrink(scaled) : members.includes(child) ? shrink(trackIn(parent, child)) : undefined))
    }
    return true
  }

  // The two share a new row or column. All its sizes are known.
  const sizes = next ? [own, slot.track] : [slot.track, own]
  // At the root, a row or column can have a single child. Anywhere else it is replaced by it.
  const isShell = isContainer(neighbour) && neighbour.children.length === 1
  if (group.length > 1 || neighbour.type === level.type || isShell) {
    const outer = parent as Container | null
    const inner: LayoutNodeConfig = outer && group.length > 1
      ? { type: outer.type, children: group.map((n) => toConfig(tree, n)), sizes: tracksAgain(outer, group, slot.children ?? []) }
      : toConfig(tree, neighbour)
    replaceNodes(tree, outer, group, { type: level.type, children: next ? [node, inner] : [inner, node], sizes })
    return true
  }
  tree.dispatch({ type: 'insertNode', node, targetId: neighbour.id, position, size: own })
  tree.dispatch({ type: 'resizeNode', nodeId: getParent(tree.getState().root!, neighbour.id)!.id, sizes })
  return true
}

function toConfig(tree: Tree, node: LayoutNode): LayoutNodeConfig {
  return serialize({ ...tree.getState(), root: node }).root!
}

function trackIn(parent: Container, child: LayoutNode): SizeSpec {
  return trackOf(parent, parent.children.indexOf(child))
}

/** The sizes for nodes that get a row of their own again: those from now, which the user may
 * have changed, unless the node stood for the whole row meanwhile and had its fixed size. */
function tracksAgain(parent: Container, nodes: LayoutNode[], slots: Slot[]): SizeSpec[] {
  return nodes.map((node) => {
    const now = trackIn(parent, node)
    const then = slots.find((slot) => survivors(node, slot).length > 0)?.track
    return then && (then.unit !== 'fr' || now.unit !== 'fr') ? then : { ...now, minSize: then?.minSize ?? 0 }
  })
}

// Example: row(x, column(NODE, row(b, c))). Without NODE the column has one child and goes, and
// a row directly in a row is merged into it, which leaves row(x, b, c). To dock NODE, b and c
// are replaced by column(NODE, row(b, c)). Nobody sees the steps in between, because listeners
// are called later, and the panels keep their elements, because their ids are there again.
function replaceNodes(tree: Tree, parent: Container | null, nodes: LayoutNode[], replacement: LayoutNodeConfig): void {
  const { focusedNodeId } = tree.getState()
  if (!parent) {
    tree.dispatch({ type: 'detachNode', nodeId: nodes[0].id })
    tree.dispatch({ type: 'insertNode', node: replacement, targetId: '', position: 'tab' })
  } else {
    const position = parent.type === 'row' ? 'left' : 'top'
    // Holds the place, so that the parent does not disappear for lack of children.
    const holder = generateId()
    tree.dispatch({
      type: 'insertNode', node: { type: 'stack', id: holder, children: [] }, targetId: nodes[0].id, position, size: 1,
    })
    for (const { id } of nodes) tree.dispatch({ type: 'detachNode', nodeId: id })
    const tracks = nodes.map((n) => trackIn(parent, n))
    const flexible = tracks.reduce((sum, t) => sum + (t.unit === 'fr' ? t.size : 0), 0)
    const size: SizeSpec = nodes.length > 1 ? { size: flexible || 1, unit: 'fr' } : tracks[0]
    tree.dispatch({ type: 'insertNode', node: replacement, targetId: holder, position, size })
    tree.dispatch({ type: 'detachNode', nodeId: holder })
    keepSizes(tree, parent, (child) => (child ? undefined : size))
  }
  tree.dispatch({ type: 'focusPanel', nodeId: focusedNodeId })
}

/** Sets the sizes in `before` again after a command that has normalized them. `change` can
 * return a new one. It gets undefined for a child that is new. */
function keepSizes(tree: Tree, before: Container, change: (child?: LayoutNode) => SizeSpec | undefined): void {
  const now = findNode(tree.getState().root!, before.id)
  if (!isContainer(now)) return
  const sizes = now.children.map((child, i) => {
    const index = before.children.findIndex((c) => c.id === child.id)
    return change(before.children[index]) ?? (index < 0 ? trackOf(now, i) : trackOf(before, index))
  })
  tree.dispatch({ type: 'resizeNode', nodeId: before.id, sizes })
}

/** Takes the node out of the tree. `location` is where it was, from `locate`. */
export function detach(tree: Tree, location: Location, nodeId: string): void {
  const { root } = tree.getState()
  // Windows and areas close up by themselves.
  if (!root || !findNode(root, nodeId)) return tree.dispatch({ type: 'detachNode', nodeId })
  const stack = location.stack && findNode(root, location.stack.id)
  const node = stack?.type === 'stack' && stack.children.length === 1 ? stack : findNode(root, nodeId)!
  const parent = getParent(root, node.id)
  tree.dispatch({ type: 'detachNode', nodeId })
  if (!isContainer(parent) || !tree.getState().root) return

  // Closing a node gives its space to one neighbour. This one comes back, so all of them share
  // it, and docking only has to take from each what it got.
  // With other nodes popped out, `parent` can hold nodes that belong to different rows, see
  // replaceNodes. Then only those from the same one share, so that the others keep theirs.
  const others = parent.children.filter((child) => child !== node)
  const heirs = location.levels
    .map(({ slots, index }) => others.filter((child) => slots.some((slot, i) => i !== index && survivors(child, slot).length > 0)))
    .find((list) => list.length > 0) ?? others
  const own = trackIn(parent, node)
  if (own.unit !== 'fr') return
  const total = heirs.map((child) => trackIn(parent, child)).reduce((sum, t) => sum + (t.unit === 'fr' ? t.size : 0), 0)
  if (total === 0) return
  // If all share it, their old numbers already say how.
  const factor = heirs.length === others.length ? 1 : 1 + own.size / total
  keepSizes(tree, parent, (child) => {
    if (!child || !heirs.includes(child)) return undefined
    const track = trackIn(parent, child)
    return track.unit === 'fr' ? { ...track, size: track.size * factor } : track
  })
}

// fr sizes are relative and change whenever a neighbour comes or goes. Adds up what the
// neighbours that are still there have now, and what they had then. The ratio is the factor for
// the remembered size.
function frSizes(parent: Container, level: Level): { now: number; then: number; members: LayoutNode[] } {
  const others = level.slots.filter((_, i) => i !== level.index)
  const members = parent.children.filter((child) => others.some((slot) => survivors(child, slot).length > 0))
  let now = 0
  let then = 0
  for (const slot of others) {
    const tracks = members
      .filter((child) => survivors(child, slot).length > 0)
      .map((child) => trackIn(parent, child))
      .filter((t) => t.unit === 'fr')
    if (slot.track.unit !== 'fr' || tracks.length === 0) continue
    now += tracks.reduce((sum, t) => sum + t.size, 0)
    then += slot.track.size
  }
  return { now, then, members }
}

function withoutTaken(node: LayoutNodeConfig, state: LayoutState): LayoutNodeConfig | null {
  const taken = findIn(state, node.id!) !== undefined
  if (node.type === 'panel') return taken ? null : node
  // The id of a stack, row or column does not matter to anyone. A panel must not get lost for it.
  const id = taken ? undefined : node.id
  if (node.type === 'stack') {
    const children = node.children.filter((c) => withoutTaken(c, state))
    const activeIndex = node.children.slice(0, node.activeIndex).filter((c) => children.includes(c)).length
    return children.length > 0 ? { ...node, id, children, activeIndex } : null
  }
  const kept = node.children.map((c) => withoutTaken(c, state))
  const only = <T>(list: T[] | undefined): T[] | undefined => list?.filter((_, i) => kept[i])
  const children = kept.filter((c) => c !== null)
  return children.length > 0
    ? { ...node, id, children, sizes: only(node.sizes), minSizes: only(node.minSizes), maxSizes: only(node.maxSizes) }
    : null
}
