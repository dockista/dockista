import type { LayoutEngine, LayoutState, PanelConfig, PanelNode, StackNode, StackNodeConfig } from '@dockista/core'
import { edgeOf, findIn, generateId, parentIn, stacksOf } from '@dockista/core/internal'
import { calculateDropZones, findClosestZone } from './drop-zones'
import type { DropZone } from './drop-zones'
import type { Box, DragInfo, Drop, DropTarget } from './feature'
import { isRtl, scaleOf } from './geometry'

export interface DragSystem {
  // `nodeId` is a panel for a tab, a stack for the free part of its header, and a tab group for
  // its chip.
  attach(el: HTMLElement, nodeId: string): void
  // makes an external element a drag source. Runs through the exact
  // same onPointerMove/onPointerUp/cleanup machinery as attach()
  // -- only the drop-time dispatch (addPanel vs moveNode) differs.
  attachSource(el: HTMLElement, config: PanelConfig | (() => PanelConfig)): void
  detachSource(el: HTMLElement): void
  destroy(): void
  // lets the renderer check whether a real drag is in progress before it tears
  // this instance down for a structural rebuild.
  isDragging(): boolean
  // see FeatureContext.dropTargetAt and FeatureContext.showPreview
  targetAt(x: number, y: number): (DropTarget & { preview: Box }) | null
  showPreview(box: Box | null): void
}

/** What the features have to say about a drag, see FeatureInstance. */
export interface DragHooks {
  drop?(drag: DragInfo): Drop | null | undefined
  canDrag?(drag: DragInfo): boolean
  adjustDrop?(target: DropTarget, drag: DragInfo): DropTarget | null
  /** Layouts on the same page with the same name exchange panels and stacks. The panel is
   * created anew in the other layout, from its `panelType` and `panelState`. */
  group?: string
  dragOver?(target: DropTarget | null, drag: DragInfo): Box | undefined
  /** What to show at the pointer instead of the title. */
  dragImage?(panels: readonly PanelNode[]): HTMLElement | undefined
}

/** A layout that takes panels from others, see DragHooks.group. */
interface Peer {
  readonly rootEl: HTMLElement
  readonly engine: LayoutEngine
  readonly group: string | undefined
  /** Shows where something from another layout would land. null: it has gone again. */
  visit(e: PointerEvent | null): Drop | null
}
const peers = new Set<Peer>()

const DRAG_THRESHOLD = 5

// A finger that moves right away scrolls the tabs or the page. One that rests this long picks
// the tab up. A resting finger trembles, so it may move further than a mouse.
const HOLD_MS = 250
const HOLD_SLOP = 10

// A tab strip scrolls while the pointer rests this close to its end. The delay keeps a click
// that slips a little from moving the tab away under the pointer.
const STRIP_EDGE = 24
const STRIP_SCROLL_DELAY_MS = 300
const STRIP_SCROLL_STEP = 8

// This close to the rim a drop goes beside the whole layout instead of beside one stack.
const RIM = 24

// constrainDrag keeps the drag proxy within the layout root's bounding rect. Skipped when
// the root hasn't been measured yet (a zero-size rect) -- a real mounted layout always
// reports a real size; only an unstubbed test environment (happy-dom's default
// getBoundingClientRect) hits this, and clamping into a degenerate rect would collapse
// every point to (0,0) instead of doing nothing -- same "unmeasured container" guard shape
// as renderer.ts's `containerPx <= 0` checks.
function clampToRoot(rootEl: HTMLElement, engine: LayoutEngine, x: number, y: number): { x: number; y: number } {
  if (!engine.getState().settings.constrainDrag) return { x, y }
  const rect = rootEl.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return { x, y }
  return {
    x: Math.max(rect.left, Math.min(x, rect.right)),
    y: Math.max(rect.top, Math.min(y, rect.bottom)),
  }
}

/** Lays an absolutely positioned element of the layout over a box in viewport px. */
export function cover(rootEl: HTMLElement, el: HTMLElement, r: Box): void {
  const rootRect = rootEl.getBoundingClientRect()
  const scale = scaleOf(rootEl)
  el.style.left = `${(r.x - rootRect.x) / scale.x + rootEl.scrollLeft}px`
  el.style.top = `${(r.y - rootRect.y) / scale.y + rootEl.scrollTop}px`
  el.style.width = `${r.width / scale.x}px`
  el.style.height = `${r.height / scale.y}px`
}

/** Where a tab lies in the strip, no matter where a transform shows it. In viewport px. */
export function restingBox(strip: HTMLElement, tab: HTMLElement): DOMRect {
  const r = strip.getBoundingClientRect()
  const scale = scaleOf(strip)
  return new DOMRect(
    r.x + (tab.offsetLeft - strip.offsetLeft - strip.scrollLeft) * scale.x,
    r.y + (tab.offsetTop - strip.offsetTop - strip.scrollTop) * scale.y,
    tab.offsetWidth * scale.x, tab.offsetHeight * scale.y,
  )
}

/** What moves when `nodeId` is dragged: a panel, a tab group or a whole stack. */
export const panelsOf = (state: LayoutState, nodeId: string | null): PanelNode[] =>
  nodeId === null ? [] : stacksOf(state).flatMap((s) => s.children.filter((c) => [s.id, c.id, c.groupId].includes(nodeId)))

/** Whether nothing is left of the stack when `nodeId` leaves it: a panel, a tab group or the
 * stack itself. */
export const holdsOnly = (stack: StackNode, nodeId: string | null): boolean =>
  stack.id === nodeId || (stack.children.length > 0 && stack.children.every((c) => c.id === nodeId || c.groupId === nodeId))

/** Beside the whole layout, which has the root node `rootId` and lies at `r`. */
export function besideAll(rootId: string, r: DOMRect, side: 'left' | 'right' | 'top' | 'bottom', rtl: boolean): { target: DropTarget; preview: Box } {
  const horizontal = side === 'left' || side === 'right'
  // A third of the space: half of it for one more panel would squeeze all others.
  const width = horizontal ? r.width / 3 : r.width
  const height = horizontal ? r.height : r.height / 3
  const position = horizontal && rtl ? (side === 'left' ? 'right' : 'left') : side
  return {
    target: { targetId: rootId, position, size: 1 / 2 }, // next to the layout, which counts as 1
    preview: { x: side === 'right' ? r.right - width : r.x, y: side === 'bottom' ? r.bottom - height : r.y, width, height },
  }
}

// onDragEnd (optional) fires once, synchronously, when an in-progress drag is
// torn down via cleanup() — i.e. exactly the signal the renderer needs to run a
// rebuild it deferred while this drag was active. Never fires for a plain click
// (pointerdown+pointerup with no threshold crossed).
// Also fires when something from another layout of the group has left this one again.
// onError gets what a drag source's factory, or the command made from it, throws.
export function createDragSystem(
  rootEl: HTMLElement,
  engine: LayoutEngine,
  onDragEnd: () => void,
  onError: (targetId: string, err: unknown) => void,
  hooks: DragHooks = {},
): DragSystem {
  const attachedTabs = new Map<HTMLElement, (e: PointerEvent) => void>()
  // external drag sources (e.g. palette items), tracked the same way as
  // attachedTabs so destroy() can tear every one of them down too.
  const attachedSources = new Map<HTMLElement, (e: PointerEvent) => void>()
  // Follows the pointer. A finger that only rests has picked the tab up and sees it, too, but
  // has not asked to put it anywhere: that is what dragActive says.
  let proxy: HTMLElement | null = null
  let indicator: HTMLElement | null = null
  // null while something new is dragged in, see dragAddConfig
  let dragSourceId: string | null = null
  let dragAddConfig: PanelConfig | (() => PanelConfig) | null = null
  let dragActive = false
  let holdTimer = 0
  /** The other layout the pointer is over. */
  let host: Peer | null = null
  let startX = 0
  let startY = 0
  let dragTitle = ''
  let lastMoveX = 0
  let lastMoveY = 0
  let lastEvent: PointerEvent | null = null
  let moveRafScheduled = false
  // when the pointer reached the end of a tab strip that can scroll further, 0 elsewhere
  let stripEdgeSince = 0
  let capturedEl: HTMLElement | null = null
  // also doubles as "the pointerId that owns the current drag session" — set at
  // pointerdown, read by onPointerMove/onPointerUp to ignore any other pointer's
  // events, cleared (via releaseCapture) by cleanup().
  let activePointerId: number | null = null

  // pointer capture keeps the pointermove/up stream flowing to the captured
  // element even when the cursor crosses an iframe (charts, embedded content) —
  // without it, moving over an iframe silently drops the drag.
  function releaseCapture(): void {
    if (capturedEl && activePointerId !== null) {
      capturedEl.releasePointerCapture?.(activePointerId)
    }
    capturedEl = null
    activePointerId = null
  }

  function createProxy(title: string): HTMLElement {
    const el = document.createElement('div')
    el.className = 'dk-drag-proxy'
    const own = hooks.dragImage?.(panelsOf(engine.getState(), dragSourceId))
    el.classList.toggle('dk-drag-proxy--custom', own !== undefined)
    el.append(own ?? title)
    // Inside the root it inherits theme and font. As a popover it is still positioned
    // relative to the viewport when an ancestor of the root has a transform.
    el.setAttribute('popover', 'manual')
    rootEl.appendChild(el)
    el.showPopover?.()
    return el
  }

  function getOrCreateIndicator(): HTMLElement {
    if (!indicator || !indicator.parentNode) {
      indicator = document.createElement('div')
      indicator.className = 'dk-drop-indicator'
      rootEl.prepend(indicator) // in front of the compass, see compass.css
    }
    return indicator
  }

  // base.css makes a maximized stack an absolute overlay covering the whole root — every
  // other stack is hidden underneath it, so it must not be a drop target. Compared here
  // instead of in the selector, because an id can contain any character.
  function targetStacks(): HTMLElement[] {
    const maximizedId = engine.getState().maximizedNodeId
    return Array.from(rootEl.querySelectorAll<HTMLElement>('.dk-stack'))
      // Not the stacks of another layout inside a panel.
      .filter((stack) => stack.closest('.dk-root') === rootEl && !stack.classList.contains('dk-covered'))
      .filter((stack) => !maximizedId || stack.dataset.nodeId === maximizedId || stack.closest('.dk-float'))
  }

  const contains = (el: Element, x: number, y: number): boolean => {
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  }

  /** What lies in front at this point: a floating window, an area that is peeking, or null for
   * the layout itself. */
  function surfaceAt(x: number, y: number): Element | null {
    const front = Array.from(rootEl.querySelectorAll<HTMLElement>('.dk-float, .dk-edge--peek'))
      .filter((el) => el.closest('.dk-root') === rootEl && contains(el, x, y))
    const height = (el: HTMLElement): number => (el.classList.contains('dk-float') ? Number(el.style.zIndex) || 0 : -1)
    return front.sort((a, b) => height(b) - height(a))[0] ?? null
  }

  function collectZones(): DropZone[] {
    const { root } = engine.getState()
    const surface = surfaceAt(lastMoveX, lastMoveY)
    const onEdge = Array.from(rootEl.querySelectorAll('.dk-edge')).some((el) => el.closest('.dk-root') === rootEl && contains(el, lastMoveX, lastMoveY))
    if (!surface && !onEdge && (!root || root.type === 'panel')) {
      const { x, y, width, height } = rootEl.getBoundingClientRect()
      if (width <= 0 || height <= 0) return []
      // In an empty layout there is no target to name; the new panel becomes the layout.
      if (!root) return [{ nodeId: '', position: 'tab', x, y, width, height }]
      // A single panel without a stack has no tabs to join, only sides.
      return calculateDropZones(root.id, { x, y, width, height }, isRtl(rootEl)).filter((z) => z.position !== 'tab')
    }

    const zones: DropZone[] = []
    const dragged = new Set(panelsOf(engine.getState(), dragSourceId).map((c) => c.id))
    const candidates = targetStacks().filter((stack) => stack.closest('.dk-float, .dk-edge--peek') === surface)
    // Only the stack under the pointer matters. Between two of them the nearest zone wins.
    const under = candidates.filter((stack) => contains(stack, lastMoveX, lastMoveY))
    ;(under.length > 0 ? under : candidates).forEach((stack) => {
      const nodeId = stack.dataset.nodeId
      if (!nodeId || nodeId === dragSourceId) return
      const state = engine.getState()
      const { locked } = (findIn(state, nodeId) as StackNode | undefined) ?? {}
      if (locked === 'no-drop') return
      const allowed = (zone: DropZone): boolean => zone.position !== 'tab' || !locked
      const isArea = edgeOf(state, nodeId) !== undefined
      // resolved once per stack (not per tab) -- every tab zone in this stack
      // shares the same header direction, same scope as the calculateDropZones call
      // below that already reads it.
      const stackRtl = isRtl(stack)
      const rect = stack.getBoundingClientRect()
      const header = stack.querySelector(':scope > .dk-header')
      const strip = header?.querySelector(':scope > .dk-tabs')
      const vertical = strip?.getAttribute('aria-orientation') === 'vertical'
      // The header's zones come BEFORE the coarse 5-zone set below -- findClosestZone
      // short-circuits on the first zero-distance match it scans, so a point genuinely
      // inside a tab's own rect must resolve to ITS (index-aware) zone.
      let index = 0
      if (strip && !locked) {
        const visible = strip.getBoundingClientRect()
        for (const tabEl of Array.from(strip.children)) {
          // A dragged tab keeps its place when it is dropped on itself. It does not count
          // for the others -- that keeps `index` numbered exactly like the POST-removal
          // array core splices into (see placeNode/handleMoveNode in commands.ts), whether
          // the hovered stack is the source's own stack or a different one.
          const { tabPanel } = (tabEl as HTMLElement).dataset
          // Chips of tab groups lie between the tabs and take no index of their own.
          if (tabPanel === undefined) continue
          const isDragged = dragged.has(tabPanel)
          const r = strip.classList.contains('dk-tabs--smooth') ? restingBox(strip as HTMLElement, tabEl as HTMLElement) : tabEl.getBoundingClientRect()
          // Tabs scrolled out of the strip lie over the stacks beside it. Only the visible
          // part counts, unless the strip has not been measured.
          const left = visible.width > 0 ? Math.max(r.left, visible.left) : r.left
          const right = visible.width > 0 ? Math.min(r.right, visible.right) : r.right
          const top = visible.height > 0 ? Math.max(r.top, visible.top) : r.y
          const bottom = visible.height > 0 ? Math.min(r.bottom, visible.bottom) : r.y + r.height
          if (right > left && bottom > top) {
            zones.push({ nodeId, position: 'tab', index, exact: isDragged, rtl: stackRtl, vertical, x: left, y: top, width: right - left, height: bottom - top })
          }
          if (!isDragged) index++
        }
      }
      const h = header?.getBoundingClientRect()
      const whole: DropZone = { nodeId, position: 'tab', x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      if (isArea) {
        // An area at the rim only takes tabs, wherever they are dropped on it.
        if (!locked) zones.push(whole)
        return
      }
      if (!h || h.width <= 0) {
        zones.push(...calculateDropZones(nodeId, rect, stackRtl).filter(allowed))
        return
      }
      // The rest of the header appends. The coarse zones share what is left of the stack,
      // above the header or below it.
      if (!locked) zones.push({ nodeId, position: 'tab', index, exact: true, x: h.x, y: h.y, width: h.width, height: h.height })
      const headerFirst = vertical ? h.left - rect.left <= rect.right - h.right : h.top - rect.top <= rect.bottom - h.bottom
      const content = vertical
        ? { x: headerFirst ? h.right : rect.x, y: rect.y, width: rect.width - h.width, height: rect.height }
        : { x: rect.x, y: headerFirst ? h.bottom : rect.y, width: rect.width, height: rect.height - h.height }
      zones.push(...calculateDropZones(nodeId, content, stackRtl, rect).filter(allowed))
    })
    return zones
  }

  /** Where a drop at this point goes without any feature. Outside the layout there is no place,
   * which is how a drag is cancelled with the mouse. An unmeasured root cannot tell (see
   * clampToRoot). */
  function placeAt(x: number, y: number): { target: DropTarget; preview: Box } | null {
    lastMoveX = x
    lastMoveY = y
    const r = rootEl.getBoundingClientRect()
    const outside = x < r.left || x > r.right || y < r.top || y > r.bottom
    if ((outside && r.width > 0 && r.height > 0) || engine.getState().settings.locked) return null
    const rim = rimAt(x, y)
    if (rim) return rim
    // Looked up for every frame and again for the drop, because the layout may change or scroll
    // in the middle of a drag.
    const zone = findClosestZone(collectZones(), x, y)
    if (!zone) return null
    // The middle of a locked stack: its sides are near, but not where the pointer is.
    const stack = findIn(engine.getState(), zone.nodeId)
    if (stack?.type === 'stack' && stack.locked && !isInside(zone, x, y)) return null
    // Only a header zone has an index. Without the key the tab is appended.
    const index = resolveDropIndex(zone, x, y)
    // Draw where the panel will LAND (preview), not the narrow hit strip — so a top-edge
    // hover highlights the top half, a center hover the whole panel, etc. Per-tab reorder
    // zones have no preview and fall back to their hit rect (the tab header segment).
    return {
      target: { targetId: zone.nodeId, position: zone.position, ...(index !== undefined ? { index } : {}) },
      preview: zone.preview ?? zone,
    }
  }

  const isInside = (zone: DropZone, x: number, y: number): boolean =>
    x >= zone.x && x <= zone.x + zone.width && y >= zone.y && y <= zone.y + zone.height

  /** At the rim of the layout the panel goes beside everything. */
  function rimAt(x: number, y: number): { target: DropTarget; preview: Box } | null {
    const { root, maximizedNodeId } = engine.getState()
    // With a single stack that is the same as beside this stack.
    if (!root || root.type === 'panel' || root.type === 'stack' || maximizedNodeId || surfaceAt(x, y)) return null
    const el = rootEl.querySelector<HTMLElement>(':scope > .dk-row, :scope > .dk-column')
    // Not only on the tree: with the cards of spaced.css there is a gap around it.
    if (!el || Array.from(rootEl.querySelectorAll('.dk-edge')).some((area) => area.closest('.dk-root') === rootEl && contains(area, x, y))) return null
    // With minimum sizes the panes can reach out of the tree and scroll.
    if (!contains(el, x, y) && targetStacks().some((stack) => contains(stack, x, y))) return null
    // Tabs at the rim stay tabs.
    if (Array.from(el.querySelectorAll('.dk-header')).some((header) => header.closest('.dk-root') === rootEl && contains(header, x, y))) return null
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return null // not laid out
    // Not in a layout so small that the rim would be most of it.
    const rim = Math.min(RIM, r.width / 8, r.height / 8)
    const [distance, side] = ([[x - r.left, 'left'], [r.right - x, 'right'], [y - r.top, 'top'], [r.bottom - y, 'bottom']] as const)
      .reduce((a, b) => (b[0] < a[0] ? b : a))
    return distance > rim ? null : besideAll(root.id, r, side, isRtl(rootEl))
  }

  /** Scrolls an overflowing tab strip while the pointer rests at its end. Returns whether to
   * look again in the next frame, because a resting pointer sends no events. */
  function scrollStripAtEdge(x: number, y: number): boolean {
    for (const stack of targetStacks()) {
      const strip = stack.querySelector<HTMLElement>(':scope > .dk-header > .dk-tabs')
      const h = strip?.parentElement?.getBoundingClientRect()
      if (!strip || !h || x < h.left || x > h.right || y < h.top || y > h.bottom) continue
      const r = strip.getBoundingClientRect()
      const step = x < r.left + STRIP_EDGE ? -STRIP_SCROLL_STEP : x > r.right - STRIP_EDGE ? STRIP_SCROLL_STEP : 0
      if (step === 0) break
      const now = performance.now()
      if (stripEdgeSince === 0) stripEdgeSince = now
      if (now - stripEdgeSince < STRIP_SCROLL_DELAY_MS) return true
      const before = strip.scrollLeft
      strip.scrollLeft += step
      return strip.scrollLeft !== before
    }
    stripEdgeSince = 0
    return false
  }

  // an exact zone's `index` is final. Any other tab zone's (see collectZones above) is
  // the index of ITS OWN tab -- refined here into the actual splice index using the
  // drop point's position within that zone: before the zone's horizontal midpoint
  // means "insert before this tab" (its own index), at/past it means "insert after"
  // (index + 1). Non-tab-specific zones never set `index`, so this stays undefined
  // for them and the caller omits the payload key entirely (append, legacy behavior).
  // under RTL a stack's DOM-before tab renders on the visual RIGHT (same
  // mirroring as calculateDropZones) -- so the visual-left half of the zone means
  // "insert after" and the visual-right half means "insert before", the exact
  // opposite of LTR. zone.rtl carries the owning stack's direction (set in
  // collectZones above); it's always defined alongside zone.index.
  function resolveDropIndex(zone: DropZone, x: number, y: number): number | undefined {
    if (zone.index === undefined || zone.exact) return zone.index
    if (zone.vertical) return y < zone.y + zone.height / 2 ? zone.index : zone.index + 1
    const beforeMidpoint = x < zone.x + zone.width / 2
    const insertBefore = zone.rtl ? !beforeMidpoint : beforeMidpoint
    return insertBefore ? zone.index : zone.index + 1
  }

  function showIndicator(r: Box, position = ''): void {
    const ind = getOrCreateIndicator()
    ind.dataset.position = position
    cover(rootEl, ind, r)
    ind.classList.add('dk-drop-indicator--visible')
  }

  function hideIndicator(): void {
    indicator?.classList.remove('dk-drop-indicator--visible')
  }

  const showPreview = (box: Box | null): void => (box ? showIndicator(box) : hideIndicator())

  function show(to: Drop | null): void {
    const box = hooks.dragOver?.(to?.target ?? null, dragInfo()) ?? to?.preview
    if (box) showIndicator(box, to?.target?.position)
    else hideIndicator()
  }

  function processMoveFrame(): void {
    moveRafScheduled = false
    if (!proxy) return

    const { x, y } = clampToRoot(rootEl, engine, lastMoveX, lastMoveY)
    proxy.style.left = `${x + 10}px`
    proxy.style.top = `${y + 10}px`
    if (!dragActive) return

    if (scrollStripAtEdge(lastMoveX, lastMoveY)) scheduleMoveFrame()
    const to = look()
    show(host ? null : to)
  }

  const self: Peer = {
    rootEl, engine, group: hooks.group,
    visit(e) {
      if (e) {
        lastMoveX = e.clientX
        lastMoveY = e.clientY
      }
      lastEvent = e
      const to = e && !engine.getState().settings.locked ? landing() : null
      if (e) show(to)
      else {
        hideIndicator()
        onDragEnd()
      }
      return to
    },
  }
  if (hooks.group !== undefined) peers.add(self)

  /** Like landing(), but also in the other layouts of the group. Not for a tab group, which is no
   * node that could be taken out, nor for something new. */
  function look(): Drop | null {
    const canLeave = dragSourceId !== null && findIn(engine.getState(), dragSourceId)
    const inside = canLeave ? peerAt(lastMoveX, lastMoveY) : self
    const next = inside === self ? null : inside
    if (next !== host) host?.visit(null)
    // What the features show here, for example the compass, does not belong to that layout.
    if (next && !host) onDragEnd()
    host = next
    return host ? host.visit(lastEvent) : landing()
  }

  /** The layout of the group at this point, the inner one if one lies in a panel of another. */
  function peerAt(x: number, y: number): Peer | null {
    const dragged = new Set(panelsOf(engine.getState(), dragSourceId).map((c) => c.id))
    // A panel cannot be dropped into itself.
    const isInDragged = (el: HTMLElement): boolean => {
      const content = el.parentElement?.closest<HTMLElement>('.dk-content')
      return content ? (rootEl.contains(content) && dragged.has(content.dataset.panelId!)) || isInDragged(content) : false
    }
    let at = [...peers].filter((p) => p.group === hooks.group && contains(p.rootEl, x, y) && !isInDragged(p.rootEl))
    if (at.length > 1) {
      // A floating window of the outer layout may lie above the inner one.
      const top = (rootEl.getRootNode() as Document | ShadowRoot).elementFromPoint?.(x, y)
      if (top) at = at.filter((p) => p.rootEl.contains(top))
    }
    return at.reduce<Peer | null>((a, b) => (!a || a.rootEl.contains(b.rootEl) ? b : a), null)
  }

  /** Takes the panel or stack out here and puts it into the other layout. */
  function handOver(sourceId: string, peer: Peer, { target, run }: Drop): void {
    const node = findIn(engine.getState(), sourceId) as PanelNode | StackNode
    const state = peer.engine.getState()
    const isTaken = (id: string): boolean =>
      findIn(state, id) !== undefined || stacksOf(state).some((s) => s.groups?.some((g) => g.id === id))
    const ids = new Map<string, string>()
    const fresh = (id: string): string => ids.get(id) ?? ids.set(id, isTaken(id) ? generateId() : id).get(id)!
    // The properties of an area at the rim stay with the area, as in core.
    const whole = node.type !== 'stack' ? undefined
      : edgeOf(engine.getState(), sourceId) ? { ...node, keepEmpty: undefined, header: undefined } : node
    const panels = node.type === 'stack' ? node.children : [node]
    const stack: StackNodeConfig = {
      ...whole,
      type: 'stack',
      id: fresh(whole?.id ?? generateId()),
      children: panels.map((c) => ({ ...c, id: fresh(c.id), groupId: whole && c.groupId && fresh(c.groupId) })),
      groups: whole?.groups?.map((g) => ({ ...g, id: fresh(g.id) })),
    }
    peer.engine.transaction(() => {
      peer.engine.dispatch({ type: 'insertNode', node: stack, ...(target ?? { targetId: state.root?.id ?? '', position: 'right' }) })
      if (!target) run!(stack.id!)
      // An interceptor may refuse either step. The panel must be in exactly one layout then.
      if (!peer.engine.findNode(stack.children[0].id!)) return
      engine.dispatch({ type: 'detachNode', nodeId: sourceId })
      if (engine.findNode(sourceId)) throw new Error(`"${sourceId}" could not leave its layout`)
    })
  }

  const dragInfo = (): DragInfo => ({ nodeId: dragSourceId, x: lastMoveX, y: lastMoveY, event: lastEvent! })

  /** What a drop at the pointer does: what a feature wants, else one of the usual places. */
  function landing(): Drop | null {
    const drag = dragInfo()
    const drop = contains(rootEl, drag.x, drag.y) ? hooks.drop?.(drag) : undefined
    if (drop === null) return null
    const found: Drop | null = drop ?? placeAt(drag.x, drag.y)
    if (!found?.target || !hooks.adjustDrop) return found
    const target = hooks.adjustDrop(found.target, drag)
    if (!target) return null
    const isSame = (['targetId', 'position', 'index'] as const).every((key) => target[key] === found.target![key])
    return { target, preview: (!isSame && previewOf(target)) || found.preview }
  }

  /** Where a target lies that a feature has chosen. A panel stands for the stack it is in. */
  function previewOf({ targetId, position }: DropTarget): Box | undefined {
    const state = engine.getState()
    const id = findIn(state, targetId)?.type === 'panel' ? parentIn(state, targetId)?.id : targetId
    const el = Array.from(rootEl.querySelectorAll<HTMLElement>('[data-node-id]'))
      .find((el) => el.dataset.nodeId === id && el.closest('.dk-root') === rootEl)
    return el && calculateDropZones(targetId, el.getBoundingClientRect(), isRtl(el)).find((z) => z.position === position)?.preview
  }

  // Throttle visual updates via RAF
  function scheduleMoveFrame(): void {
    if (moveRafScheduled) return
    moveRafScheduled = true
    requestAnimationFrame(processMoveFrame)
  }

  function onPointerMove(e: PointerEvent): void {
    // ignore events from any pointer other than the one that started this drag
    // (a second finger, a stray mouse move from another device, etc).
    if (e.pointerId !== activePointerId) return
    // the primary button was released without a pointerup ever reaching us —
    // e.g. released over an iframe or another window — so the drag is stuck. Abort.
    if (e.buttons === 0) {
      cleanup()
      return
    }

    lastMoveX = e.clientX
    lastMoveY = e.clientY
    lastEvent = e

    if (!dragActive) {
      const distance = Math.max(Math.abs(e.clientX - startX), Math.abs(e.clientY - startY))
      if (distance < (holdTimer ? HOLD_SLOP : DRAG_THRESHOLD)) return
      // Too early for a drag, so this finger scrolls.
      if (holdTimer) return cleanup()
      if (!proxy && !pickUp()) return
      dragActive = true
    }

    scheduleMoveFrame()
  }

  /** Returns whether this may be dragged. If not, the pointer does nothing any more. */
  function pickUp(): boolean {
    if (hooks.canDrag?.(dragInfo()) === false) {
      cleanup()
      return false
    }
    proxy = createProxy(dragTitle)
    document.body.classList.add('dk-dragging-tab')
    scheduleMoveFrame()
    return true
  }

  function onPointerUp(e: PointerEvent): void {
    // ignore a pointerup/pointercancel from a pointer that isn't the one
    // driving this drag.
    if (e.pointerId !== activePointerId) return
    lastMoveX = e.clientX
    lastMoveY = e.clientY
    lastEvent = e
    const to = dragActive ? look() : null
    const peer = host
    const sourceId = dragSourceId
    const addConfig = dragAddConfig
    // The drag is over, whatever the code below throws.
    cleanup()
    if (!to) return
    try {
      if (sourceId && peer) handOver(sourceId, peer, to)
      else if (sourceId) move(sourceId, to)
      else if (addConfig) add(addConfig, to)
    } catch (err) {
      onError(to.target?.targetId ?? sourceId ?? '', err)
    }
  }

  function move(sourceId: string, { target, run }: Drop): void {
    if (target) engine.dispatch({ type: 'moveNode', sourceId, ...target })
    else run!(sourceId)
  }

  function add(source: PanelConfig | (() => PanelConfig), { target, run }: Drop): void {
    // the factory form is only ever invoked here, at a completed
    // drop -- never at attachSource() or drag-start time -- so a palette item
    // dragged and dropped N times (or dropped outside every zone and never
    // reaching here) creates exactly the components that were actually placed,
    // each with its own fresh id (addPanel -> generateId in commands.ts).
    const config = typeof source === 'function' ? source() : source
    if (target) return engine.dispatch({ type: 'addPanel', panel: config, ...target })
    // Added first, so that a feature only has to know how to move things.
    const panel = { ...config, id: config.id ?? generateId() }
    engine.transaction(() => {
      engine.dispatch({ type: 'addPanel', panel, targetId: engine.getState().root?.id ?? '', position: 'right' })
      run!(panel.id)
    })
  }

  // cancellation paths. cleanup() never dispatches moveNode on its own (only
  // onPointerUp does that, before calling it) — so calling cleanup() directly here
  // is exactly "abort the drag, move nothing".
  function onKeyDown(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return
    // The same Escape must not also close a dialog around the layout.
    if (proxy) e.preventDefault()
    cleanup()
  }

  function onOtherPointer(e: PointerEvent): void {
    // Only fingers count: a mouse may lie on the table while a finger drags.
    if (e.pointerType === 'touch' && !e.isPrimary) cleanup()
  }

  // A long press asks for a menu in the middle of the drag. Once the pointer has moved nobody
  // wants one. Before that, a menu of the layout or of the application ends the drag, and the
  // one of the browser stays away.
  function onMenuCapture(e: Event): void {
    if (!dragActive) return
    e.preventDefault()
    e.stopPropagation()
  }
  function onMenu(e: Event): void {
    if (!proxy) return
    if (e.defaultPrevented) cleanup()
    else e.preventDefault()
  }

  // The browser would take a movement of the finger or the pen for scrolling and end the drag.
  function onTouchMove(e: TouchEvent): void {
    if (activePointerId !== null && !holdTimer && e.cancelable) e.preventDefault()
  }

  function listen(change: 'addEventListener' | 'removeEventListener'): void {
    document[change]('pointermove', onPointerMove as EventListener)
    document[change]('pointerup', onPointerUp as EventListener)
    document[change]('pointercancel', onPointerCancel as EventListener)
    document[change]('pointerdown', onOtherPointer as EventListener, true)
    // let the user cancel a stuck/unwanted drag — Escape, or losing window
    // focus entirely (e.g. alt-tab mid-drag) — without dispatching a move.
    document[change]('keydown', onKeyDown as EventListener)
    window[change]('blur', onWindowBlur)
    document[change]('contextmenu', onMenuCapture, true)
    document[change]('contextmenu', onMenu)
  }

  // pointercancel means the platform revoked the pointer stream
  // (e.g. the OS started a scroll/gesture, or the tab lost the pointer to another
  // surface) — it is an abort signal, not a drop. It must route here (cleanup only,
  // like Escape/blur), never through onPointerUp's dispatch path, or a cancelled
  // pointer sitting over a valid zone would wrongly complete a move.
  function onPointerCancel(e: PointerEvent): void {
    // same pointerId filtering as every other pointer handler in this session.
    if (e.pointerId !== activePointerId) return
    cleanup()
  }

  function onWindowBlur(): void {
    cleanup()
  }

  function cleanup(): void {
    // capture before resetting — only a real drag being torn down should
    // notify the renderer. A plain click's pointerup (threshold never crossed)
    // routes through here too and must stay silent.
    // With a finger, the tab is picked up before it moves.
    const wasDragging = proxy !== null
    releaseCapture()
    if (proxy) {
      proxy.remove()
      proxy = null
    }
    hideIndicator()
    if (indicator) {
      indicator.remove()
      indicator = null
    }
    document.body.classList.remove('dk-dragging-tab')
    listen('removeEventListener')
    host?.visit(null)
    host = null
    clearTimeout(holdTimer)
    holdTimer = 0
    dragSourceId = null
    dragAddConfig = null
    dragActive = false
    moveRafScheduled = false
    stripEdgeSince = 0
    lastEvent = null
    if (wasDragging) onDragEnd()
  }

  /** The pointer is down. The drag starts once it has moved, or for a finger on a tab once it
   * has rested. */
  function begin(e: PointerEvent, el: HTMLElement, title: string): void {
    // capture so the pointer stream keeps reaching `el` even over an
    // iframe (e.g. a chart panel) that would otherwise swallow the events.
    el.setPointerCapture?.(e.pointerId)
    capturedEl = el
    activePointerId = e.pointerId
    dragTitle = title
    startX = lastMoveX = e.clientX
    startY = lastMoveY = e.clientY
    lastEvent = e
    listen('addEventListener')
  }

  function attach(tabEl: HTMLElement, nodeId: string): void {
    const handler = (e: PointerEvent) => {
      if (e.button !== 0) return // Only primary button
      // a drag already in progress owns the pointer stream — ignore any other
      // pointer's pointerdown rather than stealing/resetting the active drag.
      if (proxy) return
      const isTouch = e.pointerType === 'touch'
      // The second finger that has just ended a drag must not start the next one.
      if (isTouch && !e.isPrimary) return
      // a pointerdown that starts on the close icon must not begin a drag --
      // otherwise the tab's click handler (which does the actual close) never fires
      // cleanly and the user gets a drag instead of a close. Let the event fall
      // through untouched so the renderer's delegated click listener handles it.
      if ((e.target as Element | null)?.closest?.('.dk-tab__close')) return
      const state = engine.getState()
      const node = findIn(state, nodeId)
      // Only the free part of a header. The tabs and buttons in it have their own handlers.
      if (node?.type === 'stack' && (e.target as Element).closest('.dk-tab, button, input, [data-tab-group]')) return
      const select = (): void => {
        if (node?.type !== 'panel') return
        tabEl.focus?.({ preventScroll: true }) // click focuses the tab
        // pointerdown on a tab also focuses its component in engine state
        // (distinct from the DOM .focus() above — this is the .dk-focused/
        // .dk-tab--focused model, not keyboard focus).
        engine.dispatch({ type: 'focusPanel', nodeId })
      }
      // A finger may only want to scroll. Its tap selects the tab with the click that follows.
      if (!isTouch) {
        select()
        e.preventDefault()
      }
      const panels = panelsOf(state, nodeId)
      if (state.settings.locked || panels.length === 0 || panels.some((p) => p.movable === false)) return
      const shown = node?.type === 'stack' ? panels[node.activeIndex] : panels[0]
      begin(e, tabEl, (shown.title || shown.panelType) + (panels.length > 1 ? ` +${panels.length - 1}` : ''))
      dragSourceId = nodeId
      if (!isTouch) return
      holdTimer = window.setTimeout(() => {
        holdTimer = 0
        if (pickUp()) select()
      }, HOLD_MS)
    }

    // Unlike `none` in the stylesheet this lets a finger scroll the tabs, see onTouchMove for
    // the rest. That listener is there from the start: Safari ignores one that comes later.
    tabEl.addEventListener('touchmove', onTouchMove, { passive: false })
    tabEl.addEventListener('pointerdown', handler)
    attachedTabs.set(tabEl, handler)
  }

  // An element of the application. There is no tab to select, and a finger drags it right away,
  // because nothing scrolls below it.
  function attachSource(el: HTMLElement, config: PanelConfig | (() => PanelConfig)): void {
    detachSource(el) // the new config replaces the old one
    const handler = (e: PointerEvent) => {
      if (e.button !== 0 || proxy || (e.pointerType === 'touch' && !e.isPrimary) || engine.getState().settings.locked) return
      e.preventDefault()
      // Proxy label: read the config's title only when it's a plain object -- never
      // call a factory just to preview a title, since the factory is only meant to
      // run once, at a completed drop (see add()).
      begin(e, el, (typeof config === 'object' ? config.title || config.panelType : null)
        || el.textContent?.trim() || 'Component')
      dragAddConfig = config
    }

    el.addEventListener('pointerdown', handler)
    attachedSources.set(el, handler)
  }

  function detachSource(el: HTMLElement): void {
    const handler = attachedSources.get(el)
    if (!handler) return
    el.removeEventListener('pointerdown', handler)
    attachedSources.delete(el)
  }

  function destroy(): void {
    peers.delete(self)
    cleanup()
    for (const [el, handler] of attachedTabs) {
      el.removeEventListener('pointerdown', handler)
      el.removeEventListener('touchmove', onTouchMove)
    }
    attachedTabs.clear()
    for (const [el, handler] of attachedSources) {
      el.removeEventListener('pointerdown', handler)
    }
    attachedSources.clear()
  }

  function isDragging(): boolean {
    return proxy !== null
  }

  function targetAt(x: number, y: number): (DropTarget & { preview: Box }) | null {
    const place = placeAt(x, y)
    return place && { ...place.target, preview: place.preview }
  }

  return { attach, attachSource, detachSource, destroy, isDragging, targetAt, showPreview }
}
