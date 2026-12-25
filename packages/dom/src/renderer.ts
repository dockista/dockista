import type { LayoutCommand, LayoutEngine, LayoutNode, LayoutSettings, LayoutState, StackNode, PanelNode, RowNode, ColumnNode, Unsubscribe, PanelConfig } from '@dockista/core'
import { edgeOf, isClosable, isHidden, limitsOf, parentIn, rootsOf, splittersShown } from '@dockista/core/internal'
import { isRtl, scaleOf } from './geometry'
import { capPanes, limitMove, MIN_PANE_PX, resizePanes, sizesToGridTemplate, SPLITTER_SIZE } from './grid-layout'
import type { Panes } from './grid-layout'
import { createPanelApi } from './panel-api'
import type { PanelApi, PanelEvents, PanelLocation } from './panel-api'
import { ICONS } from './icons'
import { createSplitter } from './splitter'
import type { Splitter } from './splitter'
import { applyTabListA11y, applyTabA11y, applyTabPanelA11y, setAttr, setupTabKeyboardNav, setupSplitterKeyboardNav } from './accessibility'
import { createDragSystem } from './drag-system'
import type { DragSystem } from './drag-system'
import type { DropTarget, FeatureContext, FeatureInstance, RendererFeature, StackControl } from './feature'

export interface DomRendererOptions {
  /** Optional parts, for example `[floating(), edges(), keyboard()]`. Import only what you need,
   * the rest does not end up in your bundle. If a layout contains floating groups or edge areas
   * without the feature for them, their panels are docked into the main layout. */
  features?: readonly RendererFeature[]
  /** Thickness of the splitters in px. Defaults to 4. */
  splitterSize?: number
  /** Called when a panel factory, its `update` or `dispose`, `canClose` or the `icon` of a
   * header button throws. The other panels are not affected. For a drag source whose panel
   * cannot be added, `nodeId` is the drop target. Without it, errors go to console.error. */
  onError?: (nodeId: string, err: unknown) => void
  /** Asked before the user closes a panel, by button or key. Return or resolve to false to keep
   * it open. Closing a whole stack asks for one panel after the other and stops at the first
   * no; the stack then stays as it is. While an answer is pending, the same panels are not
   * asked again. A rejected promise counts as no and goes to `onError`. */
  canClose?: (node: PanelNode) => boolean | PromiseLike<boolean>
  /** Adds a "Pop out" button to every stack. Called with the id of the stack's active panel when
   * it is clicked. */
  onPopout?: (nodeId: string) => void
  /** Your own buttons in the header of every stack. */
  headerButtons?: HeaderButtonConfig[]
  /** Replaces the built-in English labels, see StringKey. A missing key keeps the English
   * text. `closeTab` is the label of a tab's close button, with `{title}` for the tab's title,
   * for example '{title} schließen'. Without it the label is `close` followed by the title. */
  strings?: Partial<Record<StringKey, string>> & { closeTab?: string } & Record<string, string | undefined>
  /** What happens to panels whose tab is in the back, if the panel itself does not say it
   * (see `render` of a panel). By default they stay in the document. */
  render?: 'detach' | 'lazy'
  /** Layouts on the same page with the same name exchange panels by dragging. Every panel type
   * has to be registered in both, because the panel is created anew from its state. */
  dragGroup?: string
  /** What follows the pointer while something is dragged, instead of the title. Gets the dragged
   * panels, or an empty list for something new. Return undefined for the title. */
  dragImage?: (panels: readonly PanelNode[]) => HTMLElement | undefined
  /** false: the panes change their size only when a splitter is released, for panels that are
   * slow to resize. Default true. */
  liveResize?: boolean
  /** The buttons at the end of a header. false leaves one out. */
  buttons?: { maximize?: boolean; close?: boolean }
}

/** the control labels the renderer's `strings` option can override. */
export type StringKey =
  | 'close' | 'maximize' | 'restore' | 'popOut' | 'tabs' | 'resizeColumns' | 'resizeRows'

/** English text used when `strings` omits a key (or the option itself is omitted). */
export const DEFAULT_STRINGS: Record<StringKey, string> = {
  close: 'Close',
  maximize: 'Maximize',
  restore: 'Restore',
  popOut: 'Pop out',
  tabs: 'Tabs',
  resizeColumns: 'Resize columns',
  resizeRows: 'Resize rows',
}

export interface HeaderButtonConfig {
  /** Visible text next to the icon. */
  label?: string
  ariaLabel: string
  /** Has to return a new element with every call, because every stack has its own button. */
  icon?: () => SVGElement
  /** Gets the stack as it is at the time of the click. */
  onClick: (stackNode: StackNode) => void
}

type MountCallback = (element: HTMLElement, node: PanelNode) => void

/** What a panel factory may hand back to stay involved in its panel's lifecycle. */
export interface PanelHandle extends PanelEvents {
  /** The panel's node changed (title or panelState) without remounting. */
  update?(node: PanelNode): void
  /** The panel left the tree. Called exactly once, and never after. */
  dispose?(): void
}

/**
 * Owns one panel instance for its whole lifetime. Called once per panel of its registered
 * type, with the renderer-owned content element.
 *
 * That element belongs to the renderer: it already carries the `dk-content` class, an id,
 * and ARIA attributes that drive its sizing, overflow, and show/hide when tabs switch.
 * Append to it and add your own classes with `classList.add`, but do not assign
 * `element.className` — that strips `dk-content` and the panel stops laying out.
 */
export type PanelFactory = (element: HTMLElement, node: PanelNode, api: PanelApi) => PanelHandle | void

export interface DomRenderer {
  mount(container: HTMLElement, engine: LayoutEngine): void
  unmount(): void
  /** Register the factory that owns every panel of `panelType`. It is called once per
   * panel instance, on mount, and may return a handle to receive `update` (the node
   * changed) and `dispose` (the panel left the tree). Registering after panels of that
   * type are already live mounts them immediately — order of registration vs. mount
   * does not matter. */
  registerPanel(panelType: string, factory: PanelFactory): void
  /** The .dk-root element, or null before mount / after unmount. Every mount of a renderer
   * uses the same element, so a theme class or theme manager on it stays in effect. */
  getRootElement(): HTMLElement | null
  /** makes an app-provided element (e.g. a palette item) an external
   * drag source. Dragging it runs the SAME drop-zone hit-testing as a tab drag; on
   * drop over a zone, dispatches addPanel with that zone's target/position and
   * panelConfig -- adding a brand-new component (fresh id; every existing node is
   * untouched). panelConfig may be a factory, called once per completed drop (so
   * each drop gets its own config instance/state) -- never called for a drop outside
   * the layout, which is a no-op. An empty layout takes the panel anywhere. Works whether
   * called before or after mount(). destroy() detaches the source; a later drag from `el` is a no-op. */
  createDragSource(el: HTMLElement, panelConfig: PanelConfig | (() => PanelConfig)): { destroy(): void }
  /** Changes options while the layout is open. Options left out keep their value. The features
   * are fixed. */
  updateOptions(options: Partial<Omit<DomRendererOptions, 'features'>>): void
  /** Writes what the panels return from `getState` into the layout. Call it before you save. */
  collectState(): void
}

// What the last render drew for a node. The engine replaces exactly the nodes that a command
// changes, so a node that is still the same object needs no work.
interface DrawnSplit {
  node: RowNode | ColumnNode
  el: HTMLElement
  template: string
  splitters: Splitter[]
  panes: HTMLElement[]
  options: DomRendererOptions | undefined
  /** By child: whether it is hidden, and the limits of its size. */
  hidden: boolean[]
  /** By child: hidden, but its splitter pulls it out again. */
  snapped: boolean[]
  minSizes: number[] | undefined
  maxSizes: number[] | undefined
}

interface DrawnStack {
  node: StackNode
  el: HTMLElement
  header: Header | null // null while showHeaders is off
  // The parts of the state outside the node that it is drawn with.
  settings: LayoutSettings
  position: HeaderPosition
  /** The buttons features added, to see whether they are still the same. */
  controls: string
  maximized: boolean
  covered: boolean
  focusedId: string | undefined
  options: DomRendererOptions | undefined
}

interface Watcher {
  events: PanelEvents
  size?: DOMRectReadOnly
  visible?: boolean
  active?: boolean
  location?: PanelLocation
}

type HeaderPosition = NonNullable<StackNode['header']>
const HEADER_POSITIONS: readonly HeaderPosition[] = ['top', 'bottom', 'left', 'right']

interface Header {
  el: HTMLElement
  tabs: HTMLElement
  /** One per panel. The strip may also contain elements of a feature. */
  tabEls: HTMLElement[]
  /** What a feature put between the tabs for dragging whole tab groups. */
  chips: HTMLElement[]
  controls: HTMLElement
  maxBtn: HTMLElement
}

// How long a panel type may stay unregistered before it is reported.
const MISSING_TYPE_DELAY_MS = 2000

/** The same engine, but what is dispatched through it counts as done by the user. */
const forUser = (engine: LayoutEngine): LayoutEngine => Object.create(engine, {
  dispatch: { value: (command: LayoutCommand) => engine.dispatch({ ...command, origin: 'user' }) },
}) as LayoutEngine

/** Puts `child` into `parent` in front of `before`. Where the browser has moveBefore(), an
 * element that moves keeps its loaded iframes, scroll positions and focus. That needs both
 * ends in the document, which is why a new container is placed before it is filled. */
function insert(parent: HTMLElement, child: HTMLElement, before: Element | null): void {
  const target = parent as HTMLElement & { moveBefore?(child: Node, before: Node | null): void }
  if (target.moveBefore && parent.isConnected && child.isConnected) target.moveBefore(child, before)
  else parent.insertBefore(child, before)
}

export function createDomRenderer(initialOptions?: DomRendererOptions): DomRenderer {
  let options = initialOptions
  // Single source of truth for splitter track thickness: threaded into every grid
  // template, the drag/keyboard px<->fr math (which must agree with the template or
  // dragging miscalculates), and --dk-splitter-size on .dk-root (the CSS the actual
  // splitter element is themed with).
  let splitterSize = options?.splitterSize ?? SPLITTER_SIZE

  // resolved per-key (not a merged object) so an explicit `undefined`
  // in a caller's `strings` still falls back to the default instead of rendering
  // "undefined" -- matches Partial<Record<...>>'s own semantics for a missing key.
  function str(key: StringKey): string {
    return options?.strings?.[key] ?? DEFAULT_STRINGS[key]
  }

  // Created on the first mount and kept for later ones, see getRootElement.
  let ownRootEl: HTMLElement | null = null
  let rootEl: HTMLElement | null = null
  let engine: LayoutEngine | null = null
  /** The engine as the application passed it, for what the user has not done. */
  let appEngine: LayoutEngine | null = null
  let unsubscribe: Unsubscribe | null = null
  let dragSystem: DragSystem | null = null
  // external drag sources registered via createDragSource(), keyed by
  // element. Lives at renderer scope (not reset by unmount) exactly like
  // mountCallbacks/registerPanel below, so it survives rebuildDragSystem()
  // recreating `dragSystem` on every structural change -- reattached there the same
  // way attach() re-runs for every .dk-tab each rebuild.
  const dragSources = new Map<HTMLElement, PanelConfig | (() => PanelConfig)>()
  const mountCallbacks: MountCallback[] = []
  const unmountCallbacks: MountCallback[] = []
  const updateCallbacks: MountCallback[] = []
  // Exactly one factory owns a panelType. Re-registering the same type replaces it,
  // which is what "the factory that owns every panel of this type" has to mean — two
  // factories for one type would each produce a handle for the same panel id and the
  // second would silently orphan the first's dispose.
  const panelFactories = new Map<string, PanelFactory>()
  // Handle returned by a registered panel factory, keyed by panel id (node identity) —
  // set on that panel's mount, its dispose called+deleted on unmount.
  const panelHandles = new Map<string, PanelHandle>()
  // Panels a factory has been called for, whether or not it returned a handle.
  const ownedPanels = new Set<string>()
  // Panels of the 'lazy' kind that have been visible.
  const revealed = new Set<string>()
  // Who listens to what happens to a panel, and what they were told last.
  const watchers = new Map<string, Set<Watcher>>()
  const sizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver((entries) => {
        for (const { target, contentRect: size } of entries) {
          const id = (target as HTMLElement).dataset.panelId!
          if (contentElements.get(id) !== target) continue
          for (const watcher of watchers.get(id) ?? []) {
            watcher.size = size
            tell(id, watcher)
            if (watcher.visible) notify(id, () => watcher.events.onResize?.(size.width, size.height))
          }
        }
      })
    : null
  // Panel types without a factory that were reported, or are about to be checked.
  const missingTypes = new Set<string>()

  // Not reported at once, because registering a type after mount is fine.
  function reportIfStillMissing(panelType: string): void {
    if (missingTypes.has(panelType)) return
    missingTypes.add(panelType)
    setTimeout(() => {
      const isOpen = [...contentNodes.values()].some((node) => node.panelType === panelType)
      if (isOpen && !panelFactories.has(panelType)) {
        console.warn(`[dockista] panel type "${panelType}" is not registered, its panels stay empty`)
      } else {
        missingTypes.delete(panelType)
      }
    }, MISSING_TYPE_DELAY_MS)
  }

  // One lifecycle callback per phase drives every registered factory, so the isolation
  // and once-per-lifetime guarantees are identical no matter how many types are
  // registered or when they were registered.
  const mountViaFactory: MountCallback = (el, node) => {
    // A factory may have registered this type while the panels are being mounted.
    if (ownedPanels.has(node.id)) return
    const factory = panelFactories.get(node.panelType)
    if (!factory) return reportIfStillMissing(node.panelType)
    ownedPanels.add(node.id)
    const handle = factory(el, node, panelApi(node.id))
    if (!handle) return
    // The factory itself may have removed the panel.
    if (contentElements.get(node.id) !== el) return handle.dispose?.()
    panelHandles.set(node.id, handle)
    observePanel(node.id, handle)
  }

  function observePanel(id: string, events: PanelEvents): () => void {
    const el = contentElements.get(id)
    if (!el) return () => {}
    const watcher: Watcher = { events }
    const all = watchers.get(id) ?? new Set()
    watchers.set(id, all.add(watcher))
    if (events.onVisible || events.onResize) {
      // Observing again makes the observer report the size again.
      sizeObserver?.unobserve(el)
      sizeObserver?.observe(el)
    }
    tell(id, watcher)
    return () => { all.delete(watcher) }
  }

  function notify(id: string, call: () => void): void {
    try {
      call()
    } catch (err) {
      reportError(id, err)
    }
  }

  /** Reports what is different from the last time. */
  function tell(id: string, watcher: Watcher): void {
    const { events, size } = watcher
    const el = contentElements.get(id)
    if (!engine || !el || !(events.onVisible || events.onResize || events.onActive || events.onLocation)) return
    const active = engine.getState().focusedNodeId === id
    // A panel that is hidden in any way has no size. Behind a maximized stack it keeps it.
    const hasSize = size ? size.width > 0 && size.height > 0 : !el.hidden
    const visible = hasSize && el.isConnected && !el.closest('.dk-covered')
    const location = !el.isConnected ? watcher.location : el.closest('.dk-float') ? 'floating' : el.closest('.dk-edge') ? 'edge' : 'main'
    const last = { ...watcher }
    // First, because a callback may change the layout and get here again.
    Object.assign(watcher, { active, visible, location })
    if (last.active !== active) notify(id, () => events.onActive?.(active))
    if (last.location !== location) notify(id, () => events.onLocation?.(location!))
    if (last.visible !== visible) notify(id, () => events.onVisible?.(visible))
  }

  mountCallbacks.push(mountViaFactory)
  updateCallbacks.push((_el, node) => {
    panelHandles.get(node.id)?.update?.(node)
  })
  unmountCallbacks.push((_el, node) => {
    ownedPanels.delete(node.id)
    watchers.delete(node.id)
    const handle = panelHandles.get(node.id)
    if (!handle) return
    // Delete before calling: safeInvoke isolates a throw from dispose(), but if the
    // delete ran after, a throw would skip it and leak this entry in the map.
    panelHandles.delete(node.id)
    handle.dispose?.()
  })

  function reportError(nodeId: string, err: unknown): void {
    try {
      if (options?.onError) return options.onError(nodeId, err)
    } catch (handlerErr) {
      console.error(handlerErr)
    }
    console.error(err)
  }

  // a user callback (mount/unmount/update, or a registerPanel
  // factory/dispose called from inside one) must never abort the render or the engine
  // flush. Every invocation goes through here — on throw, report via onError (or
  // console.error) and swallow it so the render continues.
  function safeInvoke(cb: MountCallback, el: HTMLElement, node: PanelNode): void {
    try {
      cb(el, node)
    } catch (err) {
      reportError(node.id, err)
    }
  }

  let features: FeatureInstance[] = []
  // Where the tabs go in a tree a feature draws, by stack id.
  const headerDefaults = new Map<string, HeaderPosition>()
  let hasWarned = false

  /** One feature that fails must not take the layout down with it. */
  function withFeatures<T>(name: string, run: (feature: FeatureInstance) => T): T[] {
    return features.flatMap((feature) => {
      try {
        return [run(feature)]
      } catch (err) {
        reportError(name, err)
        return []
      }
    })
  }

  const panelApi = (id: string): PanelApi => createPanelApi(appEngine!, id, requestClose, observePanel)

  function createContext(root: HTMLElement, eng: LayoutEngine): FeatureContext {
    return {
      root,
      engine: eng,
      appEngine: appEngine!,
      renderTree(container, tree, header) {
        if (header && tree.type === 'stack') headerDefaults.set(tree.id, header)
        drawNode(tree, eng.getState(), (el) => {
          if (el.parentNode !== container) insert(container, el, null)
        })
      },
      removeLater: (el) => { obsolete.push(el) },
      reveal(stackId) {
        const stack = eng.findNode(stackId)
        const panel = stack?.type === 'stack' ? stack.children[stack.activeIndex] : undefined
        if (!panel || revealed.has(panel.id)) return
        revealed.add(panel.id)
        mountNew()
      },
      requestClose,
      panel: panelApi,
      get popOut() { return options?.onPopout },
      text: (key, fallback) => options?.strings?.[key] ?? fallback,
      dropTargetAt: (x, y) => dragSystem?.targetAt(x, y) ?? null,
      showPreview: (box) => dragSystem?.showPreview(box),
    }
  }

  /** Panels in floating groups or edge areas that no feature has drawn. Nobody could reach
   * them, so they come into the main layout. */
  function rescueHidden(state: LayoutState): void {
    const hidden = rootsOf(state).filter((tree) => !present.has(tree.id))
    if (hidden.length === 0 || !appEngine) return
    for (const tree of hidden) {
      const edge = tree.type === 'stack' && edgeOf(state, tree.id)
      if (!edge) {
        appEngine.dispatch({ type: 'dockNode', nodeId: tree.id })
      } else if (tree.children.length > 0) {
        appEngine.dispatch({ type: 'moveNode', sourceId: tree.id, targetId: state.root?.id ?? '', position: edge })
      } else continue
      if (hasWarned) continue
      hasWarned = true
      console.warn(`[dockista] The layout contains ${edge ? 'edge areas' : 'floating groups'}, but the renderer was created without that feature. ` +
        `Add it: createDomRenderer({ features: [${edge ? 'edges' : 'floating'}()] }). The panels were docked instead.`)
    }
  }

  // Whether render() is putting the keyboard focus back.
  let restoringFocus = false

  // Ids of the panels whose canClose answer is pending.
  let closing = new Set<string>()

  // Every close button and key routes here instead of dispatching removeNode directly.
  // The ids are those of panels, stacks or floating groups. A rejected/throwing canClose is
  // "don't close", reported via reportError/onError like every other user callback, never left
  // to crash the handler. Without a promise from canClose all of this is synchronous.
  function requestClose(nodeIds: readonly string[]): void {
    const canClose = options?.canClose
    if (!engine || engine.getState().settings.locked) return
    // An answer may arrive after another engine was mounted. It must not reach that one.
    const eng = engine
    const close = (): void => {
      collectState(closable().map((p) => p.id))
      if (nodeIds.length === 1) eng.dispatch({ type: 'removeNode', nodeId: nodeIds[0] })
      // Together, so that one undo brings them all back.
      else eng.transaction(() => { for (const nodeId of nodeIds) eng.dispatch({ type: 'removeNode', nodeId }) })
    }
    const panelsIn = (node: LayoutNode): readonly PanelNode[] =>
      node.type === 'panel' ? [node] : (node.children as readonly LayoutNode[]).flatMap(panelsIn)
    /** What is left of the nodes and can be closed. */
    const closable = (): PanelNode[] => nodeIds.flatMap((id) => {
      const node = eng.getState().floating.find((g) => g.id === id)?.root ?? eng.findNode(id)
      return node && isClosable(node) ? panelsIn(node) : []
    })
    if (!canClose) return close()

    const pending = closing
    const locked = closable().map((p) => p.id)
    if (locked.some((id) => pending.has(id))) return
    for (const id of locked) pending.add(id)
    const finish = (): void => { for (const id of locked) pending.delete(id) }

    const asked = new Set<string>()
    const askNext = (): void => {
      for (;;) {
        // Looked up again after every answer: a tab may have been added or protected since.
        const panels = closable()
        // An empty stack has nobody to ask.
        if (panels.length === 0 && asked.size > 0) return finish()
        const panel = panels.find((p) => !asked.has(p.id))
        if (!panel) {
          finish()
          return close()
        }
        asked.add(panel.id)
        const fail = (err: unknown): void => {
          finish()
          reportError(panel.id, err)
        }
        try {
          const answer = canClose(panel)
          // Not `instanceof Promise`: a promise from another window, or one replaced by
          // zone.js, would count as a yes.
          if (typeof answer === 'object' && typeof answer?.then === 'function') {
            Promise.resolve(answer).then((ok) => (ok ? askNext() : finish()), fail)
            return
          }
          if (!answer) return finish()
        } catch (err) {
          return fail(err)
        }
      }
    }
    askNext()
  }

  function collectState(ids: Iterable<string> = watchers.keys()): void {
    if (!appEngine) return
    const eng = appEngine
    const states = [...ids].flatMap((id) => {
      const node = eng.findNode(id)
      const source = [...(watchers.get(id) ?? [])].reverse().find(({ events }) => events.getState)
      if (!source || node?.type !== 'panel') return []
      try {
        const state = source.events.getState!()
        return JSON.stringify(state) === JSON.stringify(node.panelState) ? [] : [{ id, state }]
      } catch (err) {
        reportError(id, err)
        return []
      }
    })
    if (states.length === 0) return
    for (const { id, state } of states) {
      try {
        eng.dispatch({ type: 'setPanelState', nodeId: id, state })
      } catch (err) {
        reportError(id, err)
      }
    }
    // Before the panel closes: undo goes back to the last layout that listeners have seen.
    eng.flush()
  }

  // one content element per component id, created once and kept for the
  // component's lifetime. Persistent across renders —
  // tab switches hide it, moves reparent it, but it is never recreated.
  const contentElements = new Map<string, HTMLElement>()
  // Last-seen PanelNode per id, so onComponentUnmount has a node to hand back
  // even though the id is already gone from the tree by then.
  const contentNodes = new Map<string, PanelNode>()
  // ids whose mount callbacks have been run once, ever. Added
  // unconditionally with the FIRST mount attempt (even one where a callback threw and
  // was isolated via safeInvoke) — never retried. A per-node retry would re-run the
  // WHOLE mountCallbacks array, double-invoking callbacks (and registerPanel
  // factories) that already succeeded on that same first attempt.
  // Once-per-lifetime outranks auto-retry.
  const mountedIds = new Set<string>()

  // What is on the page, by node id.
  const splits = new Map<string, DrawnSplit>()
  const stacks = new Map<string, DrawnStack>()

  // Collected by each render:
  // every node of the tree
  let present = new Map<string, LayoutNode>()
  // the stacks in the order of the tree, kept to find the neighbour of one that is gone
  let stackIds: string[] = []
  // panels that were there before and got another title or panelState
  let updatedContentIds = new Set<string>()
  // panels whose content belongs to another panelType now
  let replacedContents: { el: HTMLElement; node: PanelNode }[] = []
  // elements of nodes that are gone. Removed last, because what they contain may live on
  // somewhere else and must not leave the document on the way.
  let obsolete: HTMLElement[] = []
  // whether tabs were created or removed, so that the drag system has to be rebuilt
  let structureChanged = false
  // Work that reads sizes or scrolls. It needs the finished layout, so render() runs it once
  // every element is in the document.
  let afterLayout: (() => void)[] = []

  // a structural change while dragSystem.isDragging() defers the rebuild here
  // instead of tearing down the active drag; consumed by onDragSystemEnded once the
  // drag actually ends (see rebuildDragSystem).
  let pendingRebuild = false
  // the tabReorder setting the current drag system was built with
  let tabsDraggable = false

  // return the persistent content element for this component, creating it once.
  // Marks the id present and, when its node changed, updated. Never recreates an existing
  // element, unless the panel has another type now.
  function getOrCreateContent(child: PanelNode): HTMLElement {
    present.set(child.id, child)
    const oldNode = contentNodes.get(child.id)
    const oldEl = contentElements.get(child.id)
    contentNodes.set(child.id, child)
    if (oldEl && oldNode && oldNode.panelType === child.panelType) {
      // State/title reference changed (core clones on update, so a real change is always a
      // new reference) — flag for onComponentUpdate.
      if (oldNode.panelState !== child.panelState || oldNode.title !== child.title) updatedContentIds.add(child.id)
      return oldEl
    }
    if (oldEl && oldNode) {
      replacedContents.push({ el: oldEl, node: oldNode })
      mountedIds.delete(child.id)
    }
    const el = document.createElement('div')
    el.className = 'dk-content'
    el.dataset.panelId = child.id
    // pointerdown anywhere in a panel's content focuses its component.
    // Content elements are created once and kept for the component's lifetime, so
    // this listener never needs to be re-attached or torn down on later renders.
    el.addEventListener('pointerdown', () => {
      engine?.dispatch({ type: 'focusPanel', nodeId: child.id })
    })
    contentElements.set(child.id, el)
    return el
  }

  function disposeContent(el: HTMLElement, node: PanelNode): void {
    for (const cb of unmountCallbacks) safeInvoke(cb, el, node)
    el.remove()
  }

  /** An id for aria references. Two layouts on a page may use the same panel ids, and
   * whitespace would split a reference in two. */
  function domId(kind: 'tab' | 'panel', panelId: string): string {
    const safe = panelId.replace(/[%\s]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)
    return `dk-${kind}-${engine!.instanceId}-${safe}`
  }

  /** The focused element. Inside a shadow root document.activeElement is only the host. */
  function activeElement(): Element | null {
    return (rootEl!.getRootNode() as Document | ShadowRoot).activeElement ?? null
  }

  /** Where the keyboard focus is, if it is in one of the headers. */
  function focusInHeader(): { active: Element; stackIndex: number; panelId?: string } | null {
    const active = activeElement()
    const header = active?.closest('.dk-header')
    if (!active || !header) return null
    const stackIndex = stackIds.findIndex((id) => stacks.get(id)?.header?.el === header)
    if (stackIndex < 0) return null
    return { active, stackIndex, panelId: active.closest<HTMLElement>('.dk-tab')?.dataset.tabPanel }
  }

  /** A render that removes the focused tab would drop the focus to <body>. It goes to the same
   * tab at its new place, otherwise to the active tab of the same stack or the one that is
   * there instead. Never takes the focus from anything else. */
  function restoreFocus({ active, stackIndex, panelId }: { active: Element; stackIndex: number; panelId?: string }, oldStackIds: string[]): void {
    if (activeElement() === active) return
    // What a feature puts into the strip stays the same element, for example the name of a group.
    if (active.isConnected) return (active as HTMLElement).focus({ preventScroll: true })
    const home = stackIds.find((id) => stacks.get(id)!.node.children.some((c) => c.id === panelId))
    const id = home
      ?? (stacks.has(oldStackIds[stackIndex]) ? oldStackIds[stackIndex] : stackIds[Math.min(stackIndex, stackIds.length - 1)])
    const stack = stacks.get(id)
    if (!stack) return
    const index = home ? stack.node.children.findIndex((c) => c.id === panelId) : stack.node.activeIndex
    stack.header?.tabEls[index]?.focus({ preventScroll: true })
  }

  function render(): void {
    if (!rootEl || !engine) return

    const root = rootEl
    const state = engine.getState()
    const oldStackIds = stackIds
    const focus = focusInHeader()
    present = new Map()
    stackIds = []
    updatedContentIds = new Set()
    replacedContents = []
    obsolete = []
    structureChanged = false
    afterLayout = []

    if (state.root) {
      drawNode(state.root, state, (el) => {
        if (el.parentNode !== root) insert(root, el, root.firstElementChild)
      })
    }
    withFeatures('update', (feature) => feature.update(state))
    rescueHidden(state)

    // A layout wider than the container scrolls. The maximized stack covers the visible part.
    const isMaximized = state.maximizedNodeId !== null
    if (isMaximized && !root.classList.contains('dk-root--maximized')) root.scrollTo(0, 0)
    root.classList.toggle('dk-root--maximized', isMaximized)

    for (const [id, split] of splits) {
      if (present.get(id)?.type !== split.node.type) {
        splits.delete(id)
        discardSplit(split)
      }
    }
    for (const [id, stack] of stacks) {
      if (present.get(id)?.type !== 'stack') {
        stacks.delete(id)
        headerDefaults.delete(id)
        stack.header?.el.remove()
        obsolete.push(stack.el)
        structureChanged = true
      }
    }
    for (const el of obsolete) el.remove()

    for (const run of afterLayout) run()
    restoringFocus = true
    if (focus) restoreFocus(focus, oldStackIds)
    restoringFocus = false

    // unmount ids whose content element left the tree this render, then mount ids
    // that haven't been mounted yet — each fires exactly once per lifetime.
    // A throwing mount callback is isolated (onError, render continues) but the node is
    // still marked mounted after this one attempt — no retry, so a throw never causes
    // an already-succeeded sibling callback on the same node to run again.
    for (const { el, node } of replacedContents) disposeContent(el, node)
    for (const [id, el] of contentElements) {
      if (present.get(id)?.type !== 'panel') {
        disposeContent(el, contentNodes.get(id)!)
        contentElements.delete(id)
        contentNodes.delete(id)
        mountedIds.delete(id)
        revealed.delete(id)
      }
    }
    mountNew()
    for (const id of updatedContentIds) {
      const el = contentElements.get(id)
      // A callback before this one may have unmounted the renderer.
      if (el && mountedIds.has(id)) for (const cb of updateCallbacks) safeInvoke(cb, el, contentNodes.get(id)!)
    }
    for (const [id, all] of watchers) for (const watcher of all) tell(id, watcher)

    // Only rebuild drag system when tabs came or went
    if (structureChanged || !dragSystem || tabsDraggable !== state.settings.tabReorder) {
      // never destroy an in-progress drag (its proxy + document listeners) to
      // rebuild for a structural change — defer instead, and let onDragSystemEnded
      // run the deferred rebuild once the drag actually finishes.
      if (dragSystem && dragSystem.isDragging()) {
        pendingRebuild = true
      } else {
        rebuildDragSystem()
      }
    }
  }

  function mountNew(): void {
    for (const [id, el] of contentElements) {
      const node = contentNodes.get(id)!
      if (mountedIds.has(id) || (renderMode(node) === 'lazy' && !revealed.has(id))) continue
      mountedIds.add(id)
      for (const cb of mountCallbacks) safeInvoke(cb, el, node)
    }
  }

  const renderMode = (node: PanelNode): PanelNode['render'] => node.render ?? options?.render

  function rebuildDragSystem(): void {
    if (!rootEl || !engine) return
    pendingRebuild = false
    if (dragSystem) {
      dragSystem.destroy()
    }
    dragSystem = createDragSystem(rootEl, engine, onDragSystemEnded, reportError, {
      drop: (drag) => withFeatures('drop', (feature) => feature.drop?.(drag)).find((drop) => drop !== undefined),
      group: options?.dragGroup,
      canDrag: (drag) => withFeatures('canDrag', (feature) => feature.canDrag?.(drag)).every((answer) => answer !== false),
      adjustDrop: (target, drag) => {
        let adjusted: DropTarget | null = target
        withFeatures('adjustDrop', (feature) => {
          if (adjusted && feature.adjustDrop) adjusted = feature.adjustDrop(adjusted, drag)
        })
        return adjusted
      },
      dragOver: (target, drag) => withFeatures('dragOver', (feature) => feature.dragOver?.(target, drag)).find((box) => box) || undefined,
      dragImage: (panels) => {
        try {
          return options?.dragImage?.(panels)
        } catch (err) {
          reportError(panels[0]?.id ?? '', err)
          return undefined
        }
      },
    })
    // tabReorder:false gates ONLY this tab-attach loop -- tabs simply
    // never get a pointerdown handler wired, so a tab pointerdown+move can never start
    // a drag/reorder/move. Splitters are a separate pointer-handling path
    // (createSplitter) and are unaffected; external drag
    // sources (createDragSource/attachSource) are a distinct feature from
    // tab reordering and still attach below regardless of this setting.
    tabsDraggable = engine.getState().settings.tabReorder
    if (tabsDraggable) {
      for (const { header, node } of stacks.values()) {
        if (!header) continue
        dragSystem.attach(header.el, node.id)
        for (const tab of header.tabEls) dragSystem.attach(tab, tab.dataset.tabPanel!)
        for (const chip of header.chips) dragSystem.attach(chip, chip.dataset.tabGroup!)
      }
    }
    // re-attach every live external drag source to the fresh instance,
    // same pattern as the tabs loop above.
    for (const [el, config] of dragSources) {
      dragSystem!.attachSource(el, config)
    }
  }

  // the drag system has no other way to reach the renderer once a drag ends —
  // a drop that misses every zone dispatches nothing, so no engine notification (and
  // thus no render()) would otherwise ever follow. This callback is what actually
  // runs the rebuild that render() deferred while dragging.
  function onDragSystemEnded(): void {
    withFeatures('dragEnd', (feature) => feature.dragEnd?.())
    // Also called when the drag goes on over another layout.
    if (pendingRebuild && !dragSystem?.isDragging()) {
      rebuildDragSystem()
    }
  }

  /** Brings the page in line with `node` and everything in it. `place` puts the element into
   * its container and is called before the element is filled, see insert(). */
  function drawNode(node: LayoutNode, state: LayoutState, place: (el: HTMLElement) => void): void {
    present.set(node.id, node)
    if (node.type === 'stack') return drawStack(node, state, place)
    if (node.type !== 'panel') return drawSplit(node, state, place)
    // A bare component (only as the root, not inside a stack) is always visible.
    const el = getOrCreateContent(node)
    place(el)
    el.hidden = false
  }

  function createNodeElement(node: LayoutNode): HTMLElement {
    const el = document.createElement('div')
    el.className = `dk-${node.type}`
    el.dataset.nodeId = node.id
    return el
  }

  /** The element that already shows this node, if there is one. */
  function elementOf(node: LayoutNode): HTMLElement | undefined {
    if (node.type === 'stack') return stacks.get(node.id)?.el
    const split = splits.get(node.id)
    return split?.node.type === node.type ? split.el : undefined
  }

  function drawSplit(node: RowNode | ColumnNode, state: LayoutState, place: (el: HTMLElement) => void): void {
    let split = splits.get(node.id)
    if (split && split.node.type !== node.type) {
      discardSplit(split)
      split = undefined
    }
    const unchanged = split?.node === node && split.options === options
    if (!split) {
      split = {
        node, el: createNodeElement(node), template: '', splitters: [], panes: [], options,
        hidden: [], snapped: [], minSizes: undefined, maxSizes: undefined,
      }
      splits.set(node.id, split)
    }
    split.node = node
    split.options = options
    const { el } = split
    place(el)
    el.classList.toggle('dk-hidden', isHidden(node))

    if (unchanged) {
      // Focus and maximize are not part of the node, so the stacks still have to look.
      for (const child of node.children) drawNode(child, state, () => {})
    } else {
      const horizontal = node.type === 'row'
      const limits = node.children.map((child, i) => {
        const { min, max } = limitsOf(child, horizontal ? 'width' : 'height', splitterSize)
        const lowest = Math.max(min, node.minSizes?.[i] ?? 0)
        return { min: lowest, max: Math.max(lowest, Math.min(max, node.maxSizes?.[i] || Infinity)) }
      })
      split.hidden = node.children.map(isHidden)
      split.snapped = node.children.map((c) => c.type === 'stack' && c.snap === true && c.hidden === true)
      split.minSizes = node.minSizes || limits.some((l) => l.min > 0) ? limits.map((l) => l.min) : undefined
      split.maxSizes = limits.some((l) => l.max < Infinity) ? limits.map((l) => (l.max < Infinity ? l.max : 0)) : undefined
      setTemplate(split, { ...node, minSizes: split.minSizes })
      // A maximum is only known in px, so it depends on the size of the container.
      if (split.maxSizes) {
        limitObserver?.observe(el)
        const limited = split
        afterLayout.push(() => capSplit(limited))
      } else limitObserver?.unobserve(el)

      if (split.splitters.length !== node.children.length - 1) {
        for (const splitter of split.splitters) removeSplitter(splitter)
        split.splitters = node.children.slice(1).map((_, i) => buildSplitter(node.id, horizontal, i + 1))
      }

      // What stays is not touched, so that a panel does not notice when its neighbour goes.
      const staying = new Set<Element | undefined>(node.children.map(elementOf))
      for (const splitter of split.splitters) staying.add(splitter.el)
      // Every child stays in its own track. Placed automatically, they would move up when a
      // maximized stack leaves the grid, and shrink to a splitter's width.
      const [line, otherLine] = horizontal
        ? (['gridColumnStart', 'gridRowStart'] as const)
        : (['gridRowStart', 'gridColumnStart'] as const)
      let last: Element | null = null
      const placeInTrack = (child: HTMLElement, track: string): void => {
        const after: Element | null = last ? last.nextElementSibling : el.firstElementChild
        let next = after
        while (next && !staying.has(next)) next = next.nextElementSibling
        if (next !== child) insert(el, child, after)
        last = child
        if (child.style[line] !== track) child.style[line] = track
        if (child.style[otherLine] !== '') child.style[otherLine] = ''
      }
      const panes: HTMLElement[] = []
      node.children.forEach((child, i) => {
        if (i > 0) placeInTrack(split.splitters[i - 1].el, String(2 * i))
        drawNode(child, state, (pane) => {
          panes.push(pane)
          placeInTrack(pane, String(2 * i + 1))
        })
      })
      split.panes = panes
      split.splitters.forEach((splitter, i) => { splitter.el.hidden = !shownSplitters(split)[i + 1] })
      updateSplitterValues(split)
    }
    for (const splitter of split.splitters) splitter.el.classList.toggle('dk-covered', state.maximizedNodeId !== null)
  }

  const shownSplitters = ({ hidden, snapped }: DrawnSplit): boolean[] => splittersShown(hidden, snapped)

  function setTemplate(split: DrawnSplit, panes: Panes): void {
    const { node, el, hidden, template: old } = split
    const template = sizesToGridTemplate(panes.sizes, panes.minSizes, splitterSize, panes.units, hidden, shownSplitters(split))
    if (template !== old) el.style[node.type === 'row' ? 'gridTemplateColumns' : 'gridTemplateRows'] = template
    split.template = template
  }

  const limitObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver((entries) => {
        for (const { target } of entries) {
          const split = splits.get((target as HTMLElement).dataset.nodeId!)
          if (split?.el === target && split.maxSizes) capSplit(split)
        }
      })
    : null

  /** Keeps panes from getting larger than their maximum. */
  function capSplit(split: DrawnSplit): void {
    const { node, hidden, minSizes, maxSizes } = split
    const { space } = measureSplit(split)
    if (space > 0) setTemplate(split, capPanes({ ...node, minSizes, maxSizes }, space, hidden))
  }

  /** The nearest pane in front of `i` that is not hidden, or -1. */
  function visibleBefore({ hidden }: DrawnSplit, i: number): number {
    let before = i - 1
    while (before >= 0 && hidden[before]) before--
    return before
  }

  function removeSplitter(splitter: Splitter): void {
    splitter.stop()
    splitter.el.remove()
  }

  function discardSplit(split: DrawnSplit): void {
    for (const splitter of split.splitters) splitter.stop()
    obsolete.push(split.el)
  }

  // the splitter's aria-valuenow is the preceding pane's percentage of its two
  // neighbours, as an integer 0-100.
  function updateSplitterValues(split: DrawnSplit): void {
    const { sizes, units } = split.node
    const show = (values: readonly number[], i: number): void => {
      const before = visibleBefore(split, i)
      const pair = values[before] + values[i]
      if (pair > 0) setAttr(split.splitters[i - 1].el, 'aria-valuenow', String(Math.round((values[before] / pair) * 100)))
    }
    const measured: number[] = []
    for (let i = 1; i < sizes.length; i++) {
      if (split.hidden[i] || visibleBefore(split, i) < 0) {
        // Beside a pane that is folded away.
        setAttr(split.splitters[i - 1].el, 'aria-valuenow', split.hidden[i] ? '100' : '0')
        continue
      }
      const isFr = !split.maxSizes && (units?.[visibleBefore(split, i)] ?? 'fr') === 'fr' && (units?.[i] ?? 'fr') === 'fr'
      if (isFr) show(sizes, i)
      else measured.push(i)
    }
    // Sizes in different units can only be compared as drawn.
    if (measured.length > 0) {
      afterLayout.push(() => {
        const { panes } = measureSplit(split)
        for (const i of measured) show(panes, i)
      })
    }
  }

  /** The panes and the space they share, in layout px. */
  function measureSplit(split: DrawnSplit): { panes: number[]; space: number } {
    const { node, el, panes } = split
    const side = node.type === 'row' ? 'width' : 'height'
    const scale = scaleOf(el)[node.type === 'row' ? 'x' : 'y']
    const px = (e: HTMLElement): number => e.getBoundingClientRect()[side] / scale
    return { panes: panes.map(px), space: px(el) - shownSplitters(split).filter(Boolean).length * splitterSize }
  }

  /** The splitter in front of child `i`. */
  function buildSplitter(splitId: string, horizontal: boolean, i: number): Splitter {
    // `current` are the sizes since the last move. Any others come from outside.
    let start: { sizes: readonly number[]; current: readonly number[]; panes: number[]; space: number; scale: number } | null = null
    /** Where the pointer was when `start` was measured. Not 0 if the pane was pulled out since. */
    let offset = 0
    /** The pane this drag has folded away, by index. */
    let folded = -1
    /** Which panes were folded away before the drag, to take that back with Escape. */
    const wasHidden = new Map<number, boolean>()

    const liveNode = (): RowNode | ColumnNode | null => {
      if (engine?.getState().settings.locked) return null
      const node = engine?.findNode(splitId)
      return node?.type === 'row' || node?.type === 'column' ? node : null
    }
    /** The pane folded away here that this splitter pulls out, or -1. */
    const snappedHere = (split: DrawnSplit): number =>
      split.snapped[i] ? i : visibleBefore(split, i) < 0 ? split.snapped.lastIndexOf(true, i - 1) : -1
    const fold = (index: number, hidden: boolean): void => {
      const pane = liveNode()?.children[index]
      if (pane?.type !== 'stack') return
      if (!wasHidden.has(index)) wasHidden.set(index, !hidden)
      engine?.dispatch({ type: 'updateStack', nodeId: pane.id, patch: { hidden: hidden || undefined } })
      engine?.flush()
    }
    const canFold = (node: RowNode | ColumnNode, index: number): boolean => {
      const pane = node.children[index]
      return pane?.type === 'stack' && pane.snap === true
    }
    const smallest = (index: number): number => splits.get(splitId)!.minSizes?.[index] || MIN_PANE_PX
    const measureStart = (): void => {
      const node = liveNode()
      const split = splits.get(splitId)
      if (!node || !split) return
      const scale = scaleOf(split.el)
      start = { sizes: node.sizes, current: node.sizes, ...measureSplit(split), scale: horizontal ? scale.x : scale.y }
    }
    /** Folds a pane away that is dragged to less than half of its smallest size, and gets it out
     * again. Returns whether there is nothing to resize. */
    const snap = (node: RowNode | ColumnNode, distance: number): boolean => {
      const split = splits.get(splitId)!
      const by = (px: number): number => (px / start!.scale) * sign()
      const pulled = folded < 0 ? snappedHere(split) : -1
      if (pulled >= 0) {
        const wanted = by(distance) * (pulled === i ? -1 : 1)
        if (wanted < smallest(pulled) / 2) return true
        // It takes its space from the pane on the other side of the splitter and from no other.
        const { panes } = measureSplit(split)
        const other = pulled === i ? visibleBefore(split, i) : i
        fold(pulled, false)
        if (split.hidden[pulled]) return true // a rule of the app
        measureStart()
        const px = Math.max(0, Math.min(Math.max(wanted, smallest(pulled)), panes[other] - smallest(other)))
        panes[pulled] = px
        panes[other] -= px
        start!.panes = panes
        const missing = wanted - px
        offset = distance - missing * (pulled === i ? -1 : 1) * sign() * start!.scale
        return false
      }
      const delta = by(distance - offset)
      const index = folded >= 0 ? folded : delta > 0 ? i : visibleBefore(split, i)
      if (!canFold(node, index)) return false
      const isSmall = start!.panes[index] + (index === i ? -delta : delta) < smallest(index) / 2
      if (isSmall !== folded >= 0) fold(index, isSmall)
      folded = split.hidden[index] ? index : -1
      return folded >= 0
    }
    const resize = (sizes: readonly number[]): void => {
      engine?.dispatch({ type: 'resizeNode', nodeId: splitId, sizes: [...sizes] })
      // The engine would notify in the next frame, one frame behind the pointer.
      engine?.flush()
    }
    // By value: a change inside one of the panes may give the row a new, equal list.
    const sameSizes = (a: readonly number[] | undefined, b: readonly number[]): boolean =>
      a?.length === b.length && b.every((size, k) => size === a[k])

    /** The node with the limits that apply to its panes. */
    const panesOf = (node: RowNode | ColumnNode): Panes & { before: number } => {
      const split = splits.get(splitId)!
      return { ...node, minSizes: split.minSizes, maxSizes: split.maxSizes, before: visibleBefore(split, i) }
    }
    // With liveResize false: the sizes to set when the splitter is released.
    let waiting: readonly number[] | null = null
    const moveLine = (px: number): void => {
      splitter.el.style.transform = px ? `translate${horizontal ? 'X' : 'Y'}(${px}px)` : ''
    }

    // a row's DOM-before pane renders on the visual RIGHT under RTL (grid items flow
    // right-to-left), not the left like LTR — negate the distance so the splitter still
    // follows the pointer and the arrow keys. Vertical (column) splitters have no
    // visual/logical inversion, so this only ever applies horizontally.
    const sign = (): number => (horizontal && isRtl(splits.get(splitId)!.el) ? -1 : 1)

    const splitter = createSplitter(
      horizontal ? 'horizontal' : 'vertical',
      str(horizontal ? 'resizeColumns' : 'resizeRows'),
      {
        start() {
          offset = 0
          folded = -1
          wasHidden.clear()
          measureStart()
        },
        move(distance) {
          let node = liveNode()
          if (!node || !start) return
          // For example another layout was loaded. What was measured at the start is void.
          if (!sameSizes(node.sizes, start.current)) {
            moveLine(0)
            waiting = null
            return splitter.stop()
          }
          if (snap(node, distance)) {
            moveLine(0)
            waiting = null
            return
          }
          node = liveNode()!
          const { before, ...panes } = panesOf(node)
          if (before < 0 || start.panes[before] + start.panes[i] <= 0) return // not laid out
          const delta = ((distance - offset) / start.scale) * sign()
          const sizes = resizePanes(panes, start.panes, i, delta, start.space, before)
          if (options?.liveResize !== false) {
            resize(sizes)
            start.current = liveNode()?.sizes ?? []
            return
          }
          waiting = sizes
          moveLine(limitMove(panes, start.panes, i, delta, before) * sign())
        },
        end() {
          moveLine(0)
          if (waiting && start && sameSizes(liveNode()?.sizes, start.current)) resize(waiting)
          waiting = null
        },
        cancel() {
          moveLine(0)
          waiting = null
          const same = start && sameSizes(liveNode()?.sizes, start.current)
          // First those that come back: one pane always has to be there.
          if (same) for (const [index, hidden] of [...wasHidden].sort((a, b) => Number(a[1]) - Number(b[1]))) fold(index, hidden)
          if (start && same) resize(start.sizes)
        },
      },
    )

    setupSplitterKeyboardNav(splitter.el, (share) => {
      const node = liveNode()
      const split = splits.get(splitId)
      if (!node || !split) return
      const { panes, space } = measureSplit(split)
      const { before, ...limited } = panesOf(node)
      const towards = Number.isFinite(share) ? share * sign() : share
      const pulled = snappedHere(split)
      if (pulled >= 0) return (pulled === i ? towards < 0 : towards > 0) ? fold(pulled, false) : undefined
      const shrinking = towards > 0 ? i : before
      // It is as small as it gets, and the key says smaller.
      if (Number.isFinite(share) && canFold(node, shrinking) && panes[shrinking] <= smallest(shrinking) + 1) return fold(shrinking, true)
      if (node.children.length !== panes.length || before < 0 || panes[before] + panes[i] <= 0) return
      // Home and End mean the smallest and largest value, whichever side that is on.
      const delta = Number.isFinite(share) ? share * panes.reduce((a, b) => a + b, 0) * sign() : share
      resize(resizePanes(limited, panes, i, delta, space, before))
    })
    return splitter
  }

  const isVertical = (tabsContainer: HTMLElement): boolean =>
    tabsContainer.getAttribute('aria-orientation') === 'vertical'

  /** Scrolls the strip as little as needed to show the tab. Not scrollIntoView(), which would
   * also scroll the page around the layout. */
  function revealTab(tabsContainer: HTMLElement, tab: HTMLElement): void {
    const { start, end } = clippedBy(tabsContainer, tab)
    const by = start > 0 ? -start : end > 0 ? Math.min(end, -start) : 0
    if (by !== 0) tabsContainer[isVertical(tabsContainer) ? 'scrollTop' : 'scrollLeft'] += by
  }

  /** How many px of the tab are scrolled out at the two ends of the strip. */
  function clippedBy(tabsContainer: HTMLElement, tab: HTMLElement): { start: number; end: number } {
    if (isVertical(tabsContainer)) {
      const top = tab.offsetTop - tabsContainer.offsetTop - tabsContainer.scrollTop
      return { start: -top, end: top + tab.offsetHeight - tabsContainer.clientHeight }
    }
    const left = tab.offsetLeft - tabsContainer.offsetLeft - tabsContainer.scrollLeft
    return { start: -left, end: left + tab.offsetWidth - tabsContainer.clientWidth }
  }

  // aria-label is patched alongside the icon/title so a screen reader
  // announces the button's CURRENT action (Maximize vs Restore), not a stale one.
  function patchMaxBtn(btn: HTMLElement, maximized: boolean): void {
    if (maximized) {
      btn.replaceChildren(ICONS.restore())
      btn.title = str('restore')
      btn.setAttribute('aria-label', str('restore'))
    } else {
      btn.replaceChildren(ICONS.maximize())
      btn.title = str('maximize')
      btn.setAttribute('aria-label', str('maximize'))
    }
  }

  // Closes the WHOLE stack (every tab in it) via the stack's own id. Creation only --
  // patchHeader adds it only while isClosable(node), the same rule core's removeNode enforces.
  function createStackCloseBtn(stackId: string): HTMLElement {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'dk-stack-close'
    btn.appendChild(ICONS.close())
    btn.title = str('close')
    btn.setAttribute('aria-label', str('close'))
    btn.addEventListener('click', (e) => {
      // The second click of a double click would hit the stack that has moved up.
      if (e.detail > 1) return
      requestClose([stackId])
    })
    return btn
  }

  function drawStack(node: StackNode, state: LayoutState, place: (el: HTMLElement) => void): void {
    stackIds.push(node.id)
    const old = stacks.get(node.id)
    const { settings } = state
    const maximized = state.maximizedNodeId === node.id
    const covered = state.maximizedNodeId !== null && !maximized
    const focusedId = node.children.find((c) => c.id === state.focusedNodeId)?.id
    for (const child of node.children) present.set(child.id, child)
    const position = settings.showHeaders ? node.header ?? headerDefaults.get(node.id) ?? settings.headerPosition : 'none'
    const extra = position === 'none' ? [] : withFeatures('controls', (feature) => feature.controls?.(node) ?? []).flat()
    const controls = extra.map(({ name, label, pressed }) => `${name} ${label} ${pressed}`).join()
    const active = node.children[node.activeIndex] as PanelNode | undefined
    if (active && !covered && !isHidden(node) && !Object.values(state.edges).some((e) => e.collapsed && e.stack === node)) revealed.add(active.id)

    if (
      old && old.node === node && old.options === options && old.settings === settings && old.position === position && old.controls === controls &&
      old.maximized === maximized && old.covered === covered && old.focusedId === focusedId
    ) {
      place(old.el)
      return
    }

    const el = old?.el ?? createNodeElement(node)
    const stack: DrawnStack = { node, el, header: old?.header ?? null, settings, position, controls, maximized, covered, focusedId, options }
    stacks.set(node.id, stack)
    place(el)

    el.classList.toggle('dk-maximized', maximized)
    // Set here and not by a selector, which would also hide the stacks of another layout
    // inside the maximized panel.
    el.classList.toggle('dk-covered', covered)
    el.classList.toggle('dk-hidden', isHidden(node))
    // the STACK containing the focused component gets .dk-focused.
    el.classList.toggle('dk-focused', focusedId !== undefined)
    // Placed by CSS alone. In the document the header always comes first.
    for (const name of HEADER_POSITIONS) el.classList.toggle(`dk-header-${name}`, position === name)

    // Full rebuild ONLY when the set/order of child ids changes. activeIndex, maximized,
    // titles, and closable are all patched in place below instead, so a plain tab switch or
    // maximize toggle never tears down tab elements (focus + drag system survive).
    const sameTabs = old && old.node.children.length === node.children.length &&
      node.children.every((c, i) => c.id === old.node.children[i].id)
    // Without a header there is only the content, no .dk-header in the DOM.
    if (!sameTabs || old.options !== options || (stack.header !== null) !== (position !== 'none')) {
      const oldHeader = stack.header
      const oldScrollLeft = oldHeader?.tabs.scrollLeft ?? 0
      stack.header = position === 'none' ? null : createHeader(node)
      oldHeader?.el.remove()
      if (stack.header) {
        const { tabs } = stack.header
        el.prepend(stack.header.el)
        if (oldScrollLeft !== 0) afterLayout.push(() => { tabs.scrollLeft = oldScrollLeft })
      }
      structureChanged = true
    }

    // One persistent content element per child. Inactive tabs are hidden, not removed. An
    // element that lives in another stack moves over, and one that is already here is left
    // alone: only one of them shows, so their order does not matter.
    for (const child of node.children) {
      const content = getOrCreateContent(child)
      const hidden = child !== active
      if (hidden && renderMode(child) === 'detach') content.remove()
      else if (content.parentNode !== el) insert(el, content, null)
      if (content.hidden !== hidden) content.hidden = hidden
      setAttr(content, 'id', domId('panel', child.id))
      applyTabPanelA11y(content, domId('tab', child.id))
    }

    if (stack.header) {
      const { tabs, tabEls, maxBtn } = stack.header
      patchHeader(stack.header, node, focusedId)
      const isNew = stack.header !== old?.header
      setAttr(tabs, 'aria-orientation', position === 'left' || position === 'right' ? 'vertical' : 'horizontal')
      maxBtn.hidden = options?.buttons?.maximize === false || node.maximizable === false || edgeOf(state, node.id) !== undefined
      if (isNew || old.controls !== controls) drawControls(stack.header, extra)
      // Only on a change: a new icon between press and release would swallow the click.
      if (isNew || old.maximized !== maximized) patchMaxBtn(maxBtn, maximized)
      withFeatures('tabs', (feature) => feature.tabs?.(node, tabs, tabEls))
      const chips = [...tabs.querySelectorAll<HTMLElement>(':scope > [data-tab-group]')]
      if (chips.length !== stack.header.chips.length || chips.some((chip, i) => chip !== stack.header!.chips[i])) structureChanged = true
      stack.header.chips = chips
      if (active && old?.node.children[old.node.activeIndex]?.id !== active.id) {
        const activeTab = tabEls[node.activeIndex]
        afterLayout.push(() => revealTab(tabs, activeTab))
      }
    }
  }

  /** The buttons features have for this stack, in front of the built-in ones. */
  function drawControls(header: Header, controls: readonly StackControl[]): void {
    header.controls.querySelectorAll(':scope > .dk-control').forEach((el) => el.remove())
    header.controls.prepend(...controls.map(({ name, label, icon, pressed, run }) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `dk-control dk-control--${name}`
      btn.title = label
      btn.setAttribute('aria-label', label)
      if (pressed !== undefined) btn.setAttribute('aria-pressed', String(pressed))
      btn.append(icon())
      btn.addEventListener('click', run)
      return btn
    }))
  }

  function createHeader(node: StackNode): Header {
    const stackId = node.id
    const header = document.createElement('div')
    header.className = 'dk-header'

    const tabsContainer = document.createElement('div')
    tabsContainer.className = 'dk-tabs dk-tabs--scroll'
    applyTabListA11y(tabsContainer, str('tabs'))

    // Event delegation on tabs container
    tabsContainer.addEventListener('click', (e) => {
      const target = e.target as HTMLElement
      const tab = target.closest('.dk-tab') as HTMLElement | null
      if (!tab) return

      if (target.closest('.dk-tab__close')) {
        e.stopPropagation()
        const panelId = tab.dataset.tabPanel
        if (panelId) requestClose([panelId])
        return
      }

      const panelId = tab.dataset.tabPanel
      if (panelId) {
        engine?.dispatch({ type: 'setActivePanel', stackId, panelId })
        // Usually focused on pointerdown already, but the drag system only listens to that
        // while tabs can be dragged.
        engine?.dispatch({ type: 'focusPanel', nodeId: panelId })
      }
    })

    // The middle button closes, like in a browser.
    tabsContainer.addEventListener('auxclick', (e) => {
      const tab = e.button === 1 ? (e.target as Element).closest<HTMLElement>('.dk-tab') : null
      if (tab?.querySelector('.dk-tab__close')) requestClose([tab.dataset.tabPanel!])
    })
    // Otherwise the press starts scrolling with the middle button.
    tabsContainer.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault() })

    // The wheel scrolls the strip sideways, because the strip shows no scrollbar.
    tabsContainer.addEventListener('wheel', (e) => {
      // Tabs at the side scroll by themselves.
      if (e.ctrlKey || e.deltaX !== 0 || isVertical(tabsContainer)) return
      const before = tabsContainer.scrollLeft
      tabsContainer.scrollLeft += isRtl(tabsContainer) ? -e.deltaY : e.deltaY
      // At the end of the strip the page scrolls as usual.
      if (tabsContainer.scrollLeft !== before) e.preventDefault()
    }, { passive: false })

    // Empty tabs, patchHeader fills them.
    const tabEls = node.children.map((child) => {
      const tab = document.createElement('div')
      tab.className = 'dk-tab'
      // Tab carries its component id under a distinct key so that the content element
      // is the sole match for [data-panel-id] (node identity lives on the content).
      tab.dataset.tabPanel = child.id
      tab.id = domId('tab', child.id)
      const title = document.createElement('span')
      title.className = 'dk-tab__title'
      tab.appendChild(title)
      tabsContainer.appendChild(tab)
      return tab
    })

    setupTabKeyboardNav(tabsContainer, (tab) => {
      const panelId = tab.dataset.tabPanel
      if (panelId) {
        engine?.dispatch({ type: 'setActivePanel', stackId, panelId })
      }
    }, (tab) => {
      // Delete/Backspace routes through requestClose — the same path the
      // .dk-tab__close click uses — so closable/canClose are honored.
      const panelId = tab.dataset.tabPanel
      if (panelId) requestClose([panelId])
    }, (tab, direction) => {
      // Ctrl+Arrow moves the focused tab's component into the adjacent
      // sibling stack — the keyboard equivalent of dragging it onto that stack's tab
      // strip. Resolved fresh off the CURRENT tree (not the closed-over `node`, which
      // can be stale once in-place patching skips a header rebuild): component -> its
      // stack -> that stack's parent row/column -> the sibling stack in `direction`.
      // No sibling stack there -> no-op (never split, never crash).
      // While a stack is maximized, the tab would disappear behind it.
      const panelId = tab.dataset.tabPanel
      const state = engine?.getState()
      if (!panelId || !state || state.settings.locked || state.maximizedNodeId !== null) return
      const stack = parentIn(state, panelId)
      if (!stack || stack.type !== 'stack') return
      const container = parentIn(state, stack.id)
      if (!container || (container.type !== 'row' && container.type !== 'column')) return
      const idx = container.children.findIndex((c: LayoutNode) => c.id === stack.id)
      if (idx < 0) return
      const siblingIdx = direction === 'next' ? idx + 1 : idx - 1
      const sibling = container.children[siblingIdx]
      if (!sibling || sibling.type !== 'stack') return
      engine?.dispatch({
        type: 'moveNode',
        sourceId: panelId, targetId: sibling.id, position: 'tab',
      })
    }, (tab, direction) => {
      const panelId = tab.dataset.tabPanel!
      const stack = engine && parentIn(engine.getState(), panelId)
      if (stack?.type !== 'stack' || engine!.getState().settings.locked) return
      const at = stack.children.findIndex((c) => c.id === panelId)
      const step = direction === 'next' ? 1 : -1
      let index = at + step
      // Past the ones nobody sees.
      while (stack.children[index]?.hidden) index += step
      // And past a folded group as a whole, instead of into it.
      const group = stack.children[index]?.groupId
      if (group && stack.children[at].groupId !== group && stack.groups?.some((g) => g.id === group && g.collapsed)) {
        while (stack.children[index + step]?.groupId === group) index += step
      }
      if (!stack.children[index]) return
      engine!.dispatch({ type: 'moveNode', sourceId: panelId, targetId: stack.id, position: 'tab', index })
      // The next key press may come before the next frame.
      engine!.flush()
    })

    header.appendChild(tabsContainer)

    const controls = document.createElement('div')
    controls.className = 'dk-controls'

    const maxBtn = document.createElement('button')
    maxBtn.type = 'button'
    // Reads live state at click time because the button survives a maximize toggle.
    maxBtn.addEventListener('click', () => {
      if (!engine) return
      if (engine.getState().maximizedNodeId === stackId) {
        engine.dispatch({ type: 'restore' })
      } else {
        engine.dispatch({ type: 'maximize', nodeId: stackId })
      }
    })
    controls.appendChild(maxBtn)

    // The stack as it is at click time. `node` may be stale, because a change of the active
    // tab or a title does not rebuild the header.
    const liveStack = (): StackNode => {
      const live = engine?.findNode(stackId)
      return live?.type === 'stack' ? live : node
    }

    // opt-in popout control — only rendered when onPopout is wired up, so
    // a renderer without popout support (or a host that hasn't wired one) never
    // shows a dead button.
    if (options?.onPopout) {
      const popoutBtn = document.createElement('button')
      popoutBtn.type = 'button'
      popoutBtn.className = 'dk-popout'
      popoutBtn.appendChild(ICONS.popout())
      popoutBtn.title = str('popOut')
      popoutBtn.setAttribute('aria-label', str('popOut'))
      popoutBtn.addEventListener('click', (e) => {
        // The second click of a double click would hit the panel that has moved up.
        if (e.detail > 1) return
        // Pop out the stack's ACTIVE tab (one component), not the whole stack. Fall back to
        // the stack id only if it somehow has no active child.
        const live = liveStack()
        // Read now, because the callback may be another one than when the header was built.
        options?.onPopout?.((live.children[live.activeIndex] ?? live).id)
      })
      controls.appendChild(popoutBtn)
    }

    // opt-in custom header buttons -- rendered only when provided (no dead option).
    for (const cfg of options?.headerButtons ?? []) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'dk-header-btn'
      try {
        if (cfg.icon) btn.appendChild(cfg.icon())
      } catch (err) {
        reportError(stackId, err)
      }
      if (cfg.label) {
        const span = document.createElement('span')
        span.textContent = cfg.label
        btn.appendChild(span)
      }
      btn.setAttribute('aria-label', cfg.ariaLabel)
      btn.addEventListener('click', () => cfg.onClick(liveStack()))
      controls.appendChild(btn)
    }

    header.appendChild(controls)
    return { el: header, tabs: tabsContainer, tabEls, chips: [], controls, maxBtn }
  }

  function closeLabel(title: string): string {
    return options?.strings?.closeTab?.replace('{title}', () => title) ?? `${str('close')} ${title}`
  }

  /** Brings titles, close buttons and the active and focused tab up to date. Tab elements stay
   * the same, and with them the keyboard focus and the drag system. */
  function patchHeader(header: Header, node: StackNode, focusedId: string | undefined): void {
    const { locked } = engine!.getState().settings
    node.children.forEach((child, i) => {
      const tab = header.tabEls[i]
      const title = child.title || child.panelType
      const titleEl = tab.querySelector(':scope > .dk-tab__title')!
      if (titleEl.textContent !== title) titleEl.textContent = title
      setAttr(tab, 'title', title) // a long title is cut off
      // Names the tab, and through aria-labelledby its panel, without the close button.
      setAttr(tab, 'aria-label', title)

      let closeBtn = tab.querySelector('.dk-tab__close')
      if (child.closable === false || locked) {
        closeBtn?.remove()
      } else {
        if (!closeBtn) {
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.className = 'dk-tab__close'
          // Delete on the tab does the same, so the button is not a stop of its own.
          btn.tabIndex = -1
          btn.appendChild(ICONS.close())
          tab.appendChild(btn)
          closeBtn = btn
        }
        setAttr(closeBtn, 'aria-label', closeLabel(title))
      }

      if (tab.hidden !== (child.hidden === true)) tab.hidden = child.hidden === true
      const isActive = i === node.activeIndex
      tab.classList.toggle('dk-tab--active', isActive)
      applyTabA11y(tab, domId('panel', child.id), isActive)
      tab.classList.toggle('dk-tab--focused', child.id === focusedId)
    })

    // stack-level close control -- gated on closability so a
    // non-closable stack never shows a control core would reject anyway (see
    // handleRemoveNode's closable guard in commands.ts).
    const closeStackBtn = header.controls.querySelector(':scope > .dk-stack-close')
    if (!isClosable(node) || locked || options?.buttons?.close === false) closeStackBtn?.remove()
    else if (!closeStackBtn) header.controls.appendChild(createStackCloseBtn(node.id))
  }

  // Keyboard, scripts and the mouse all move the focus. Whatever has it decides which panel is
  // the focused one.
  function onFocusIn(e: FocusEvent): void {
    // The application may have chosen another panel in the meantime.
    if (restoringFocus && engine?.getState().focusedNodeId != null) return
    const target = e.target as HTMLElement
    const nodeId = panelAround(target)
      ?? (target.classList.contains('dk-tab') ? target.dataset.tabPanel : undefined)
    if (nodeId) engine?.dispatch({ type: 'focusPanel', nodeId })
  }

  // A click into an iframe reaches this page only as the loss of its own focus. From there to
  // the next iframe there is no event at all, so look again as long as one has the focus.
  let focusedFrame: Element | null = null
  let frameTimer: ReturnType<typeof setTimeout> | undefined
  function followFrameFocus(): void {
    clearTimeout(frameTimer)
    const active = activeElement()
    const frame = active?.tagName === 'IFRAME' ? active : null
    const nodeId = frame && frame !== focusedFrame ? panelAround(frame) : undefined
    if (nodeId) engine?.dispatch({ type: 'focusPanel', nodeId })
    focusedFrame = frame
    if (frame) frameTimer = setTimeout(followFrameFocus, 200)
  }
  function onWindowBlur(): void {
    focusedFrame = null
    followFrameFocus()
  }

  /** The id of this layout's panel around `el`. A panel may contain another layout. */
  function panelAround(el: Element): string | undefined {
    let content = el.closest<HTMLElement>('.dk-content')
    while (content) {
      const id = content.dataset.panelId
      if (id !== undefined && contentElements.get(id) === content) return id
      content = content.parentElement?.closest<HTMLElement>('.dk-content') ?? null
    }
    return undefined
  }

  function unmountRenderer(): void {
    withFeatures('destroy', (feature) => feature.destroy())
    features = []
    headerDefaults.clear()
    // Before destroy(), which ends a running drag and with that would run the rebuild.
    pendingRebuild = false
    if (dragSystem) {
      dragSystem.destroy()
      dragSystem = null
    }
    for (const split of splits.values()) for (const splitter of split.splitters) splitter.stop()
    window.removeEventListener('blur', onWindowBlur)
    clearTimeout(frameTimer)

    // fire unmount once for every live component, then drop all content elements.
    for (const [id, el] of contentElements) {
      const node = contentNodes.get(id)
      if (node) for (const cb of unmountCallbacks) safeInvoke(cb, el, node)
    }
    // The loop above already disposes registered panel instances (via the unmount
    // callback registerPanel pushes) for every id that had a contentNode. Dispose any
    // stragglers defensively (isolated) and clear unconditionally so a future mount()
    // never risks invoking a stale handle for a reused id.
    for (const [id, handle] of panelHandles) {
      try {
        handle.dispose?.()
      } catch (err) {
        reportError(id, err)
      }
    }
    panelHandles.clear()
    ownedPanels.clear()
    contentElements.clear()
    contentNodes.clear()
    mountedIds.clear()
    revealed.clear()
    watchers.clear()
    sizeObserver?.disconnect()
    limitObserver?.disconnect()
    splits.clear()
    stacks.clear()
    stackIds = []

    if (unsubscribe) {
      unsubscribe()
      unsubscribe = null
    }

    rootEl?.remove()
    rootEl?.replaceChildren()
    rootEl = null
    engine = null
    appEngine = null
    // Whoever still answers does so for the old engine.
    closing = new Set()
  }

  return {
    mount(container: HTMLElement, eng: LayoutEngine): void {
      // guard against a double-mount leaking the previous tree/subscription.
      if (rootEl) unmountRenderer()
      appEngine = eng
      engine = forUser(eng)
      if (!ownRootEl) {
        ownRootEl = document.createElement('div')
        ownRootEl.className = 'dk-root'
        // single source of truth — the same splitterSize that sizes the grid
        // template tracks is set here as --dk-splitter-size, which base.css uses to
        // size the .dk-splitter element itself.
        ownRootEl.style.setProperty('--dk-splitter-size', `${splitterSize}px`)
        ownRootEl.addEventListener('focusin', onFocusIn)
      }
      rootEl = ownRootEl
      container.appendChild(rootEl)

      window.addEventListener('blur', onWindowBlur)

      // Before the first render, so that nothing a panel does while it is mounted gets lost.
      unsubscribe = engine.subscribe(render)
      const context = createContext(rootEl, engine)
      features = (options?.features ?? []).flatMap((create) => {
        try {
          return [create(context)]
        } catch (err) {
          reportError('feature', err)
          return []
        }
      })
      render()
    },

    unmount(): void {
      unmountRenderer()
    },

    registerPanel(panelType: string, factory: PanelFactory): void {
      panelFactories.set(panelType, factory)
      // Catch up: mount any panel of this type that is already live, so registering
      // after mount behaves the same as registering before it. Panels that a factory
      // already owns are skipped — it is called once per lifetime.
      for (const [id, el] of contentElements) {
        if (ownedPanels.has(id)) continue
        const node = contentNodes.get(id)
        if (node && node.panelType === panelType && mountedIds.has(id)) safeInvoke(mountViaFactory, el, node)
      }
    },

    getRootElement(): HTMLElement | null {
      return rootEl
    },

    updateOptions(changes): void {
      // Descriptors and not values: a getter always returns the latest callback of a component.
      options = Object.defineProperties({}, {
        ...Object.getOwnPropertyDescriptors(options ?? {}), ...Object.getOwnPropertyDescriptors(changes),
      })
      splitterSize = options?.splitterSize ?? SPLITTER_SIZE
      ownRootEl?.style.setProperty('--dk-splitter-size', `${splitterSize}px`)
      render()
    },

    collectState: () => collectState(),

    createDragSource(el: HTMLElement, panelConfig: PanelConfig | (() => PanelConfig)): { destroy(): void } {
      dragSources.set(el, panelConfig)
      // Otherwise the browser takes the movement of a finger for scrolling and ends the drag.
      const { touchAction } = el.style
      el.style.touchAction = 'none'
      // Works pre-mount too: if dragSystem doesn't exist yet, mount()'s first
      // render() -> rebuildDragSystem() picks this up from dragSources above.
      dragSystem?.attachSource(el, panelConfig)
      return {
        destroy(): void {
          dragSources.delete(el)
          el.style.touchAction = touchAction
          dragSystem?.detachSource(el)
        },
      }
    },
  }
}
