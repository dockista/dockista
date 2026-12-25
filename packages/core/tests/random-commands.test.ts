// Runs random commands on random layouts and checks what must hold after every one of them.
// The seeds are fixed, so a failure is repeatable: the output names seed, step and command.
import { expect, test } from 'vitest'
import { applyCommand, createHistory, createLayoutEngine, deserialize, serialize } from '../src'
import { rootsOf, stacksOf } from '../src/surfaces'
import { findNode } from '../src/tree'
import type { ColumnNode, LayoutCommand, LayoutNode, LayoutState, RowNode } from '../src'

const SEEDS = 3000
const STEPS = 25

type Random = () => number

function createRandom(seed: number): Random {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pick = <T>(random: Random, items: readonly T[]): T => items[Math.floor(random() * items.length)]

function walk(node: LayoutNode | null, visit: (node: LayoutNode, parent: LayoutNode | null) => void, parent: LayoutNode | null = null): void {
  if (!node) return
  visit(node, parent)
  if ('children' in node) node.children.forEach((child) => walk(child, visit, node))
}

function allNodes(tree: LayoutNode | LayoutState): LayoutNode[] {
  const nodes: LayoutNode[] = []
  for (const root of 'floating' in tree ? rootsOf(tree) : [tree]) walk(root, (node) => nodes.push(node))
  return nodes
}

const panelIds = (tree: LayoutNode | LayoutState) => allNodes(tree).filter((n) => n.type === 'panel').map((n) => n.id)

function randomTree(random: Random, depth: number, ids: { next: number }): any {
  const kind = random()
  const id = `n${ids.next++}`
  if (depth === 0 || kind < 0.4) {
    const count = 1 + Math.floor(random() * 3)
    return {
      type: 'stack', id, activeIndex: Math.floor(random() * count),
      children: Array.from({ length: count }, () => ({
        type: 'panel', id: `p${ids.next++}`, panelType: 't', title: 'x', panelState: { v: ids.next },
        ...(random() < 0.1 ? { closable: false } : {}),
        ...(random() < 0.15 ? { hidden: true, minWidth: 50, maxHeight: 400 } : {}),
      })),
      ...(random() < 0.1 ? { fill: true } : {}),
    }
  }
  const count = 2 + Math.floor(random() * 2)
  const useUnits = random() < 0.3
  const useMinSizes = random() < 0.4
  return {
    type: kind < 0.7 ? 'row' : 'column', id,
    children: Array.from({ length: count }, () => randomTree(random, depth - 1, ids)),
    sizes: Array.from({ length: count }, (_, i) =>
      useUnits && i > 0 && random() < 0.5 ? { size: 100 + i, unit: random() < 0.5 ? 'px' : '%' } : 1 + i),
    ...(useMinSizes ? { minSizes: Array.from({ length: count }, (_, i) => 10 * (i + 1) + ids.next) } : {}),
    ...(random() < 0.3 ? { maxSizes: Array.from({ length: count }, (_, i) => 200 * i) } : {}),
  }
}

function randomCommand(random: Random, state: LayoutState, ids: { next: number }): LayoutCommand {
  const nodes = allNodes(state)
  const others = [...state.floating.map((g) => g.id), ...stacksOf(state).flatMap((s) => (s.groups ?? []).map((g) => g.id))]
  const anyId = () => (others.length && random() < 0.2 ? pick(random, others) : nodes.length ? pick(random, nodes).id : 'none')
  const flag = () => pick(random, [true, false, undefined])
  const edge = () => pick(random, ['left', 'right', 'top', 'bottom'] as const)
  const position = () => pick(random, ['left', 'right', 'top', 'bottom', 'tab'] as const)
  const index = () => ({
    ...(random() < 0.3 ? { index: Math.floor(random() * 4) } : {}),
    ...(random() < 0.2 ? { activate: false } : {}),
    ...(random() < 0.2 ? { size: { size: 1 + random() * 200, unit: pick(random, ['fr', 'px', '%'] as const) } } : {}),
  })
  const containers = nodes.filter((n) => n.type === 'row' || n.type === 'column')
  const stacks = nodes.filter((n) => n.type === 'stack')

  switch (Math.floor(random() * 24)) {
    case 0:
      return { type: 'addPanel', targetId: anyId(), position: position(), panel: { panelType: 't' }, ...index() }
    case 1:
      return { type: 'removeNode', nodeId: anyId() }
    case 2:
    case 3:
    case 4:
      return { type: 'moveNode', sourceId: anyId(), targetId: anyId(), position: position(), ...index() }
    case 5: {
      const container = containers.length ? pick(random, containers) : null
      return { type: 'resizeNode', nodeId: container?.id ?? 'x', sizes: (container?.children ?? []).map(() => random() * 3) }
    }
    case 6: {
      const stack = stacks.length ? pick(random, stacks) : null
      return { type: 'setActivePanel', stackId: stack?.id ?? 'x', panelId: stack?.children.length ? pick(random, stack.children).id : 'x' }
    }
    case 7:
      return { type: 'maximize', nodeId: anyId() }
    case 8: {
      const panels = panelIds(state)
      return { type: 'focusPanel', nodeId: panels.length ? pick(random, panels) : null }
    }
    case 9:
      return { type: 'splitNode', nodeId: anyId(), into: random() < 0.5 ? 'row' : 'column', ratio: random() }
    case 10:
      return { type: 'detachNode', nodeId: anyId() }
    case 11:
      return {
        type: 'insertNode', node: randomTree(random, Math.floor(random() * 2), ids), targetId: anyId(), position: position(), ...index(),
        ...(random() < 0.5 ? { size: { size: 1 + random() * 200, unit: pick(random, ['fr', 'px', '%'] as const), minSize: random() * 50, maxSize: random() < 0.5 ? 300 : 0 } } : {}),
      }
    case 12:
    case 13:
      return { type: 'floatNode', nodeId: anyId(), bounds: { x: random() * 500, width: random() * 500 - 50 } }
    case 14:
      return random() < 0.5
        ? { type: 'setFloatingBounds', groupId: anyId(), bounds: { y: random() * 99, height: random() * 99 } }
        : { type: 'bringToFront', nodeId: anyId() }
    case 15:
    case 16:
      return { type: 'moveToEdge', nodeId: anyId(), edge: edge(), index: index().index }
    case 17:
      return { type: 'setEdge', edge: edge(), area: random() < 0.3 ? null : { size: random() * 300, collapsed: flag() } }
    case 18:
      return {
        type: 'updatePanel', nodeId: anyId(), patch: random() < 0.5 ? { hidden: flag() } : {
          pinned: flag(), ...(random() < 0.2 ? { floatable: flag() } : {}),
          render: pick(random, ['detach', 'lazy', undefined] as const), badge: `${ids.next}`, maxWidth: random() * 900 - 100,
        },
      }
    case 19:
      return {
        type: 'updateStack', nodeId: anyId(),
        patch: pick(random, [{ keepEmpty: flag(), hidden: flag() }, { groups: [] }, { open: [anyId(), anyId()], fill: flag() }]),
      }
    case 22:
      return { type: 'distributeSizes', nodeId: anyId() }
    case 21:
      return { type: 'dockNode', nodeId: anyId() }
    case 20: {
      const stack = stacks.length ? pick(random, stacks) : null
      const some = (stack?.children ?? []).filter(() => random() < 0.6).map((c) => c.id)
      return { type: 'groupPanels', panelIds: some, group: { id: `g${ids.next++}`, collapsed: random() < 0.3 } }
    }
    default:
      return random() < 0.5 ? { type: 'restore' } : { type: 'setPanelTitle', nodeId: anyId(), title: `t${random()}` }
  }
}

interface Step {
  seed: number
  step: number
  before: LayoutState
  command: LayoutCommand
  after: LayoutState
}

const steps: Step[] = []
for (let seed = 1; seed <= SEEDS; seed++) {
  const random = createRandom(seed)
  const ids = { next: 0 }
  let before = deserialize({ root: randomTree(random, 1 + (seed % 3), ids) })
  for (let step = 1; step <= STEPS; step++) {
    const command = randomCommand(random, before, ids)
    const after = applyCommand(before, command)
    steps.push({ seed, step, before, command, after })
    before = after
  }
}

function firstProblem(check: (step: Step) => string | null) {
  for (const step of steps) {
    const problem = check(step)
    if (problem) return { problem, seed: step.seed, step: step.step, command: step.command }
  }
  return null
}

function structureProblem(state: LayoutState): string | null {
  const byId = new Map<string, LayoutNode>()
  let problem: string | null = null
  const visit = (node: LayoutNode, parent: LayoutNode | null) => {
    if (byId.has(node.id)) problem = 'duplicate id'
    byId.set(node.id, node)
    if (node.type === 'row' || node.type === 'column') {
      const count = node.children.length
      if (node.sizes.length !== count) problem = 'sizes have the wrong length'
      if (node.minSizes && node.minSizes.length !== count) problem = 'minSizes have the wrong length'
      if (node.maxSizes && node.maxSizes.length !== count) problem = 'maxSizes have the wrong length'
      if (node.units && node.units.length !== count) problem = 'units have the wrong length'
      if (node.sizes.some((s) => !(Number.isFinite(s) && s > 0))) problem = 'unusable size'
      if (parent && count < 2) problem = 'nested container with fewer than two children'
      if (node.children.some((c) => c.type === 'panel')) problem = 'panel outside a stack'
    }
    if (node.type === 'stack') {
      if (node.children.some((c) => c.type !== 'panel')) problem = 'stack holds something other than panels'
      if (node.children.length && !node.children[node.activeIndex]) problem = 'activeIndex points at no tab'
      const isShown = (c?: LayoutNode) => c?.type === 'panel' && !c.hidden && !node.groups?.some((g) => g.collapsed && g.id === c.groupId)
      if (node.children.some(isShown) && !isShown(node.children[node.activeIndex])) problem = 'the active tab is hidden'
      if (node.open?.some((id) => !node.children.some((c) => c.id === id))) problem = 'an expanded panel is not in the stack'
      if (node.children.length === 0 && !node.keepEmpty && !node.fill && parent === null && node !== state.root) problem = 'empty floating group or edge'
      const firstUnpinned = node.children.findIndex((c) => !c.pinned)
      if (firstUnpinned >= 0 && node.children.slice(firstUnpinned).some((c) => c.pinned)) problem = 'pinned tab behind another one'
      const runs = node.children.map((c) => c.groupId).filter((g, i, all) => g !== undefined && g !== all[i - 1])
      if (new Set(runs).size !== runs.length) problem = 'tab group in several pieces'
      if ([...runs].sort().join() !== (node.groups ?? []).map((g) => g.id).sort().join()) problem = 'groups and their panels do not match'
    }
  }
  for (const root of rootsOf(state)) walk(root, visit)
  if (state.floating.some((g) => g.root.type === 'panel')) problem = 'floating panel without a stack'
  if (state.maximizedNodeId !== null && byId.get(state.maximizedNodeId)?.type !== 'stack') problem = 'maximized node is not a stack in the tree'
  if (state.focusedNodeId !== null && !byId.has(state.focusedNodeId)) problem = 'focused node is not in the tree'
  return problem
}

test('the tree stays valid, and the maximized and the focused node exist', () => {
  expect(firstProblem(({ after }) => structureProblem(after))).toBeNull()
})

test('no panel disappears unless it is removed or detached', () => {
  expect(firstProblem(({ before, after, command }) => {
    if (command.type === 'removeNode' || command.type === 'detachNode' || command.type === 'setEdge') return null
    const left = new Set(panelIds(after))
    const lost = panelIds(before).find((id) => !left.has(id))
    return lost ? `lost ${lost}` : null
  })).toBeNull()
})

test('an added or inserted panel is in the tree afterwards', () => {
  expect(firstProblem(({ before, after, command }) => {
    if (after === before || (command.type !== 'addPanel' && command.type !== 'insertNode')) return null
    const added = command.type === 'addPanel' ? 1 : panelIds(command.node as LayoutNode).length
    return panelIds(after).length === panelIds(before).length + added ? null : 'the new panel is missing'
  })).toBeNull()
})

test('removeNode never removes a panel with closable: false', () => {
  expect(firstProblem(({ before, after, command }) => {
    if (command.type !== 'removeNode' && command.type !== 'setEdge') return null
    const left = new Set(panelIds(after))
    const lost = allNodes(before).find((n) => n.type === 'panel' && n.closable === false && !left.has(n.id))
    return lost ? `removed ${lost.id}` : null
  })).toBeNull()
})

const tracksIn = (tree: LayoutNode | null) =>
  (tree ? allNodes(tree) : []).filter((n): n is RowNode | ColumnNode => n.type === 'row' || n.type === 'column')
const isFr = (node: RowNode | ColumnNode, i: number) => (node.units?.[i] ?? 'fr') === 'fr'
const isClose = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(a, b)

test('when a node leaves, at most one other gets its space', () => {
  let checked = 0
  expect(firstProblem(({ before, after, command }) => {
    if (command.type !== 'removeNode' && command.type !== 'detachNode' && command.type !== 'floatNode') return null
    for (const now of tracksIn(after.root)) {
      const was = before.root && findNode(before.root, now.id)
      if (was?.type !== now.type) continue
      const { children, sizes } = was as RowNode
      const at = children.findIndex((c) => !now.children.some((n) => n.id === c.id))
      // Only a node has left, and nothing was merged into its row or column.
      if (children.length !== now.children.length + 1 || now.children.some((c) => !children.some((n) => n.id === c.id))) continue
      checked++
      const gains = children.flatMap((c, i) => {
        const size = now.sizes[now.children.findIndex((n) => n.id === c.id)]
        return i === at || size === sizes[i] ? [] : [size - sizes[i]]
      })
      if (gains.length > 1 || (gains.length === 1 && !isClose(gains[0], sizes[at]))) return `${sizes} became ${now.sizes}`
      if (!isFr(was as RowNode, at) && gains.length > 0) return 'space for a node with a px or % size'
    }
    return null
  })).toBeNull()
  expect(checked).toBeGreaterThan(500)
})

test('a node that floats and docks again has its old size, and so has everything else', () => {
  let checked = 0
  expect(firstProblem(({ before, after, command }) => {
    const group = after.floating[after.floating.length - 1]
    if (command.type !== 'floatNode' || after.floating.length === before.floating.length || !group.home) return null
    const { root } = applyCommand(after, { type: 'dockNode', nodeId: group.id })
    for (const was of tracksIn(before.root)) {
      const now = findNode(root!, was.id) as RowNode | undefined
      if (now?.children.length !== was.children.length) continue
      checked++
      if (!was.sizes.every((s, i) => isClose(s, now.sizes[i]) && isFr(was, i) === isFr(now, i))) return `${was.sizes} became ${now.sizes}`
      if (!was.maxSizes?.every((m, i) => m === (now.maxSizes?.[i] ?? 0)) && was.maxSizes) return 'another maximum'
    }
    return null
  })).toBeNull()
  expect(checked).toBeGreaterThan(500)
})

test('a saved layout loads as the same layout', () => {
  expect(firstProblem(({ seed, step, after }) => {
    // A thousand of them are enough, comparing whole layouts is slow.
    if (step !== STEPS || seed % 3 !== 0) return null
    // The order of the keys does not matter.
    const sorted = (value: unknown) => JSON.stringify(value, (_key, v) =>
      (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v))
    const saved = sorted(serialize(after))
    return sorted(serialize(deserialize(JSON.parse(saved)))) === saved ? null : 'differs after saving and loading'
  })).toBeNull()
})

test('undoing every step leads back to the start, redoing them to the end', () => {
  // Which panels share a stack, in which order. Not which of them is active: a step that did
  // nothing but open a tab is not taken back, like any other tab switch.
  const shape = (state: LayoutState) =>
    JSON.stringify(rootsOf(state), (key, value) => (['activeIndex', 'open', 'badge'].includes(key) || (['panelState', 'title', 'id'].includes(key) && value !== null && typeof value !== 'object' && !String(value).startsWith('p')) ? undefined : value))
  for (let seed = 1; seed <= 300; seed++) {
    const random = createRandom(seed)
    const ids = { next: 0 }
    const engine = createLayoutEngine({ root: randomTree(random, 1 + (seed % 3), ids) })
    const history = createHistory(engine, { depth: 100, coalesceMs: -1 })
    const start = shape(engine.getState())
    for (let step = 0; step < 15; step++) {
      const command = randomCommand(random, engine.getState(), ids)
      // Detached panels do not come back, and a tab switch is not a step.
      if (command.type === 'detachNode' || command.type === 'setActivePanel') continue
      engine.dispatch(command)
      engine.flush()
    }
    const end = shape(engine.getState())
    while (history.undo());
    expect(shape(engine.getState()), `seed ${seed}, undo`).toBe(start)
    while (history.redo());
    expect(shape(engine.getState()), `seed ${seed}, redo`).toBe(end)
    engine.destroy()
  }
  // Takes a second, but several times as long on a busy machine.
}, 30_000)
