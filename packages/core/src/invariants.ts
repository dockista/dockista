import type { LayoutState, LayoutNode, RowNode, ColumnNode, StackNode, PanelNode, SizeUnit } from './types'
import { generateId, isHidden } from './tree'
import { edgeOf, findIn, mapRoots } from './surfaces'

export function enforceInvariants(state: LayoutState): LayoutState {
  const next = mapRoots(state, (root, surface) => {
    const fixed = enforceNodeInvariants(root, surface === 'main')
    // A row or column without children shows nothing and offers no place to drop a panel.
    if ((fixed.type === 'row' || fixed.type === 'column') && fixed.children.length === 0) return null
    if (surface === 'main') return fixed
    if (fixed.type === 'stack' && fixed.children.length === 0 && !fixed.keepEmpty && !fixed.fill) return null
    return fixed.type === 'panel' ? wrapInStack(fixed) : fixed
  })
  // Checked against the finished tree, because any command can make a node disappear.
  // Drop targets are limited to the maximized node, so a stale id would block every drop.
  const lookup = (id: string | null) => (id === null ? undefined : findIn(next, id))
  const maximized = lookup(state.maximizedNodeId)
  const maximizedNodeId =
    maximized?.type === 'stack' && !isHidden(maximized) && !edgeOf(next, maximized.id) ? maximized.id : null
  const focused = lookup(state.focusedNodeId)
  const focusedNodeId = focused && !isHidden(focused) ? focused.id : null
  if (
    maximizedNodeId === state.maximizedNodeId &&
    focusedNodeId === state.focusedNodeId
  ) {
    return next
  }
  return { ...next, maximizedNodeId, focusedNodeId }
}

function enforceNodeInvariants(node: LayoutNode, isRoot: boolean): LayoutNode {
  switch (node.type) {
    case 'panel':
      return node

    case 'stack':
      return enforceStackInvariants(node)

    case 'row':
    case 'column':
      return enforceRowColInvariants(node, isRoot)
  }
}

function enforceStackInvariants(node: StackNode): StackNode {
  const validChildren = node.children.filter((c) => c.type === 'panel')
  const childrenChanged = validChildren.length !== node.children.length
  const clamped = validChildren.length > 0
    ? Math.max(0, Math.min(node.activeIndex, validChildren.length - 1))
    : 0
  const fixed = !childrenChanged && clamped === node.activeIndex
    ? node
    : { ...node, children: validChildren, activeIndex: clamped }
  // Most stacks have neither, and this runs for every stack after every command.
  const ordered = fixed.groups || fixed.children.some((c) => c.pinned || c.groupId) ? orderTabs(fixed) : fixed
  const activeIndex = visibleTab(ordered)
  const open = ordered.open?.filter((id) => ordered.children.some((c) => c.id === id))
  if (activeIndex === ordered.activeIndex && open?.length === ordered.open?.length) return ordered
  return { ...ordered, activeIndex, open }
}

/** False for a hidden panel and for one in a collapsed tab group. */
export function isShown(node: StackNode, index: number): boolean {
  const { hidden, groupId } = node.children[index]
  return !hidden && !node.groups?.some((g) => g.collapsed && g.id === groupId)
}

/** The active tab, or the nearest one that can be shown. If there is none, one in a collapsed
 * group: an empty stack would be worse than a group that shows its content. */
export function visibleTab(node: StackNode): number {
  const nearest = (fits: (i: number) => boolean): number | undefined => {
    for (let d = 0; d < node.children.length; d++) {
      for (const i of [node.activeIndex + d, node.activeIndex - d]) if (i in node.children && fits(i)) return i
    }
    return undefined
  }
  return nearest((i) => isShown(node, i)) ?? nearest((i) => !node.children[i].hidden) ?? node.activeIndex
}

// Pinned tabs first, then the others with each group in one piece, at the place of its first
// tab. Commands can therefore insert at any index without knowing about either.
function orderTabs(node: StackNode): StackNode {
  const known = new Set(node.groups?.map((g) => g.id))
  const groupOf = (c: PanelNode) => (!c.pinned && c.groupId && known.has(c.groupId) ? c.groupId : undefined)
  const tabs = node.children.map((c) => (c.groupId === groupOf(c) ? c : { ...c, groupId: groupOf(c) }))

  const ordered = tabs.filter((c) => c.pinned)
  const placed = new Set<string>()
  for (const tab of tabs) {
    if (tab.pinned) continue
    if (!tab.groupId) ordered.push(tab)
    else if (!placed.has(tab.groupId)) {
      placed.add(tab.groupId)
      ordered.push(...tabs.filter((c) => c.groupId === tab.groupId))
    }
  }

  const kept = node.groups?.filter((g) => placed.has(g.id))
  const groups = !kept?.length ? undefined : kept.length === node.groups!.length ? node.groups : kept
  if (groups === node.groups && ordered.every((c, i) => c === node.children[i])) return node
  const activeId = node.children[node.activeIndex]?.id
  return { ...node, children: ordered, activeIndex: Math.max(0, ordered.findIndex((c) => c.id === activeId)), groups }
}

export function wrapInStack(child: PanelNode): StackNode {
  // Its tab group belongs to the stack it came from.
  const panel = child.groupId === undefined ? child : { ...child, groupId: undefined }
  return { id: generateId(), type: 'stack', children: [panel], activeIndex: 0 }
}

function enforceRowColInvariants(node: RowNode | ColumnNode, isRoot: boolean): LayoutNode {
  // Recurse, then auto-wrap bare component children in a stack.
  const normalized = node.children.map((c) => {
    const fixed = enforceNodeInvariants(c, false)
    return fixed.type === 'panel' ? wrapInStack(fixed) : fixed
  })

  // Build children + aligned sizes, dropping zero-child containers and flattening
  // same-orientation nesting (a row directly inside a row, column inside a column).
  const children: LayoutNode[] = []
  const sizesRaw: number[] = []
  // unitsRaw, minRaw and maxRaw track 1:1 with sizesRaw/children (same push points) so they
  // are always consistent by construction -- no separate length-fixup pass needed.
  const unitsRaw: SizeUnit[] = []
  const minRaw: number[] = []
  const maxRaw: number[] = []
  normalized.forEach((c, i) => {
    const size = node.sizes[i] ?? 1
    const unit: SizeUnit = node.units?.[i] ?? 'fr'
    const min = node.minSizes?.[i] ?? 0
    const max = node.maxSizes?.[i] ?? 0
    if (c.type === 'row' || c.type === 'column') {
      if (c.children.length === 0) return // drop empty container
      // only flatten when both the wrapper's own slot and its children are
      // plain fr (legacy) -- the size*w/total scaling below is fr-relative-weight
      // math and would corrupt a px/% wrapper or child, so a unit-bearing nested
      // container is kept as-is (not flattened) instead.
      if (c.type === node.type && unit === 'fr' && !c.units) {
        // flatten: splice grandchildren up, scaling each by the wrapper's own fr
        // (`size`) so the promoted group collectively occupies exactly `size` in
        // the parent — preserving both the grandchildren's internal ratios and
        // the wrapper's share relative to its siblings. Sizes are per-container
        // relative fr weights, so a wrapper's fr
        // must multiply down onto its children's fractions rather than being
        // discarded.
        const total = c.sizes.reduce((a, s) => a + ((Number.isFinite(s) && s > 0) ? s : 1), 0) || c.children.length
        c.children.forEach((gc, j) => {
          children.push(gc)
          const w = (Number.isFinite(c.sizes[j]) && c.sizes[j] > 0) ? c.sizes[j] : 1
          sizesRaw.push(size * w / total)
          unitsRaw.push('fr')
          // Split the wrapper's limits like its size, so the group as a whole keeps them.
          minRaw.push(Math.max(c.minSizes?.[j] ?? 0, min * w / total))
          const own = c.maxSizes?.[j] || Infinity
          const strictest = Math.min(own, max * w / total || Infinity)
          maxRaw.push(strictest === Infinity ? 0 : strictest)
        })
        return
      }
    }
    children.push(c)
    sizesRaw.push(size)
    unitsRaw.push(unit)
    minRaw.push(min)
    maxRaw.push(max)
  })

  // Collapse single-child row/column (except at root — root preservation is intentional).
  if (!isRoot && children.length === 1) {
    return children[0]
  }

  const sizes = sizesRaw.map((s) => (Number.isFinite(s) && s > 0) ? s : 1)
  // units stays undefined (byte-identical to nodes without units) unless something in the
  // tree actually uses a non-fr unit.
  const units: SizeUnit[] | undefined = unitsRaw.some((u) => u !== 'fr') ? unitsRaw : undefined

  // Same for the limits: absent until some child has one.
  const minSizes = node.minSizes || minRaw.some((m) => m > 0) ? minRaw : undefined
  const maxSizes = node.maxSizes || maxRaw.some((m) => m > 0) ? maxRaw : undefined

  if (
    sameList(children, node.children) && sameList(sizes, node.sizes) && sameList(units, node.units) &&
    sameList(minSizes, node.minSizes) && sameList(maxSizes, node.maxSizes)
  ) {
    return node
  }

  // `units` is assigned explicitly (not conditionally spread) so a node that HAD
  // units but no longer needs any (e.g. its only non-fr child was dropped) doesn't
  // keep a stale units array carried over from the `...node` spread.
  return { ...node, children, sizes, units, minSizes, maxSizes }
}

const sameList = (a?: readonly unknown[], b?: readonly unknown[]): boolean =>
  a?.length === b?.length && (a ?? []).every((item, i) => item === b![i])
