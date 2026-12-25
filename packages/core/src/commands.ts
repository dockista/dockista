import type {
  ColumnNode, DockTarget, EdgeAreaConfig, EdgeName, FloatingGroup, FloatingPlace, HomePlace, LayoutCommand, LayoutNode, LayoutNodeConfig, LayoutSettings,
  LayoutState, PanelNode, PanelPatch, RowNode, SizeSpec, StackNode, StackPatch, TabGroup,
} from './types'
import {
  findNode, isClosable, isFr, isHidden, mapNode, removeNode as removeFromTree, generateId, collectIds, getParent, heirOf, shallowEqual,
} from './tree'
import { enforceInvariants, isShown, visibleTab, wrapInStack } from './invariants'
import {
  DEFAULT_EDGE_SIZE, checkLimits, deserialize, isSizeUnit, readEdge, readNode, readPanelOptions, readPlace, readSettings, readStackOptions, readTrack,
} from './serialization'
import type { Track } from './serialization'
import { edgeOf, findIn, inTreeOf, mapRoots, parentIn, rootsOf, stacksOf } from './surfaces'
import { restoreLayout } from './restore'

export function applyCommand(state: LayoutState, command: LayoutCommand): LayoutState {
  let next: LayoutState

  switch (command.type) {
    case 'setActivePanel':
      next = inTreeOf(state, command.stackId, (s) => handleSetActivePanel(s, command.stackId, command.panelId))
      break
    case 'removeNode':
      next = handleRemoveNode(state, command.nodeId)
      break
    case 'detachNode':
      next = detachNode(state, command.nodeId)
      break
    case 'setPanelState':
      next = inTreeOf(state, command.nodeId, (s) => handleSetPanelState(s, command.nodeId, command.state))
      break
    case 'setPanelTitle':
      next = inTreeOf(state, command.nodeId, (s) => handleSetPanelTitle(s, command.nodeId, command.title))
      break
    case 'maximize': {
      // only a stack can be maximized. Anything else must not put maximizedNodeId in an
      // invalid state — no-op, same as every other bad-id command.
      const node = findIn(state, command.nodeId)
      const target = node?.type === 'panel' ? parentIn(state, node.id) : node
      if (target?.type !== 'stack' || target.maximizable === false || isHidden(target) || edgeOf(state, target.id)) return state
      if (target.id === state.maximizedNodeId) return state
      next = { ...state, maximizedNodeId: target.id }
      break
    }
    case 'restore':
      if (state.maximizedNodeId === null) return state
      next = { ...state, maximizedNodeId: null }
      break
    case 'focusPanel':
      // a null nodeId blurs, a nonexistent id is a no-op (never
      // point focusedNodeId at a node that doesn't exist), and focusing the
      // already-focused id (or blurring an already-null focus) is a no-op too
      // (`=== state` so the engine's dispatch guard skips notifying).
      if (command.nodeId === state.focusedNodeId) return state
      if (command.nodeId !== null && !findIn(state, command.nodeId)) return state
      next = { ...state, focusedNodeId: command.nodeId }
      break
    case 'addPanel':
      next = handleInsertNode(state, { ...command.panel, type: 'panel' }, command)
      break
    case 'insertNode':
      next = handleInsertNode(state, command.node, command)
      break
    case 'resizeNode':
      next = inTreeOf(state, command.nodeId, (s) => handleResizeNode(s, command.nodeId, command.sizes))
      break
    case 'distributeSizes':
      next = inTreeOf(state, command.nodeId, (s) => handleDistributeSizes(s, command.nodeId))
      break
    case 'moveNode':
      next = handleMoveNode(state, command.sourceId, command)
      break
    case 'splitNode':
      next = inTreeOf(state, command.nodeId, (s) => handleSplitNode(s, command.nodeId, command.into, command.ratio))
      break
    case 'restoreLayout':
      next = restoreLayout(state, command.state)
      break
    case 'setSettings':
      next = handleSetSettings(state, command.settings)
      break
    case 'loadLayout':
      next = deserialize(command.config)
      break
    case 'floatNode':
      next = handleFloatNode(state, command.nodeId, command.bounds)
      break
    case 'setFloatingBounds':
      next = updateFloating(state, command.groupId, command.bounds)
      break
    case 'dockNode':
      next = handleDockNode(state, command.nodeId)
      break
    case 'bringToFront':
      next = bringToFront(state, command.nodeId)
      break
    case 'moveToEdge':
      next = handleMoveToEdge(state, command.nodeId, command.edge, command.index, command.size)
      break
    case 'setEdge':
      next = handleSetEdge(state, command.edge, command.area)
      break
    case 'updatePanel':
      next = inTreeOf(state, command.nodeId, (s) => handleUpdatePanel(s, command.nodeId, command.patch))
      break
    case 'updateStack':
      next = inTreeOf(state, command.nodeId, (s) => handleUpdateStack(s, command.nodeId, command.patch))
      break
    case 'groupPanels':
      next = handleGroupPanels(state, command.panelIds, command.group)
      break
    default:
      // Only plain JavaScript or a cast gets here.
      console.warn(`[dockista] unknown command type "${(command as { type?: unknown }).type}"`)
      return state
  }

  next = enforceInvariants(next)
  // Otherwise the layout could be saved, but not loaded again.
  if (next.root !== state.root || next.floating !== state.floating || next.edges !== state.edges) checkLimits(rootsOf(next))
  return next
}

function handleSetActivePanel(state: LayoutState, stackId: string, panelId: string): LayoutState {
  if (!state.root) return state
  const node = findNode(state.root, stackId)
  if (!node || node.type !== 'stack') return state
  // resolve against the CURRENT children (not a stale render-time snapshot) —
  // that's the whole point of addressing by id instead of position.
  const idx = node.children.findIndex((c) => c.id === panelId)
  if (idx < 0) return state
  const next = openTab(node, idx)
  // What was just opened must not be hidden behind a maximized stack.
  const maximizedNodeId = state.maximizedNodeId === stackId ? stackId : null
  if (next === node && maximizedNodeId === state.maximizedNodeId) return state // no-op
  return { ...state, root: mapNode(state.root, stackId, () => next), maximizedNodeId }
}

/** Makes a tab the active one. Whatever would keep it from being seen ends. */
function openTab(stack: StackNode, index: number): StackNode {
  const tab = stack.children[index]
  const open = stack.open && !stack.open.includes(tab.id) ? [...stack.open, tab.id] : stack.open
  const shown = isShown(stack, index)
  if (index === stack.activeIndex && open === stack.open && shown) return stack
  const next: StackNode = { ...stack, activeIndex: index, open }
  return shown ? next : {
    ...next,
    children: tab.hidden ? stack.children.map((c) => (c === tab ? { ...c, hidden: undefined } : c)) : stack.children,
    groups: stack.groups?.map((g) => (g.collapsed && g.id === tab.groupId ? { ...g, collapsed: undefined } : g)),
  }
}

function handleRemoveNode(state: LayoutState, nodeId: string): LayoutState {
  const taken = take(state, state.floating.find((g) => g.id === nodeId)?.root.id ?? nodeId)
  // reject regardless of caller -- the DOM close controls are only one gate on top of
  // this; a direct dispatch (or a host with no UI at all) must be blocked too. The whole
  // subtree counts, so closing a stack or a row cannot take a protected panel with it.
  return taken && isClosable(taken.node) ? taken.without : state
}

function detachNode(state: LayoutState, nodeId: string): LayoutState {
  return mapRoots(state, (root) => removeFromTree(root, nodeId))
}

function handleSetPanelState(state: LayoutState, nodeId: string, panelState: unknown): LayoutState {
  if (!state.root) return state
  const node = findNode(state.root, nodeId)
  if (!node || node.type !== 'panel') return state
  // reference-equality no-op check RUNS FIRST, before any cloning. Deep-equality would
  // catch more cases (e.g. a caller passing a fresh object with the same contents) but
  // is out of scope here — callers that mutate-and-reassign still get a ref change and
  // notify correctly. Note the stored value is a clone (see below), so this
  // ref-equality no-op will rarely fire for a real update — that's expected.
  if (node.panelState === panelState) return state
  // clone so mutating the caller's object after dispatch can't corrupt the engine's
  // stored snapshot (panelState must be structured-cloneable).
  const root = mapNode(state.root, nodeId, (n) => ({
    ...(n as PanelNode),
    panelState: structuredClone(panelState),
  }))
  return { ...state, root }
}

function handleSetPanelTitle(state: LayoutState, nodeId: string, title: string): LayoutState {
  if (!state.root) return state
  const node = findNode(state.root, nodeId)
  if (!node || node.type !== 'panel') return state
  if (node.title === title) return state // no-op, don't notify
  const root = mapNode(state.root, nodeId, (n) => ({
    ...(n as PanelNode),
    title,
  }))
  return { ...state, root }
}

function handleSetSettings(state: LayoutState, changes: Partial<LayoutSettings>): LayoutState {
  const settings = readSettings(changes, state.settings)
  return shallowEqual(settings, state.settings) ? state : { ...state, settings } // a no-op notifies nobody
}

/** The node a command aimed at `id` works on. Panels only live in stacks, so a panel stands
 * for the stack it is in (a bare panel at the root has none and stands for itself). */
function findTarget(root: LayoutNode, id: string): LayoutNode | undefined {
  const node = findNode(root, id)
  return (node?.type === 'panel' && getParent(root, id)) || node
}

type Placement = DockTarget & { activate?: boolean }

// Places a finished node at targetId/position. Shared by addPanel and insertNode (new
// node) and moveNode (existing node).
// `to.index` is interpreted against the target stack's children AS PASSED IN (for moveNode
// that's already the post-removal array, so an index is always relative to the array the
// caller is inserting into, never a stale pre-removal snapshot).
function placeNode(
  state: LayoutState,
  node: LayoutNode,
  { targetId, position, index, size, activate = true }: Placement,
  moved = false,
): LayoutState {
  const track = size === undefined ? undefined : readTrack(size)
  const target = state.root && findTarget(state.root, targetId)
  if (!target) return state
  const onEdge = edgeOf(state, target.id) !== undefined

  // An edge area is a single stack, so whatever goes there becomes a tab.
  if ((position === 'tab' || onEdge) && target.type === 'stack' && (node.type === 'panel' || node.type === 'stack')) {
    const tabs = node.type === 'panel' ? [node] : node.children
    if (tabs.length === 0) return state
    // Clamp so an out-of-range index (or none at all) falls back to append.
    const insertAt = index !== undefined ? Math.max(0, Math.min(Math.trunc(index) || 0, target.children.length)) : target.children.length
    // Between two tabs of the same group a tab joins it, else it would tear the group apart.
    // A tab that was moved away from its group leaves it, else it would jump back.
    const left = target.children[insertAt - 1]?.groupId
    const right = target.children[insertAt]?.groupId
    const groupFor = (tab: PanelNode): string | undefined => {
      if (node.type === 'stack' && tab.groupId) return tab.groupId
      if (left !== undefined && left === right) return left
      return moved && tab.groupId !== left && tab.groupId !== right ? undefined : tab.groupId
    }
    const children = [...target.children]
    children.splice(insertAt, 0, ...tabs.map((tab) => (tab.groupId === groupFor(tab) ? tab : { ...tab, groupId: groupFor(tab) })))
    const opened = node.type === 'stack' ? visibleTab(node) : 0
    // What is hidden or collapsed stays that way wherever it goes.
    const opens = activate && (node.type === 'stack' ? isShown(node, opened) : !node.hidden)
    const groups = node.type === 'stack' && node.groups ? [...(target.groups ?? []), ...node.groups] : target.groups
    const activeIndex = target.children.length === 0
      ? opened
      : target.activeIndex + (insertAt <= target.activeIndex ? tabs.length : 0)
    const merged: StackNode = { ...target, children, activeIndex, ...(groups ? { groups } : {}) }
    const next = opens ? openTab(merged, insertAt + opened) : merged
    return {
      ...state,
      root: mapNode(state.root!, target.id, () => next),
      // What was just opened must not be hidden behind a maximized stack.
      maximizedNodeId: !opens || state.maximizedNodeId === target.id ? state.maximizedNodeId : null,
    }
  }
  if (onEdge) return state

  const direction = position === 'left' || position === 'right' ? 'row' : 'column'
  const isBefore = position === 'left' || position === 'top'
  return placeBeside(state, target, node, direction, isBefore, { track, activate: activate && !isHidden(node) })
}

// Puts `node` next to `target`. By default the two share the target's space by `weights`
// (target first). With a `track` the node gets exactly that and the target keeps its size.
function placeBeside(
  state: LayoutState,
  target: LayoutNode,
  node: LayoutNode,
  direction: 'row' | 'column',
  isBefore: boolean,
  { weights = [1, 1], track, activate = true }: { weights?: [number, number]; track?: Track; activate?: boolean },
): LayoutState {
  const root = state.root!
  const inOrder = <T>(forTarget: T, forNode: T): T[] => (isBefore ? [forNode, forTarget] : [forTarget, forNode])
  // The new pane would open behind a maximized stack.
  const maximizedNodeId = activate ? null : state.maximizedNodeId

  // Same direction as the row or column around it: become a direct neighbour. Every other
  // child keeps its size, unit and limits, and so does the target. A px or % track can't
  // be shared by weight, so without a size of its own the node goes into a wrapper.
  const parent = getParent(root, target.id)
  if (parent?.type === direction) {
    const at = parent.children.indexOf(target)
    const units = parent.units ?? parent.children.map(() => 'fr' as const)
    if (track || units[at] === 'fr') {
      const size = parent.sizes[at]
      const share = size / (weights[0] + weights[1])
      const replaceAt = <T>(list: readonly T[], items: T[]): T[] => [...list.slice(0, at), ...items, ...list.slice(at + 1)]
      const limits = (key: 'minSize' | 'maxSize'): number[] | undefined => {
        const list = parent[`${key}s`]
        const own = track?.[key]
        return list || own ? replaceAt(list ?? parent.children.map(() => 0), inOrder(list?.[at] ?? 0, own ?? 0)) : undefined
      }
      const next: RowNode | ColumnNode = {
        ...parent,
        children: replaceAt(parent.children, inOrder(target, node)),
        sizes: replaceAt(parent.sizes, track ? inOrder(size, track.size) : inOrder(share * weights[0], share * weights[1])),
        units: replaceAt(units, inOrder(units[at], track?.unit ?? 'fr')),
        minSizes: limits('minSize'),
        maxSizes: limits('maxSize'),
      }
      return { ...state, maximizedNodeId, root: mapNode(root, parent.id, () => next) }
    }
  }

  const wrapper: RowNode | ColumnNode = {
    id: generateId(),
    type: direction,
    children: inOrder(target, node),
    sizes: track ? inOrder(1, track.size) : inOrder(...weights),
    units: inOrder('fr', track?.unit ?? 'fr'),
    minSizes: track?.minSize ? inOrder(0, track.minSize) : undefined,
    maxSizes: track?.maxSize ? inOrder(0, track.maxSize) : undefined,
  }
  return { ...state, maximizedNodeId, root: mapNode(root, target.id, () => wrapper) }
}

function handleInsertNode(
  state: LayoutState,
  config: LayoutNodeConfig,
  to: Placement,
): LayoutState {
  const targetExists = findIn(state, to.targetId) !== undefined
  if (state.root && !targetExists) return state
  // Same checks and the same copy of panelState as for a loaded layout -- mutating the
  // caller's object after dispatch must not corrupt the engine's stored snapshot.
  const node = readNode(config, { ids: idsIn(state) })

  // recover from an empty layout instead of silently dropping the node.
  if (!targetExists) {
    return { ...state, root: node.type === 'panel' ? wrapInStack(node) : node }
  }

  return inTreeOf(state, to.targetId, (s) => placeNode(s, node, to))
}

function idsIn(state: LayoutState): Set<string> {
  const ids = new Set(state.floating.map((g) => g.id))
  for (const root of rootsOf(state)) for (const id of collectIds(root)) ids.add(id)
  return ids
}

function handleResizeNode(state: LayoutState, nodeId: string, entries: (number | SizeSpec)[]): LayoutState {
  if (!state.root) return state
  const node = findNode(state.root, nodeId)
  if (!node || (node.type !== 'row' && node.type !== 'column')) return state
  if (entries.length !== node.children.length) return state
  // An entry may also restate its track's unit and limits; a bare number keeps them.
  const specs = entries.map((e): SizeSpec => (typeof e === 'number' ? { size: e } : e))
  // Validate sizes: no NaN, Infinity, or non-positive values
  const sizes = specs.map(({ size }) => (Number.isFinite(size) && size > 0 ? size : 0.1))
  const units = specs.map(({ unit }, i) => (isSizeUnit(unit) ? unit : (node.units?.[i] ?? 'fr')))
  const limits = (key: 'minSize' | 'maxSize'): number[] =>
    specs.map(({ [key]: px = -1 }, i) => (Number.isFinite(px) && px >= 0 ? px : (node[`${key}s`]?.[i] ?? 0)))
  const minSizes = limits('minSize')
  const maxSizes = limits('maxSize')

  const unchanged =
    sizes.every((s, i) => s === node.sizes[i]) &&
    units.every((u, i) => u === (node.units?.[i] ?? 'fr')) &&
    minSizes.every((m, i) => m === (node.minSizes?.[i] ?? 0)) &&
    maxSizes.every((m, i) => m === (node.maxSizes?.[i] ?? 0))
  if (unchanged) return state // no-op, don't notify

  const next: RowNode | ColumnNode = {
    ...node,
    sizes,
    units,
    ...(minSizes.some((m) => m > 0) || node.minSizes ? { minSizes } : {}),
    ...(maxSizes.some((m) => m > 0) || node.maxSizes ? { maxSizes } : {}),
  }
  return { ...state, root: mapNode(state.root, nodeId, () => next) }
}

function handleDistributeSizes(state: LayoutState, nodeId: string): LayoutState {
  let node = state.root && findNode(state.root, nodeId)
  while (node && node.type !== 'row' && node.type !== 'column') node = getParent(state.root!, node.id)
  if (!node) return state
  const track = node
  const takesPart = (i: number): boolean => isFr(track, i) && !isHidden(track.children[i])
  const flexible = track.sizes.filter((_, i) => takesPart(i))
  // Not compared with the average: a rounding error in it would look like a change.
  if (flexible.every((size) => size === flexible[0])) return state
  // The average, so that they stay comparable with a size that is given in fr later.
  const average = flexible.reduce((sum, size) => sum + size) / flexible.length
  const sizes = track.sizes.map((size, i) => (takesPart(i) ? average : size))
  return { ...state, root: mapNode(state.root!, track.id, () => ({ ...track, sizes })) }
}

function handleMoveNode(
  state: LayoutState,
  sourceId: string,
  to: Placement,
): LayoutState {
  const { targetId } = to
  if (sourceId === targetId) return state
  const taken = take(state, sourceId)
  if (!taken) return state
  const { node, without } = taken

  // Prevent moving a node into its own descendant (circular reference)
  const source = findIn(state, sourceId)
  if (source && collectIds(source).has(targetId)) return state

  // Remove source first, so its id survives the move and `index` counts the tabs that are
  // left -- a same-stack reorder lands exactly where the caller computed it, not shifted
  // by the source's own former position.
  if (!findIn(without, targetId)) {
    // Everything floats or is on an edge: like a new panel, this becomes the main layout.
    if (state.root || findIn(state, targetId)) return state
    return { ...without, root: node.type === 'panel' ? wrapInStack(node) : node }
  }
  const next = inTreeOf(without, targetId, (s) => placeNode(s, node, to, true))
  // Nowhere to put it, for example a row on an edge. It must not get lost.
  if (next === without) return state

  // The active tab put back where it was: nothing changed, don't notify. For an inactive
  // tab the same move activates it.
  const from = parentIn(state, sourceId)
  const now = parentIn(next, sourceId)
  if (
    from?.type === 'stack' && now?.type === 'stack' && from.id === now.id &&
    from.activeIndex === now.activeIndex && from.children.length === now.children.length &&
    from.children.every((c, i) => c === now.children[i])
  ) {
    return state
  }
  return next
}

function handleSplitNode(
  state: LayoutState,
  nodeId: string,
  into: 'row' | 'column',
  ratio: number,
): LayoutState {
  const target = state.root && findTarget(state.root, nodeId)
  if (!target || edgeOf(state, target.id)) return state

  // Clamp ratio to valid range
  const clamped = Number.isFinite(ratio) ? Math.max(0.05, Math.min(0.95, ratio)) : 0.5
  const emptyStack: StackNode = { id: generateId(), type: 'stack', children: [], activeIndex: 0 }
  return placeBeside(state, target, emptyStack, into, false, { weights: [clamped, 1 - clamped] })
}

/** Takes a node, or all panels of a tab group, out of the layout. */
function take(state: LayoutState, id: string): { node: LayoutNode; without: LayoutState } | undefined {
  const node = findIn(state, id)
  if (node) {
    // The properties of an edge area belong to the area, not to the tabs that leave it.
    const isArea = node.type === 'stack' && edgeOf(state, id)
    return {
      node: isArea ? { ...node, id: generateId(), keepEmpty: undefined, header: undefined } : node,
      without: detachNode(state, id),
    }
  }
  const stack = stacksOf(state).find((s) => s.groups?.some((g) => g.id === id))
  if (!stack) return undefined
  const children = stack.children.filter((c) => c.groupId === id)
  return {
    node: {
      id: generateId(), type: 'stack', children,
      activeIndex: Math.max(0, children.indexOf(stack.children[stack.activeIndex])),
      groups: stack.groups!.filter((g) => g.id === id),
    },
    without: mapRoots(
      children.reduce((s, c) => detachNode(s, c.id), state),
      (root) => mapNode(root, stack.id, (n) => ({ ...(n as StackNode), groups: stack.groups!.filter((g) => g.id !== id) })),
    ),
  }
}

function handleGroupPanels(state: LayoutState, panelIds: string[], group: Partial<TabGroup>): LayoutState {
  const stack = stacksOf(state).find((s) => s.children.some((c) => c.id === panelIds[0]))
  if (!stack) return state
  const id = group.id ?? generateId()
  // An id that means something else already would make later commands ambiguous.
  const owner = stacksOf(state).find((s) => s.groups?.some((g) => g.id === id))
  if ((owner && owner !== stack) || idsIn(state).has(id)) return state
  const known = owner?.groups?.find((g) => g.id === id)
  const { groups } = readStackOptions({
    groups: [...(stack.groups ?? []).filter((g) => g !== known), { title: '', ...known, ...group, id }],
  })
  const next: StackNode = {
    ...stack,
    groups,
    children: stack.children.map((c) =>
      panelIds.includes(c.id) && c.groupId !== id ? { ...c, groupId: id, pinned: undefined } : c),
  }
  return inTreeOf(state, stack.id, (s) => ({ ...s, root: mapNode(s.root!, stack.id, () => next) }))
}

function handleFloatNode(state: LayoutState, nodeId: string, bounds?: FloatingPlace): LayoutState {
  const floating = state.floating.find((g) => g.id === nodeId || g.root.id === nodeId)
  if (floating) return bringToFront(updateFloating(state, floating.id, bounds ?? {}), floating.id)
  const taken = take(state, nodeId)
  const panels = taken ? panelsIn(taken.node) : []
  if (!taken || panels.length === 0 || panels.some((p) => p.floatable === false)) return state
  const { node, without } = taken
  const home = homeOf(state, without, nodeId)
  const group: FloatingGroup = { id: generateId(), root: node, ...readPlace(bounds), ...(home ? { home } : {}) }
  return {
    ...without,
    floating: [...without.floating, group],
    maximizedNodeId: state.maximizedNodeId === nodeId ? null : state.maximizedNodeId,
  }
}

/** The place of a node in the main tree, described by what is still there without it. */
function homeOf(state: LayoutState, without: LayoutState, nodeId: string): HomePlace | undefined {
  let node = state.root && findNode(state.root, nodeId)
  let parent = node && getParent(state.root!, nodeId)
  if (node && parent?.type === 'stack' && findIn(without, parent.id)) {
    return { targetId: parent.id, position: 'tab', index: parent.children.indexOf(node as PanelNode) }
  }
  // The stack went away with its last tab: what counts is the place of the stack.
  if (parent?.type === 'stack') {
    node = parent
    parent = getParent(state.root!, parent.id)
  }
  if (!node || (parent?.type !== 'row' && parent?.type !== 'column') || parent.children.length < 2) return undefined
  const at = parent.children.indexOf(node)
  const before = at > 0
  let neighbour = parent.children[before ? at - 1 : at + 1]
  // A row or column may dissolve when the node has left. Then its nearest part stands for it.
  const left = enforceInvariants(without)
  while (!findIn(left, neighbour.id) && 'children' in neighbour && neighbour.type !== 'stack') {
    neighbour = neighbour.children[before ? neighbour.children.length - 1 : 0]
  }
  const position = parent.type === 'row' ? (before ? 'right' : 'left') : before ? 'bottom' : 'top'
  const size: SizeSpec = {
    size: parent.sizes[at], unit: parent.units?.[at], minSize: parent.minSizes?.[at], maxSize: parent.maxSizes?.[at],
  }
  return { targetId: neighbour.id, position, size, neighbourSize: parent.sizes[heirOf(parent, at)] }
}

function handleDockNode(state: LayoutState, nodeId: string): LayoutState {
  const group = state.floating.find((g) => g.id === nodeId || findNode(g.root, nodeId))
  if (!group) return state
  const { home } = group
  const fallback: DockTarget = { targetId: state.root?.id ?? '', position: 'right' }
  // It has to be in the main tree: the neighbour may be floating by now, too.
  if (!home || !state.root || !findNode(state.root, home.targetId)) return handleMoveNode(state, group.root.id, fallback)

  const next = handleMoveNode(state, group.root.id, home)
  const row = parentIn(next, group.root.id)
  if (!home.neighbourSize || (row?.type !== 'row' && row?.type !== 'column')) return next
  // The neighbour that got the space gives it back. If too little of it would be left, because
  // it was made smaller in between, the two share what it has in their old ratio. So they do in
  // a new row, where the neighbour counts as 1. A quarter is a guess: with less, a pane could
  // end up as a sliver, with more, several nodes docked in a row would not all fit.
  const at = row.children.findIndex((c) => c.id === group.root.id)
  const heir = heirOf(row, at)
  if (heir < 0) return next
  const own = row.sizes[at]
  const fits = findIn(state, row.id) && row.sizes[heir] - own >= home.neighbourSize / 4
  const size = fits ? own : (own * row.sizes[heir]) / (home.neighbourSize + own)
  const sizes = row.sizes.map((s, i) => (i === at ? size : i === heir ? s - size : s))
  return { ...next, root: mapNode(next.root!, row.id, () => ({ ...row, sizes })) }
}

function updateFloating(state: LayoutState, groupId: string, bounds: FloatingPlace): LayoutState {
  const group = state.floating.find((g) => g.id === groupId)
  if (!group) return state
  const next = { ...group, ...readPlace(bounds, group) }
  if (shallowEqual(next, group)) return state
  return { ...state, floating: state.floating.map((g) => (g === group ? next : g)) }
}

function bringToFront(state: LayoutState, nodeId: string): LayoutState {
  const group = state.floating.find((g) => g.id === nodeId || findNode(g.root, nodeId))
  if (!group || group === state.floating[state.floating.length - 1]) return state
  return { ...state, floating: [...state.floating.filter((g) => g !== group), group] }
}

function handleMoveToEdge(state: LayoutState, nodeId: string, edge: EdgeName, index?: number, size?: number): LayoutState {
  const area = state.edges[edge]
  if (area) return handleMoveNode(state, nodeId, { targetId: area.stack.id, position: 'tab', index })
  const taken = take(state, nodeId)
  const children = taken ? panelsIn(taken.node) : []
  if (!taken || children.length === 0) return state
  const { node, without } = taken
  const stack: StackNode = node.type === 'stack' && !node.locked && !node.header
    ? node
    : { id: generateId(), type: 'stack', children, activeIndex: 0 }
  const created = readEdge({ size }, { ids: new Set() }, { stack, size: DEFAULT_EDGE_SIZE, collapsed: false })
  return { ...without, edges: { ...without.edges, [edge]: created } }
}

const panelsIn = (node: LayoutNode): PanelNode[] =>
  node.type === 'panel' ? [node] : (node.children as readonly LayoutNode[]).flatMap(panelsIn)

function handleSetEdge(state: LayoutState, edge: EdgeName, config: EdgeAreaConfig | null): LayoutState {
  const current = state.edges[edge]
  if (config === null) {
    if (!current || !isClosable(current.stack)) return state
    const edges = { ...state.edges }
    delete edges[edge]
    return { ...state, edges }
  }
  const next = readEdge(config, { ids: idsIn(state) }, current)
  if (current && shallowEqual(next, current)) return state
  return { ...state, edges: { ...state.edges, [edge]: next } }
}

function handleUpdatePanel(state: LayoutState, nodeId: string, patch: PanelPatch): LayoutState {
  const node = state.root && findNode(state.root, nodeId)
  if (node?.type !== 'panel') return state
  const { id, type, panelType, panelState } = node
  const title = patch.title ?? node.title
  const next: PanelNode = { id, type, panelType, panelState, title, ...readPanelOptions({ ...node, ...patch }) }
  if (shallowEqual(next, node)) return state
  return { ...state, root: mapNode(state.root!, nodeId, () => next) }
}

function handleUpdateStack(state: LayoutState, nodeId: string, patch: StackPatch): LayoutState {
  const node = state.root && findTarget(state.root, nodeId)
  if (node?.type !== 'stack') return state
  const { id, type, children, activeIndex } = node
  const options = readStackOptions({ ...node, ...patch })
  const next: StackNode = { id, type, children, activeIndex, ...options }
  const lists = { groups: undefined, open: undefined }
  if (shallowEqual({ ...next, ...lists }, { ...node, ...lists }) && sameGroups(next, node) && JSON.stringify(next.open) === JSON.stringify(node.open)) return state
  return { ...state, root: mapNode(state.root!, node.id, () => next) }
}

const sameGroups = (a: StackNode, b: StackNode): boolean =>
  a.groups?.length === b.groups?.length && (a.groups ?? []).every((g, i) => shallowEqual(g, b.groups![i]))
