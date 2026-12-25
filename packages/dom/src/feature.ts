import type { PanelApi } from './panel-api'
import type { DropPosition, LayoutEngine, LayoutNode, LayoutState, StackNode } from '@dockista/core'

/** What the renderer offers to an optional feature. */
export interface FeatureContext {
  /** The .dk-root element. Everything a feature adds goes in here, so themes apply to it. */
  readonly root: HTMLElement
  /** What is dispatched here counts as done by the user, see `origin` of a command. */
  readonly engine: LayoutEngine
  /** The engine as it was passed to `mount`. What is dispatched here comes from the application. */
  readonly appEngine: LayoutEngine
  /** Shows a tree of the layout in `container`, which contains nothing else. The feature owns
   * the container, the renderer everything in it. null empties it. `header` is where the tabs
   * go if the stack does not say it. Only to be called from `update`. */
  renderTree(container: HTMLElement, tree: LayoutNode, header?: StackNode['header']): void
  /** Removes an element once everything is in its new place. A panel that moves from one
   * feature to another would otherwise leave the document on the way, and reload its iframes. */
  removeLater(el: HTMLElement): void
  /** The open panel of this stack can be seen, although the layout says it is folded away. */
  reveal(stackId: string): void
  /** Closes panels, stacks or floating groups after asking `canClose` for one panel after the
   * other. The first no ends it. */
  requestClose(nodeIds: readonly string[]): void
  /** What can be done with a panel, as panel factories get it. */
  panel(id: string): PanelApi
  /** Opens a node in a window of its own. Only there if the app supports that. */
  readonly popOut?: (nodeId: string) => void
  /** A text from the `strings` option, or the given English one. */
  text(key: string, fallback: string): string
  /** Where something dropped at this viewport point would go without any feature. null if
   * nothing can be dropped there. */
  dropTargetAt(x: number, y: number): (DropTarget & { preview: Box }) | null
  /** Shows where something will land, or hides it again. In viewport px. */
  showPreview(box: Box | null): void
}

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** The place of a drop, as `moveNode` and `addPanel` take it. */
export interface DropTarget {
  targetId: string
  position: DropPosition
  index?: number
  size?: number
}

/** A button in the header of a stack. */
export interface StackControl {
  /** Becomes the class `dk-control--name`. */
  name: string
  label: string
  icon: () => SVGElement
  /** For a button that switches something on and off. */
  pressed?: boolean
  run(): void
}

/** Something the user is dragging. Positions are viewport px. */
export interface DragInfo {
  /** The dragged panel, stack or tab group. null for something new from outside. */
  nodeId: string | null
  x: number
  y: number
  event: PointerEvent
}

export type Drop = {
  /** Where it will land, in viewport px. */
  preview: Box
} & ({
  /** Puts it there. Something new was added to the layout just before, and has an id by now. */
  run(nodeId: string): void
  target?: undefined
} | {
  /** One of the usual places. The renderer puts it there, and `adjustDrop` applies to it. */
  target: DropTarget
  run?: undefined
})

export interface FeatureInstance {
  /** Called with every new state, right after the main tree was updated. */
  update(state: LayoutState): void
  /** Buttons for this stack, asked for whenever its header is drawn. */
  controls?(stack: StackNode): StackControl[]
  /** Takes a drop at this point. undefined leaves it to the others and to the usual places,
   * null means that nothing can be dropped here. */
  drop?(drag: DragInfo): Drop | null | undefined
  /** Whether this may be dragged. Asked when the drag starts, and one no is enough. */
  canDrag?(drag: DragInfo): boolean
  /** Changes a drop into one of the usual places, or forbids it with null. */
  adjustDrop?(target: DropTarget, drag: DragInfo): DropTarget | null
  /** Called in every frame of a drag with the usual place it would go to now, or null. May
   * return another box to show there, in viewport px. */
  dragOver?(target: DropTarget | null, drag: DragInfo): Box | void
  /** A drag has ended, with or without a drop. */
  dragEnd?(): void
  /** Called whenever the tabs of a stack were drawn, with one element per panel in the order
   * of the panels. May set classes on them and put elements of its own between them. An
   * element with `data-tab-group` and the id of a tab group can be dragged like a tab. */
  tabs?(stack: StackNode, strip: HTMLElement, tabs: readonly HTMLElement[]): void
  destroy(): void
}

/** An optional part of the renderer. Import the ones you need and pass them to
 * `createDomRenderer({ features: [...] })`; the others do not end up in your bundle. */
export type RendererFeature = (context: FeatureContext) => FeatureInstance
