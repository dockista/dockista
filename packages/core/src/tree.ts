import type { LayoutNode, RowNode, ColumnNode } from './types'

let counter = 0

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `dk-${Date.now()}-${++counter}`
}

export function findNode(root: LayoutNode, id: string): LayoutNode | undefined {
  if (root.id === id) return root
  if ('children' in root) {
    for (const child of root.children) {
      const found = findNode(child, id)
      if (found) return found
    }
  }
  return undefined
}

/** False if the node, or any panel or stack inside it, has `closable: false`. */
export function isClosable(node: LayoutNode): boolean {
  if ('closable' in node && node.closable === false) return false
  return !('children' in node) || (node.children as readonly LayoutNode[]).every(isClosable)
}

export function getParent(root: LayoutNode, id: string): LayoutNode | null {
  if (root.id === id) return null
  if ('children' in root) {
    for (const child of root.children) {
      if (child.id === id) return root
      const found = getParent(child, id)
      if (found) return found
    }
  }
  return null
}

export function getPath(root: LayoutNode, id: string): string[] {
  if (root.id === id) return [id]
  if ('children' in root) {
    for (const child of root.children) {
      const sub = getPath(child, id)
      if (sub.length > 0) return [root.id, ...sub]
    }
  }
  return []
}

export function collectIds(root: LayoutNode): Set<string> {
  const ids = new Set<string>()
  function walk(node: LayoutNode) {
    ids.add(node.id)
    if ('children' in node) {
      for (const child of node.children) walk(child)
    }
  }
  walk(root)
  return ids
}

export function mapNode(
  root: LayoutNode,
  id: string,
  fn: (node: LayoutNode) => LayoutNode,
): LayoutNode {
  if (root.id === id) return fn(root)
  if (!('children' in root)) return root
  const mapped = root.children.map((child) => mapNode(child, id, fn))
  if (mapped.every((c, i) => c === root.children[i])) return root
  return { ...root, children: mapped } as LayoutNode
}

export function removeNode(root: LayoutNode, id: string): LayoutNode | null {
  if (root.id === id) return null
  if (!('children' in root)) return root
  const mapped = root.children.map((child) => removeNode(child, id))
  const at = mapped.indexOf(null)
  if (at < 0) {
    return mapped.every((c, i) => c === root.children[i]) ? root : { ...root, children: mapped } as LayoutNode
  }

  const without = <T>(list: readonly T[]): T[] => list.filter((_, i) => i !== at)
  const children = without(mapped)
  if (root.type === 'stack') {
    if (children.length === 0 && !root.keepEmpty && !root.fill) return null
    const activeIndex = at <= root.activeIndex ? Math.max(0, root.activeIndex - 1) : root.activeIndex
    return { ...root, children, activeIndex } as LayoutNode
  }
  if (children.length === 0) return null
  const heir = heirOf(root, at)
  return {
    ...root,
    children,
    sizes: without(root.sizes.map((size, i) => (i === heir ? size + root.sizes[at] : size))),
    units: root.units && without(root.units),
    minSizes: root.minSizes && without(root.minSizes),
    maxSizes: root.maxSizes && without(root.maxSizes),
  } as LayoutNode
}

export const isFr = (node: RowNode | ColumnNode, index: number): boolean => (node.units?.[index] ?? 'fr') === 'fr'

const hasFill = (node: LayoutNode): boolean =>
  node.type === 'stack' ? node.fill === true : node.type !== 'panel' && node.children.some(hasFill)

/** The child that takes over the space when the one at `at` leaves: the main area, else the
 * one before it, else the one after it. -1 if nobody does. A px or % size is absolute and
 * never changes, and what is hidden neither leaves a gap nor can fill one. */
export function heirOf(node: RowNode | ColumnNode, at: number): number {
  const isFlexible = (i: number): boolean => isFr(node, i) && !isHidden(node.children[i])
  if (!isFlexible(at)) return -1
  const others = [...node.children.keys()].filter((i) => i !== at && isFlexible(i))
  return others.find((i) => hasFill(node.children[i])) ?? others.filter((i) => i < at).pop() ?? others[0] ?? -1
}

/** Nothing of it is shown. An empty stack is not hidden, it is a place to drop something. */
export function isHidden(node: LayoutNode): boolean {
  if ('hidden' in node && node.hidden) return true
  return 'children' in node && node.children.length > 0 && (node.children as readonly LayoutNode[]).every(isHidden)
}

/** Whether the splitter in front of each child can be seen. There is one between two visible
 * panes. If something between them is `snapped`, which means hidden until it is pulled out again,
 * it is the one that does that, and at the rim there is one for the same reason. */
export function splittersShown(hidden: readonly boolean[], snapped: readonly boolean[] = []): boolean[] {
  return hidden.map((isHidden, i) => {
    const last = hidden.lastIndexOf(false, i - 1)
    const before = i > 0 ? last : -1
    const next = hidden.indexOf(false, i)
    // The snapped pane this gap pulls out.
    const pulled = snapped.lastIndexOf(true, next < 0 ? hidden.length : next)
    if (before < 0) return !isHidden && i > 0 && pulled >= 0 && pulled < i
    return pulled > before ? i === pulled : !isHidden
  })
}

/** How small and how large a node may get in px, without what its tabs take. A stack has the
 * strictest limits of all its panels, so that nothing moves when another tab is opened. Hidden
 * nodes do not count. */
export function limitsOf(node: LayoutNode, axis: 'width' | 'height', splitterSize: number): { min: number; max: number } {
  if (node.type === 'panel') {
    const [min = 0, max = Infinity] = axis === 'width' ? [node.minWidth, node.maxWidth] : [node.minHeight, node.maxHeight]
    return { min, max: Math.max(min, max) }
  }
  if (node.type === 'stack' && node.mode === 'accordion' && axis === 'height') {
    // The open ones lie below each other. They share what there is, so none has a maximum.
    const open = node.children.filter((c, i) => !c.hidden && (node.open ? node.open.includes(c.id) : i === node.activeIndex))
    return { min: open.reduce((sum, c) => sum + (c.minHeight ?? 0), 0), max: Infinity }
  }
  const track = node.type === (axis === 'width' ? 'row' : 'column') ? (node as RowNode | ColumnNode) : undefined
  const parts = node.children.flatMap((child, i) => {
    if (isHidden(child)) return []
    const part = limitsOf(child, axis, splitterSize)
    const min = Math.max(part.min, track?.minSizes?.[i] ?? 0)
    return [{ min, max: Math.max(min, Math.min(part.max, track?.maxSizes?.[i] || Infinity)) }]
  })
  if (track && parts.length > 0) {
    const snapped = track.children.map((child) => child.type === 'stack' && child.snap === true && child.hidden === true)
    const splitters = splittersShown(track.children.map(isHidden), snapped).filter(Boolean).length * splitterSize
    return parts.reduce((sum, { min, max }) => ({ min: sum.min + min, max: sum.max + max }), { min: splitters, max: splitters })
  }
  const min = Math.max(0, ...parts.map((p) => p.min))
  return { min, max: Math.max(min, Math.min(...parts.map((p) => p.max))) }
}

/** Same values, where a missing key counts as undefined. */
export function shallowEqual<T extends object>(a: T, b: T): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof T>
  return [...keys].every((key) => a[key] === b[key])
}
