import type {
  EdgeArea, EdgeAreaConfig, EdgeName, FloatingGroup, FloatingPlace, HomePlace, LayoutConfig, LayoutState, LayoutNode, LayoutNodeConfig,
  LayoutSettings, PanelNodeConfig, PanelNode, PanelPatch, SizeSpec, SizeUnit, StackNodeConfig, StackPatch, TabGroup,
} from './types'
import { DEFAULT_SETTINGS } from './defaults'
import { generateId } from './tree'
import { enforceInvariants } from './invariants'
import { EDGES } from './surfaces'

export const CURRENT_SCHEMA_VERSION = 1

// Far above any real layout. They keep a damaged or hostile file from overflowing the call
// stack or freezing the page.
const MAX_DEPTH = 64
const MAX_NODES = 5000

/** Throws if a layout with one more node on this level is too large. */
function checkRoom(nodeCount: number, depth: number): void {
  if (depth > MAX_DEPTH) throw new Error(`Layout is nested deeper than ${MAX_DEPTH} levels`)
  if (nodeCount >= MAX_NODES) throw new Error(`Layout has more than ${MAX_NODES} nodes`)
}

export function checkLimits(roots: readonly LayoutNode[]): void {
  let count = 0
  const visit = (node: LayoutNode, depth: number): void => {
    checkRoom(count++, depth)
    if ('children' in node) for (const child of node.children) visit(child, depth + 1)
  }
  for (const root of roots) visit(root, 1)
}

const SIZE_UNITS: readonly unknown[] = ['fr', 'px', '%'] satisfies SizeUnit[]
const HEADER_POSITIONS: readonly unknown[] = ['top', 'bottom', 'left', 'right'] satisfies LayoutSettings['headerPosition'][]

export function isSizeUnit(unit: unknown): unit is SizeUnit {
  return SIZE_UNITS.includes(unit)
}

export function deserialize(config: LayoutConfig): LayoutState {
  return readLayout(config)
}

function readLayout(config: LayoutConfig, problems?: string[]): LayoutState {
  if (config === null || typeof config !== 'object') throw new Error('Layout config is not an object')
  // Layouts saved without a version count as version 1.
  if (config.schemaVersion != null && config.schemaVersion > CURRENT_SCHEMA_VERSION) {
    throw new Error(`Unsupported layout schema version ${config.schemaVersion}`)
  }
  // Structural invariants on load: drop-empty, flatten, auto-wrap, size fixups. This also
  // drops a maximized or focused id that does not fit the finished tree.
  const ctx: ReadContext = { ids: new Set(), problems }
  return enforceInvariants({
    root: config.root ? readNode(config.root, ctx) : null,
    floating: readFloating(config.floating, ctx),
    edges: readEdges(config.edges, ctx),
    settings: readSettings(config.settings),
    maximizedNodeId: readId(config.maximizedNodeId),
    focusedNodeId: readId(config.focusedNodeId),
  })
}

/** Ids are compared as strings everywhere, so a number from a saved layout becomes one. */
function readId(id: unknown): string | null {
  return id == null || id === '' ? null : String(id)
}

/** Runs `read`. While repairing, a defect costs only this one item instead of the layout. */
function attempt<T>(ctx: ReadContext, read: () => T): T[] {
  try {
    return [read()]
  } catch (err) {
    if (!ctx.problems) throw err
    ctx.problems.push(errorMessage(err))
    return []
  }
}

function readFloating(input: LayoutConfig['floating'], ctx: ReadContext): FloatingGroup[] {
  if (input == null) return []
  if (!Array.isArray(input)) return attempt(ctx, () => { throw new Error('Layout "floating" is not an array') })
  return input.flatMap((group) =>
    attempt(ctx, () => {
      if (!group?.root) throw new Error('Floating group without a root')
      const id = takeId(group.id, ctx)
      const home = readTarget(group.home)
      return { id, root: readNode(group.root, ctx), ...readPlace(group), ...(home ? { home } : {}) }
    }))
}

function readTarget(input: HomePlace | undefined): HomePlace | undefined {
  if (!input || !isString(input.targetId) || !['left', 'right', 'top', 'bottom', 'tab'].includes(input.position)) return undefined
  return { ...input, neighbourSize: isPx(input.neighbourSize) ? input.neighbourSize : undefined }
}

type Place = Pick<FloatingGroup, 'x' | 'y' | 'width' | 'height' | 'anchorX' | 'anchorY'>
const DEFAULT_PLACE: Place = { x: 40, y: 40, width: 400, height: 300 }

/** Unusable values keep what `current` says. */
export function readPlace(input: FloatingPlace = {}, current = DEFAULT_PLACE): Place {
  const usable = (key: 'x' | 'y' | 'width' | 'height'): boolean => Number.isFinite(input[key])
  const px = (key: 'x' | 'y' | 'width' | 'height'): number => (usable(key) ? input[key]! : current[key])
  // Any position is fine: only the renderer knows how large the layout is.
  return {
    x: px('x'), y: px('y'), width: Math.max(1, px('width')), height: Math.max(1, px('height')),
    // An anchor says what the number means, so it always comes from the same source.
    anchorX: (usable('x') ? input : current).anchorX === 'right' ? 'right' : undefined,
    anchorY: (usable('y') ? input : current).anchorY === 'bottom' ? 'bottom' : undefined,
  }
}

function readEdges(input: LayoutConfig['edges'], ctx: ReadContext): LayoutState['edges'] {
  const edges: { [name in EdgeName]?: EdgeArea } = {}
  for (const name of EDGES) {
    const config = input?.[name]
    if (config) for (const area of attempt(ctx, () => readEdge(config, ctx))) edges[name] = area
  }
  return edges
}

export const DEFAULT_EDGE_SIZE = 240

export function readEdge(config: EdgeAreaConfig, ctx: ReadContext, current?: EdgeArea): EdgeArea {
  const stack = config.stack
    ? readNode(config.stack, ctx)
    : (current?.stack ?? readNode({ type: 'stack', children: [], keepEmpty: true }, ctx))
  if (stack.type !== 'stack') throw new Error('An edge area can only contain a stack')
  const value = <K extends keyof EdgeAreaConfig & keyof EdgeArea>(key: K): unknown =>
    key in config ? config[key] : current?.[key]
  const size = value('size')
  return {
    stack,
    size: typeof size === 'number' && Number.isFinite(size) && size > 0 ? size : (current?.size ?? DEFAULT_EDGE_SIZE),
    minSize: readLimit(value('minSize') as number | undefined),
    maxSize: readLimit(value('maxSize') as number | undefined),
    collapsed: value('collapsed') === true,
    autoHide: value('autoHide') === true || undefined,
  }
}

// Field by field: an explicit undefined (an optional prop passed on) or an unknown value
// from a saved layout means the fallback, not "off".
export function readSettings(
  input: Partial<LayoutSettings> | null | undefined,
  fallback: LayoutSettings = DEFAULT_SETTINGS,
): LayoutSettings {
  const flag = (key: 'showHeaders' | 'tabReorder' | 'constrainDrag' | 'locked'): boolean =>
    typeof input?.[key] === 'boolean' ? input[key] : fallback[key]
  return {
    showHeaders: flag('showHeaders'),
    headerPosition: input?.headerPosition && HEADER_POSITIONS.includes(input.headerPosition)
      ? input.headerPosition
      : fallback.headerPosition,
    tabReorder: flag('tabReorder'),
    constrainDrag: flag('constrainDrag'),
    locked: flag('locked'),
  }
}

/** Non-throwing deserialize wrapper. */
export function tryDeserialize(config: LayoutConfig): { state: LayoutState } | { error: Error } {
  try {
    return { state: deserialize(config) }
  } catch (e) {
    return { error: e instanceof Error ? e : new Error(String(e)) }
  }
}

/**
 * Rescues what is usable in a damaged layout. Never throws. A node that cannot be read is
 * left out, a node with an id that is already taken gets a new one, and each case is
 * described in `problems`. The returned config always loads; its root is null if nothing
 * could be rescued, or if the layout was saved by a newer version.
 */
export function repairLayout(config: unknown): { config: LayoutConfig; problems: string[] } {
  const problems: string[] = []
  try {
    return { config: serialize(readLayout(config as LayoutConfig, problems)), problems }
  } catch (err) {
    problems.push(errorMessage(err))
    return { config: { root: null }, problems }
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

type Fields<T> = { [K in keyof T]-?: (value: unknown) => boolean }

const isBoolean = (v: unknown): boolean => typeof v === 'boolean'
const isString = (v: unknown): boolean => typeof v === 'string'
const isPx = (v: unknown): boolean => Number.isFinite(v) && (v as number) > 0
const oneOf = (...values: unknown[]) => (v: unknown): boolean => values.includes(v)

const PANEL_FIELDS: Fields<Omit<PanelPatch, 'title'>> = {
  closable: isBoolean, pinned: isBoolean, movable: isBoolean, floatable: isBoolean,
  groupId: isString, icon: isString, tabType: isString,
  hidden: isBoolean, render: oneOf('detach', 'lazy'), badge: isString,
  minWidth: isPx, minHeight: isPx, maxWidth: isPx, maxHeight: isPx,
}
const STACK_FIELDS: Fields<Omit<StackPatch, 'groups' | 'open'>> = {
  closable: isBoolean, keepEmpty: isBoolean, maximizable: isBoolean, hidden: isBoolean, fill: isBoolean, snap: isBoolean,
  locked: oneOf(true, false, 'no-drop'),
  header: oneOf(...HEADER_POSITIONS, 'none'),
  mode: oneOf('tabs', 'accordion'),
}

/** The optional fields that are set to something valid. The one place that knows them, for
 * loading, saving and changing. */
function readFields<T extends object>(input: T, fields: Fields<T>): T {
  const result = {} as T
  for (const key in fields) if (fields[key](input[key])) result[key] = input[key]
  return result
}

export const readPanelOptions = (input: PanelPatch) => readFields(input, PANEL_FIELDS as Fields<PanelPatch>)

export function readStackOptions(input: StackPatch): StackPatch {
  const options = readFields(input, STACK_FIELDS as Fields<StackPatch>)
  const groups = Array.isArray(input.groups) ? input.groups.flatMap(readGroup) : []
  if (groups.length > 0) options.groups = groups
  // An empty list is not the same as none: then nothing is expanded.
  if (Array.isArray(input.open)) options.open = input.open.filter(isString)
  return options
}

function readGroup(group: Partial<TabGroup> | null): TabGroup[] {
  if (!group || !isString(group.id)) return []
  return [{
    id: group.id!,
    title: isString(group.title) ? group.title! : '',
    ...(isString(group.color) ? { color: group.color } : {}),
    ...(group.collapsed === true ? { collapsed: true } : {}),
    ...(group.data === undefined ? {} : { data: structuredClone(group.data) }),
  }]
}

interface ReadContext {
  /** Every id in use, including those of a tree the node is about to be put into. */
  ids: Set<string>
  /** If set, defects are described here and skipped instead of thrown. */
  problems?: string[]
}

function takeId(wanted: unknown, ctx: ReadContext): string {
  let id = readId(wanted) ?? generateId()
  if (ctx.ids.has(id)) {
    const message = `Duplicate IDs detected in layout config: "${id}"`
    if (!ctx.problems) throw new Error(message)
    ctx.problems.push(message)
    id = generateId()
  }
  ctx.ids.add(id)
  return id
}

export function readNode(config: LayoutNodeConfig, ctx: ReadContext, depth = 1): LayoutNode {
  if (config === null || typeof config !== 'object') throw new Error('Layout node is not an object')
  checkRoom(ctx.ids.size, depth)
  const id = takeId(config.id, ctx)

  switch (config.type) {
    case 'panel':
      if (!config.panelType) throw new Error(`Component node ${id} missing panelType`)
      return {
        id, type: 'panel',
        panelType: config.panelType,
        // clone so mutating the caller's config object after deserialize can't
        // corrupt the engine's stored snapshot (panelState must be cloneable).
        panelState: config.panelState === undefined ? {} : structuredClone(config.panelState),
        title: config.title ?? config.panelType,
        ...readPanelOptions(config),
      }
    case 'stack': {
      const children = readChildren(config, id, ctx, depth)
      const tabs = children.filter((c): c is { node: PanelNode; index: number } => c.node.type === 'panel')
      if (tabs.length !== children.length) {
        const message = `Stack node ${id}: non-component children were filtered out`
        if (ctx.problems) ctx.problems.push(message)
        else console.warn(message)
      }
      // The saved index counts the saved children, so look for the tab that had it (or the
      // next one). Not a number: the first tab.
      const saved = Math.trunc(Number(config.activeIndex)) || 0
      const active = tabs.findIndex((c) => c.index >= saved)
      return {
        id, type: 'stack',
        children: tabs.map((c) => c.node),
        activeIndex: active >= 0 ? active : Math.max(0, tabs.length - 1),
        ...readStackOptions(config),
      }
    }
    case 'row':
    case 'column': {
      const children = readChildren(config, id, ctx, depth)
      const tracks = children.map((c) => readTrack(config.sizes?.[c.index]))
      // A spec's own minSize takes precedence over the parallel minSizes[] array.
      const mins = children.map((c, i) => tracks[i].minSize ?? readLimit(config.minSizes?.[c.index]))
      const maxs = children.map((c, i) => tracks[i].maxSize ?? readLimit(config.maxSizes?.[c.index]))
      return {
        id, type: config.type,
        children: children.map((c) => c.node),
        sizes: tracks.map((t) => t.size),
        minSizes: mins.some((m) => m !== undefined) ? mins.map((m) => m ?? 0) : undefined,
        maxSizes: maxs.some((m) => m !== undefined) ? maxs.map((m) => m ?? 0) : undefined,
        units: tracks.map((t) => t.unit),
      }
    }
    default:
      throw new Error(`Unknown node type "${(config as { type?: unknown }).type}" at id ${id}`)
  }
}

// `index` is the position in the config. The sizes, their limits and the active tab
// refer to it, and it differs from the position in the result once a child was skipped.
function readChildren(
  config: { type: string; children: LayoutNodeConfig[] },
  id: string,
  ctx: ReadContext,
  depth: number,
): { node: LayoutNode; index: number }[] {
  if (!Array.isArray(config.children)) throw new Error(`${config.type} node ${id} missing children array`)
  const children = config.children.flatMap((child, index) => {
    // A panel directly in a row or column gets a stack around it, which counts as well.
    const isWrapped = config.type !== 'stack' && child?.type === 'panel'
    if (isWrapped) ctx.ids.add(generateId())
    return attempt(ctx, () => ({ node: readNode(child, ctx, depth + (isWrapped ? 2 : 1)), index }))
  })
  if (children.length === 0 && config.children.length > 0) {
    throw new Error(`${config.type} node ${id} has no usable children`)
  }
  return children
}

export interface Track {
  size: number
  unit: SizeUnit
  minSize: number | undefined
  maxSize: number | undefined
}

/** A sizes[] entry, checked. An unusable size counts as 1, one with an unknown unit as 1fr. */
export function readTrack(entry: number | SizeSpec | null | undefined): Track {
  const spec: Partial<SizeSpec> = typeof entry === 'object' ? (entry ?? {}) : { size: entry }
  const unit = spec.unit ?? 'fr'
  const usable = isSizeUnit(unit) && Number.isFinite(spec.size) && spec.size! > 0
  return {
    size: usable ? spec.size! : 1,
    unit: isSizeUnit(unit) ? unit : 'fr',
    minSize: readLimit(spec.minSize),
    maxSize: readLimit(spec.maxSize),
  }
}

function readLimit(value: number | null | undefined): number | undefined {
  if (value == null) return undefined
  return Number.isFinite(value) && value >= 0 ? value : 0
}

export interface SerializeOptions {
  // called once per PanelNode right before it's snapshotted, so a component
  // that manages its own live state (scroll position, cursor, form data, ...) can
  // contribute the CURRENT state at save time instead of whatever was last pushed
  // through setPanelState. Omitted entirely, or undefined for a node: the
  // stored panelState is used. A provider that throws for one node, or returns
  // something that cannot be copied, is isolated to just that node (falls back to its
  // stored panelState) and never aborts the rest of the save.
  collectState?: (node: PanelNode) => unknown
}

export function serialize(state: LayoutState, options?: SerializeOptions): LayoutConfig {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    root: state.root ? serializeNode(state.root, options) : null,
    ...(state.floating.length > 0
      ? { floating: state.floating.map((group) => ({ ...group, root: serializeNode(group.root, options) })) }
      : {}),
    ...(Object.keys(state.edges).length > 0 ? { edges: serializeEdges(state.edges, options) } : {}),
    settings: { ...state.settings },
    maximizedNodeId: state.maximizedNodeId,
    focusedNodeId: state.focusedNodeId,
  }
}

function serializeEdges(edges: LayoutState['edges'], options?: SerializeOptions): LayoutConfig['edges'] {
  const result: NonNullable<LayoutConfig['edges']> = {}
  for (const name of EDGES) {
    const area = edges[name]
    if (area) result[name] = { ...area, stack: serializeNode(area.stack, options) as StackNodeConfig }
  }
  return result
}

/** A single panel, stack, row or column with everything in it, as `insertNode` takes it. */
export function serializeNode(node: LayoutNode, options?: SerializeOptions): LayoutNodeConfig {
  switch (node.type) {
    case 'panel': {
      // clone so mutating the config after serialize can't corrupt the node the
      // engine still holds (panelState must be cloneable).
      let panelState: unknown
      try {
        const collected = options?.collectState?.(node)
        panelState = structuredClone(collected === undefined ? node.panelState : collected)
      } catch (err) {
        console.error(`[dockista] could not collect the state of component ${node.id}, falling back to stored state:`, err)
        panelState = structuredClone(node.panelState)
      }
      return { ...node, panelState }
    }
    case 'stack':
      return {
        ...node,
        children: node.children.map((c) => serializeNode(c, options)) as PanelNodeConfig[],
        ...(node.groups ? { groups: node.groups.map((g) => ({ ...g })) } : {}),
        ...(node.open ? { open: [...node.open] } : {}),
      }
    case 'row':
    case 'column': {
      // only serialize per-child {size, unit, minSize, maxSize} specs when the node
      // actually carries units -- a legacy all-fr row still emits the exact bare
      // number[] form it always has.
      const sizes = node.units
        ? node.sizes.map((s, i): number | SizeSpec => {
            const minSize = node.minSizes?.[i]
            const maxSize = node.maxSizes?.[i]
            return {
              size: s, unit: node.units![i] ?? 'fr',
              ...(minSize != null ? { minSize } : {}), ...(maxSize != null ? { maxSize } : {}),
            }
          })
        : [...node.sizes]
      return {
        type: node.type, id: node.id,
        children: node.children.map((c) => serializeNode(c, options)),
        sizes,
        minSizes: node.minSizes && [...node.minSizes],
        maxSizes: node.maxSizes && [...node.maxSizes],
      }
    }
  }
}
