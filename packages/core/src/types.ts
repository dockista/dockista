// packages/core/src/types.ts

export type NodeType = 'row' | 'column' | 'stack' | 'panel'
export type DropPosition = 'left' | 'right' | 'top' | 'bottom' | 'tab'
export type Unsubscribe = () => void
/** Per-child track unit. Omitted everywhere means 'fr' for every child. */
export type SizeUnit = 'fr' | 'px' | '%'
export type EdgeName = 'left' | 'right' | 'top' | 'bottom'

// --- Runtime State Model ---

export interface LayoutState {
  root: LayoutNode | null
  /** Groups that float above the layout, from back to front. */
  floating: readonly FloatingGroup[]
  /** Areas at the rim that stay there while the layout between them changes. */
  edges: { readonly [name in EdgeName]?: EdgeArea }
  settings: LayoutSettings
  maximizedNodeId: string | null
  focusedNodeId: string | null
}

export type LayoutNode = RowNode | ColumnNode | StackNode | PanelNode

/** A place next to or in another node. */
export interface DockTarget {
  readonly targetId: string
  readonly position: DropPosition
  readonly index?: number
  readonly size?: number | SizeSpec
}

/** Position and size in px, relative to the layout. */
export interface Bounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The place a floating group came from. */
export interface HomePlace extends DockTarget {
  /** The size of the neighbour that took over the space, from before it did. With it that
   * neighbour gives the space back. */
  readonly neighbourSize?: number
}

export interface FloatingGroup extends Bounds {
  readonly id: string
  /** `x` and `y` count from this side to the same side of the group. Without it from the left
   * and the top. A group near the right edge stays there when the layout gets wider. */
  readonly anchorX?: 'right'
  readonly anchorY?: 'bottom'
  /** Where `dockNode` puts it back. */
  readonly home?: HomePlace
  /** Usually one stack. Docking inside the group splits it like the main layout. */
  readonly root: LayoutNode
}

/** Fields left out keep their value. A new `x` or `y` without its anchor counts from the left
 * or the top. */
export type FloatingPlace = Partial<Pick<FloatingGroup, 'x' | 'y' | 'width' | 'height' | 'anchorX' | 'anchorY'>>

export interface EdgeArea {
  readonly stack: StackNode
  /** Width at the left and right, height at the top and bottom, in px. Kept while collapsed. */
  readonly size: number
  readonly minSize?: number
  readonly maxSize?: number
  /** Only the tabs are visible. */
  readonly collapsed: boolean
  /** While collapsed, a click on a tab shows its panel above the layout instead of opening
   * the area. */
  readonly autoHide?: boolean
}

export interface RowNode {
  readonly id: string
  readonly type: 'row'
  readonly children: readonly LayoutNode[]
  readonly sizes: readonly number[]
  /** The minimum of each child in px, whatever unit its size has. 0 means none. */
  readonly minSizes?: readonly number[]
  /** The maximum of each child in px, whatever unit its size has. 0 means none. */
  readonly maxSizes?: readonly number[]
  /** sizes[i]'s unit. Undefined (the default) means every child is 'fr'. */
  readonly units?: readonly SizeUnit[]
}

export interface ColumnNode {
  readonly id: string
  readonly type: 'column'
  readonly children: readonly LayoutNode[]
  readonly sizes: readonly number[]
  /** See RowNode.minSizes. */
  readonly minSizes?: readonly number[]
  /** See RowNode.maxSizes. */
  readonly maxSizes?: readonly number[]
  readonly units?: readonly SizeUnit[]
}

export interface StackNode {
  readonly id: string
  readonly type: 'stack'
  readonly children: readonly PanelNode[]
  readonly activeIndex: number
  readonly closable?: boolean
  /** true: nothing can be dropped on the tabs or the middle, only beside it. 'no-drop':
   * nothing can be dropped here at all. Commands are not limited. */
  readonly locked?: boolean | 'no-drop'
  /** The user can hide it by dragging the splitter beside it past its smallest size, and pull it
   * out again there. */
  readonly snap?: boolean
  /** Stays in the layout when its last panel leaves. */
  readonly keepEmpty?: boolean
  readonly maximizable?: boolean
  /** Not shown. It keeps its place and its size. */
  readonly hidden?: boolean
  /** The main area: it takes the space others give up, and stays when it is empty. */
  readonly fill?: boolean
  /** Where the tabs are. Without it `settings.headerPosition` applies. */
  readonly header?: LayoutSettings['headerPosition'] | 'none'
  /** 'accordion' shows the panels below each other, each with its own header. */
  readonly mode?: 'tabs' | 'accordion'
  /** The ids of the panels that are expanded in mode 'accordion'. Without it only the active
   * one is. */
  readonly open?: readonly string[]
  readonly groups?: readonly TabGroup[]
}

/** A named, coloured set of neighbouring tabs. Panels refer to it with `groupId`. A group
 * without panels disappears. Its id works in `moveNode`, `floatNode`, `moveToEdge` and
 * `removeNode` and stands for all its panels. */
export interface TabGroup {
  readonly id: string
  readonly title: string
  /** Any CSS colour, or a name the renderer knows. */
  readonly color?: string
  readonly collapsed?: boolean
  /** JSON data of the application, for example for its own drawing of the group. */
  readonly data?: unknown
}

export interface PanelNode {
  readonly id: string
  readonly type: 'panel'
  readonly panelType: string
  /** JSON data: plain objects, arrays, strings, finite numbers, booleans and null. It is
   * copied with structuredClone on the way in and out, so a function, a DOM node or a
   * reactive proxy throws. Map, Set, Date and BigInt can be copied but do not survive
   * JSON.stringify, so they are lost or fail when the layout is saved. */
  readonly panelState: unknown
  readonly title: string
  readonly closable?: boolean
  /** Pinned tabs come first in their stack and never move behind others. */
  readonly pinned?: boolean
  /** false: the tab cannot be dragged. */
  readonly movable?: boolean
  /** false: the panel cannot be made to float. */
  readonly floatable?: boolean
  /** The tab group of the stack this panel belongs to. */
  readonly groupId?: string
  /** Name of an icon the renderer knows. */
  readonly icon?: string
  /** Name of a registered tab, if the tab is not the built-in one. */
  readonly tabType?: string
  /** Not shown. Its tab keeps its place. `setActivePanel` shows it again. */
  readonly hidden?: boolean
  /** Without it the panel stays in the document while its tab is in the back. 'detach' takes
   * it out of the document while it is not visible, 'lazy' creates it when it is shown for the
   * first time. */
  readonly render?: 'detach' | 'lazy'
  /** A short text shown in the tab, like a number of messages. */
  readonly badge?: string
  /** Limits in px. A stack keeps to the strictest ones of all its panels. */
  readonly minWidth?: number
  readonly minHeight?: number
  readonly maxWidth?: number
  readonly maxHeight?: number
}

/** The optional properties of a panel. Setting one to undefined removes it. */
export type PanelPatch = Patch<Omit<PanelNode, 'id' | 'type' | 'panelType' | 'panelState'>>
/** The optional properties of a stack. Setting one to undefined removes it. */
export type StackPatch = Patch<Omit<StackNode, 'id' | 'type' | 'children' | 'activeIndex'>>
type Patch<T> = { -readonly [K in keyof T]?: T[K] }

export interface LayoutSettings {
  readonly showHeaders: boolean
  readonly headerPosition: 'top' | 'bottom' | 'left' | 'right'
  /** Whether tabs can be dragged at all, also to other stacks. Moving a tab with the
   * keyboard and dragging new panels in work either way. */
  readonly tabReorder: boolean
  /** Keeps the label at the pointer inside the layout during a drag. It does not change
   * where a panel can be dropped: releasing outside the layout always cancels the drag. */
  readonly constrainDrag: boolean
  /** Nothing can be dragged, resized or closed by the user. */
  readonly locked: boolean
}

// --- Config Types (Input/Output) ---

export interface LayoutConfig {
  schemaVersion?: number
  root?: LayoutNodeConfig | null
  floating?: FloatingGroupConfig[]
  edges?: { [name in EdgeName]?: EdgeAreaConfig }
  settings?: Partial<LayoutSettings>
  maximizedNodeId?: string | null
  focusedNodeId?: string | null
}

export interface FloatingGroupConfig extends Partial<Bounds> {
  id?: string
  anchorX?: 'right'
  anchorY?: 'bottom'
  home?: HomePlace
  root: LayoutNodeConfig
}

/** Without a `stack` the area starts empty and stays when its last panel leaves. */
export interface EdgeAreaConfig {
  stack?: StackNodeConfig
  size?: number
  minSize?: number
  maxSize?: number
  collapsed?: boolean
  autoHide?: boolean
}

export type LayoutNodeConfig =
  | RowNodeConfig
  | ColumnNodeConfig
  | StackNodeConfig
  | PanelNodeConfig

/** A child's sizes[] entry: either a bare fr number, or a spec naming its unit plus an
 * optional minSize and maxSize in px, whatever the unit. 0 means none. */
export interface SizeSpec {
  size: number
  unit?: SizeUnit
  minSize?: number
  maxSize?: number
}

export interface RowNodeConfig {
  type: 'row'
  id?: string
  children: LayoutNodeConfig[]
  sizes?: (number | SizeSpec)[]
  /** See RowNode.minSizes. A minSize in `sizes` takes precedence. */
  minSizes?: number[]
  /** See RowNode.maxSizes. A maxSize in `sizes` takes precedence. */
  maxSizes?: number[]
}

export interface ColumnNodeConfig {
  type: 'column'
  id?: string
  children: LayoutNodeConfig[]
  sizes?: (number | SizeSpec)[]
  /** See RowNodeConfig.minSizes. */
  minSizes?: number[]
  /** See RowNodeConfig.maxSizes. */
  maxSizes?: number[]
}

export interface StackNodeConfig extends StackPatch {
  type: 'stack'
  id?: string
  children: PanelNodeConfig[]
  activeIndex?: number
}

export interface PanelNodeConfig extends PanelPatch {
  type: 'panel'
  id?: string
  panelType: string
  /** JSON data, see PanelNode.panelState. */
  panelState?: unknown
}

/** A panel to create. Without an `id` the engine generates one. */
export type PanelConfig = Omit<PanelNodeConfig, 'type'>

// --- Command Types ---

// Commands are flat: the discriminant and its arguments live on one object. There is no
// `payload` wrapper, so a no-argument command is simply `{ type: 'restore' }`.
//
// A command whose target does not exist, or that would change nothing, leaves the state
// alone and notifies nobody.
export type LayoutCommand = Command & {
  /** Set by the renderer on everything the user does with the mouse, touch, the keyboard or a
   * menu. Without it the command comes from the application. */
  readonly origin?: 'user'
}
type Command =
  /** `targetId` can be any node; a panel stands for the stack it is in. `index` is only
   * meaningful for position 'tab': it splices the panel into the target stack's children
   * at that index instead of appending. `size` is the same as in `insertNode`. With
   * `activate: false` the tab that is open stays open. Throws when `panel.id` is already in
   * use. */
  | { type: 'addPanel'; targetId: string; position: DropPosition; panel: PanelConfig; index?: number; size?: number | SizeSpec; activate?: boolean }
  /** Closes a node and everything in it. Does nothing if the node, or any panel or stack
   * in it, has `closable: false`.
   * Whenever a node with an fr size leaves a row or column, one neighbour gets its space: the
   * one with a `fill` stack in it, else the one before it, else the one after it. */
  | { type: 'removeNode'; nodeId: string }
  /** Takes a node out of the tree because it lives on somewhere else, for example in
   * another window. Not a close, so `closable: false` does not prevent it. */
  | { type: 'detachNode'; nodeId: string }
  /** Puts a finished node into the tree and keeps every id in it. It is copied, all other
   * nodes keep their identity. `targetId`, `position` and `index` work as in `addPanel`;
   * with 'tab' the panels of a stack join the target stack, and a row or column goes below
   * the target. In an empty layout the node becomes the root.
   * `size` is the track the node gets next to its target, which then keeps its own. A
   * plain number is an fr weight among the sizes of the row or column the target is in, or
   * against 1 for the target if a new one has to be created. Without `size` the node takes
   * half of the target's space. Throws when the node is invalid or an id is already in use. */
  | { type: 'insertNode'; node: LayoutNodeConfig; targetId: string; position: DropPosition; index?: number; size?: number | SizeSpec; activate?: boolean }
  /** If the main layout is empty and `targetId` does not exist, the node becomes the layout. */
  | { type: 'moveNode'; sourceId: string; targetId: string; position: DropPosition; index?: number; size?: number | SizeSpec; activate?: boolean }
  | { type: 'resizeNode'; nodeId: string; sizes: (number | SizeSpec)[] }
  /** Gives all children with an fr size the same one. For anything but a row or column this
   * means the row or column around it. */
  | { type: 'distributeSizes'; nodeId: string }
  /** Shows a panel, also one that is hidden or in a collapsed tab group. */
  | { type: 'setActivePanel'; stackId: string; panelId: string }
  /** Only a stack can be maximized. A panel id stands for the stack it is in. */
  | { type: 'maximize'; nodeId: string }
  | { type: 'restore' }
  | { type: 'focusPanel'; nodeId: string | null }
  /** `into` names the container the split produces, matching the node vocabulary:
   * 'row' puts the new pane beside the target, 'column' below it. */
  | { type: 'splitNode'; nodeId: string; into: 'row' | 'column'; ratio: number }
  | { type: 'setPanelState'; nodeId: string; state: unknown }
  | { type: 'setPanelTitle'; nodeId: string; title: string }
  /** Goes back to an earlier state of this engine, as returned by `getState()`. Only the
   * layout goes back: panels that are still open keep their title and their state. For a
   * saved layout use `loadLayout`, which checks it first. */
  | { type: 'restoreLayout'; state: LayoutState }
  /** Changes the given settings and keeps the others. A value that is not valid is ignored. */
  | { type: 'setSettings'; settings: Partial<LayoutSettings> }
  | { type: 'loadLayout'; config: LayoutConfig }
  /** Takes a panel or a stack out of its place and lets it float above the layout, in front
   * of the other groups. For the id of a floating group, or of all it contains, this sets
   * the bounds and brings it to the front. */
  | { type: 'floatNode'; nodeId: string; bounds?: FloatingPlace }
  | { type: 'setFloatingBounds'; groupId: string; bounds: FloatingPlace }
  /** Puts a floating group back where it came from, or to the right of the layout if that
   * place is gone. `nodeId` is the group or anything in it. */
  | { type: 'dockNode'; nodeId: string }
  /** `nodeId` is a floating group or anything in it. */
  | { type: 'bringToFront'; nodeId: string }
  /** Moves a panel, or all panels of a node, to the tabs of an edge area. Creates the area if
   * there is none; it then disappears again with its last panel. */
  | { type: 'moveToEdge'; nodeId: string; edge: EdgeName; index?: number; size?: number }
  /** Creates or changes an edge area. Fields left out keep their value. null removes it, unless
   * a panel in it has `closable: false`. */
  | { type: 'setEdge'; edge: EdgeName; area: EdgeAreaConfig | null }
  | { type: 'updatePanel'; nodeId: string; patch: PanelPatch }
  | { type: 'updateStack'; nodeId: string; patch: StackPatch }
  /** Puts panels of one stack into a new tab group, or into the one with this id. The first
   * panel decides the stack, panels in other stacks are left alone. To dissolve a group, set
   * `groupId` of its panels to undefined. */
  | { type: 'groupPanels'; panelIds: string[]; group: Partial<TabGroup> }

// --- Engine Interface ---

/** Sees a command before it is applied. Returning false drops it, returning another command
 * applies that one instead. */
export type CommandInterceptor = (command: LayoutCommand, state: LayoutState) => boolean | void | LayoutCommand

export interface LayoutEngine {
  dispatch(command: LayoutCommand): void
  /** For rules that hold no matter where a command comes from: "this stack takes only charts",
   * "nothing closes while an order is open". Interceptors run in the order they were added.
   * One that throws drops the command. */
  intercept(interceptor: CommandInterceptor): Unsubscribe
  /** Applies all commands `fn` dispatches, or none of them if it throws. Listeners get them
   * together, and they are one step for undo. */
  transaction(fn: () => void): void
  /** Notifies the listeners now instead of in the next frame, if anything is pending. For
   * code that already runs inside a frame, or that cannot wait for one because the page is
   * going away. Does nothing when called from a listener. */
  flush(): void
  getState(): LayoutState
  /** Listeners get every command dispatched since the last call and the state they led to.
   * That is once per animation frame, or right after the current task while the page is
   * hidden and has no frames. */
  subscribe(listener: (state: LayoutState, commands: readonly LayoutCommand[]) => void): Unsubscribe
  destroy(): void
  readonly instanceId: string
  findNode(id: string): LayoutNode | undefined
  getParent(id: string): LayoutNode | null
  getPath(id: string): string[]
}
