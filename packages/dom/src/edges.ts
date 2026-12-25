import { isHidden } from '@dockista/core/internal'
import type { EdgeArea, EdgeName, LayoutState } from '@dockista/core'
import type { FeatureContext, FeatureInstance, RendererFeature } from './feature'
import { ICONS } from './icons'
import { trackPointer } from './pointer'

export interface EdgesOptions {
  /** Shows a panel of an auto-hide area already when the pointer rests on its tab for this
   * long, in ms. Without it only on a click. */
  hoverDelay?: number
  /** Dragging a panel to the very rim of the layout puts it into the area there, and creates
   * one if there is none. Default true, or only for these edges. */
  dock?: boolean | readonly EdgeName[]
}

interface View {
  name: EdgeName
  area: EdgeArea
  el: HTMLElement
  body: HTMLElement
  sash: HTMLElement
  /** The size while the sash is dragged. */
  drag: number | null
}

// Left and right first: they take the full height, top and bottom fit in between.
const NAMES: readonly EdgeName[] = ['left', 'right', 'top', 'bottom']
const PADDING = { left: 'paddingLeft', right: 'paddingRight', top: 'paddingTop', bottom: 'paddingBottom' } as const
const OPPOSITE = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const
/** What the areas leave for the layout between them, in px. */
const KEEP_FREE = 100
const MIN_SIZE = 80
const STEP = 10
/** How close to the rim a drop goes into the area, in px. Behind it lies the zone beside the
 * whole layout. */
const RIM = 10
const NEW_SIZE = 240

const isSide = (name: EdgeName): boolean => name === 'left' || name === 'right'

/** Only the tabs, and the line beside them. A CSS value, so nothing has to be measured. */
const strip = (name: EdgeName): string =>
  `calc(${isSide(name) ? 'var(--dk-side-header-width, var(--dk-header-height, 32px))' : 'var(--dk-header-height, 32px)'} + 1px)`

/**
 * Shows `state.edges`: areas at the rim that can be resized and folded down to their tabs. An
 * area with `autoHide` then shows a panel above the layout for as long as it is needed.
 */
export function edges(options: EdgesOptions = {}): RendererFeature {
  return (context) => createEdges(context, options)
}

function createEdges(context: FeatureContext, options: EdgesOptions): FeatureInstance {
  const { root, engine } = context
  const doc = root.ownerDocument
  const views = new Map<EdgeName, View>()
  /** The folded area that shows its panel at the moment. Not saved, and not a layout change. */
  let peeking: View | null = null
  let hoverTimer = 0
  let cancelDrag: (() => void) | null = null

  const isLocked = (): boolean => engine.getState().settings.locked

  function createView(name: EdgeName, area: EdgeArea): View {
    const el = doc.createElement('div')
    el.className = `dk-edge dk-edge--${name}`
    el.dataset.edge = name
    const body = doc.createElement('div')
    body.className = 'dk-edge__body'
    const sash = doc.createElement('div')
    sash.className = 'dk-edge__sash'
    sash.tabIndex = 0
    sash.setAttribute('role', 'separator')
    sash.setAttribute('aria-orientation', isSide(name) ? 'vertical' : 'horizontal')
    sash.setAttribute('aria-label', context.text('resizeArea', 'Resize area'))
    el.append(body, sash)

    const view: View = { name, area, el, body, sash, drag: null }
    // Captured, to see which tab was open before the renderer opens the clicked one.
    el.addEventListener('click', (e) => onTab(view, e), true)
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') onTab(view, e) }, true)
    if (options.hoverDelay !== undefined) {
      el.addEventListener('pointerover', (e) => onHover(view, e))
      el.addEventListener('pointerleave', () => onHover(view, null))
    }
    sash.addEventListener('pointerdown', (e) => startResize(view, e))
    sash.addEventListener('keydown', (e) => onSashKey(view, e))
    return view
  }

  const tabAt = (e: Event): HTMLElement | null => {
    const target = e.target as Element
    return target.closest('.dk-tab__close') ? null : target.closest<HTMLElement>('.dk-tab')
  }

  function onTab(view: View, e: Event): void {
    const tab = tabAt(e)
    if (!tab) return
    const { stack, collapsed, autoHide } = view.area
    const wasOpen = stack.children[stack.activeIndex]?.id === tab.dataset.tabPanel
    if (collapsed && autoHide) peek(wasOpen && peeking === view ? null : view)
    else if (collapsed) setCollapsed(view, false)
    else if (wasOpen && !autoHide) setCollapsed(view, true)
  }

  function onHover(view: View, e: PointerEvent | null): void {
    clearTimeout(hoverTimer)
    if (!view.area.collapsed || !view.area.autoHide || (e && e.pointerType !== 'mouse')) return
    const tab = e && tabAt(e)
    const { stack } = view.area
    if (e && !tab) return
    hoverTimer = window.setTimeout(() => {
      if (!tab) {
        // Someone who works in the panel with the keyboard does not hold the pointer over it.
        if (peeking === view && !view.el.contains(activeElement())) peek(null)
        return
      }
      engine.dispatch({ type: 'setActivePanel', stackId: stack.id, panelId: tab.dataset.tabPanel! })
      peek(view)
    }, options.hoverDelay)
  }

  function setCollapsed(view: View, collapsed: boolean): void {
    if (isLocked()) return
    if (peeking === view) peek(null)
    engine.dispatch({ type: 'setEdge', edge: view.name, area: { collapsed } })
  }

  // ---- showing a panel above the layout

  const activeElement = (): Element | null => (root.getRootNode() as Document | ShadowRoot).activeElement

  function peek(view: View | null): void {
    if (peeking === view) return
    const before = peeking
    peeking = view
    if (before) place(before)
    if (view) {
      place(view)
      context.reveal(view.area.stack.id)
    }
    const change = view ? 'addEventListener' : 'removeEventListener'
    doc[change]('pointerdown', onOutside, true)
    doc[change]('focusin', onOutside, true)
    doc[change]('keydown', onEscape as EventListener, true)
  }

  function onOutside(e: Event): void {
    // composedPath: inside a shadow root the target is only the host.
    if (peeking && !e.composedPath().includes(peeking.el)) peek(null)
  }

  function onEscape(e: KeyboardEvent): void {
    // A menu or dialog in the panel that uses Escape itself comes first.
    if (e.key !== 'Escape' || !peeking || e.defaultPrevented) return
    e.preventDefault()
    const { el } = peeking
    const hadFocus = el.contains(activeElement())
    peek(null)
    if (hadFocus) el.querySelector<HTMLElement>('.dk-tab[aria-selected="true"]')?.focus()
  }

  // ---- size

  function sizeOf({ name, area, drag }: View): number {
    const total = isSide(name) ? root.clientWidth : root.clientHeight
    const other = views.get(OPPOSITE[name])
    const taken = other && !other.area.collapsed ? (other.drag ?? other.area.size) : 0
    const min = area.minSize ?? MIN_SIZE
    // A hidden layout measures 0. Then the saved size is the best guess.
    const max = total > 0 ? Math.min(area.maxSize ?? Infinity, total - taken - KEEP_FREE) : Infinity
    return Math.round(Math.max(min, Math.min(drag ?? area.size, max)))
  }

  function place(view: View): void {
    const { name, area, el, sash } = view
    const isOpen = !area.collapsed || peeking === view
    const size = sizeOf(view)
    const extent = `${size}px`
    el.style[isSide(name) ? 'width' : 'height'] = isOpen ? extent : strip(name)
    el.classList.toggle('dk-edge--closed', !isOpen)
    el.classList.toggle('dk-edge--peek', peeking === view)
    const hidden = isHidden(area.stack)
    el.classList.toggle('dk-hidden', hidden)
    // The layout moves over for an open area, not for a panel that is only peeking.
    root.style[PADDING[name]] = hidden ? '' : area.collapsed ? strip(name) : extent
    sash.hidden = !isOpen
    sash.setAttribute('aria-valuenow', `${size}`)
    if (isSide(name)) return
    el.style.left = root.style.paddingLeft || '0px'
    el.style.right = root.style.paddingRight || '0px'
  }

  const placeAll = (): void => { for (const name of NAMES) if (views.has(name)) place(views.get(name)!) }

  /** Towards the middle of the layout is larger. */
  const growth = (name: EdgeName, dx: number, dy: number): number =>
    name === 'left' ? dx : name === 'right' ? -dx : name === 'top' ? dy : -dy

  function startResize(view: View, down: PointerEvent): void {
    if (down.button !== 0 || isLocked()) return
    const start = sizeOf(view)
    cancelDrag?.()
    cancelDrag = trackPointer(down, {
      move(dx, dy) {
        view.drag = start + growth(view.name, dx, dy)
        placeAll()
      },
      end() {
        const size = sizeOf(view)
        view.drag = null
        cancelDrag = null
        engine.dispatch({ type: 'setEdge', edge: view.name, area: { size } })
      },
      cancel() {
        view.drag = null
        cancelDrag = null
        placeAll()
      },
    })
  }

  function onSashKey(view: View, e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey || isLocked()) return
    const dx = e.key === 'ArrowRight' ? STEP : e.key === 'ArrowLeft' ? -STEP : 0
    const dy = e.key === 'ArrowDown' ? STEP : e.key === 'ArrowUp' ? -STEP : 0
    const by = growth(view.name, dx, dy) * (e.shiftKey ? 5 : 1)
    if (!by) return
    e.preventDefault()
    view.drag = sizeOf(view) + by
    const size = sizeOf(view)
    view.drag = null
    engine.dispatch({ type: 'setEdge', edge: view.name, area: { size } })
    // The next key press may come before the next frame.
    engine.flush()
  }

  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(placeAll) : null
  observer?.observe(root)

  function remove(view: View): void {
    if (view.drag !== null) cancelDrag?.()
    if (peeking === view) peek(null)
    context.removeLater(view.el)
    root.style[PADDING[view.name]] = ''
    views.delete(view.name)
  }

  return {
    update(state: LayoutState) {
      for (const name of NAMES) {
        const area = state.edges[name]
        let view = views.get(name)
        if (!area) {
          if (view) remove(view)
          continue
        }
        if (!view) {
          view = createView(name, area)
          views.set(name, view)
          root.append(view.el)
        }
        view.area = area
        if (peeking === view && !area.collapsed) peek(null)
        context.renderTree(view.body, area.stack, name)
      }
      placeAll()
    },
    controls(stack) {
      const view = [...views.values()].find((v) => v.area.stack.id === stack.id)
      if (!view) return []
      const { collapsed, autoHide } = view.area
      return [{
        name: 'edge',
        label: autoHide ? context.text('keepOpen', 'Keep open')
          : collapsed ? context.text('expand', 'Expand') : context.text('collapse', 'Collapse'),
        icon: collapsed ? ICONS.maximize : ICONS.restore,
        pressed: autoHide ? !collapsed : undefined,
        run: () => setCollapsed(view, !view.area.collapsed),
      }]
    },
    drop({ x, y }) {
      const { dock = true } = options
      const r = root.getBoundingClientRect()
      const [distance, name] = ([[x - r.left, 'left'], [r.right - x, 'right'], [y - r.top, 'top'], [r.bottom - y, 'bottom']] as const)
        .reduce((a, b) => (b[0] < a[0] ? b : a))
      if (distance > RIM || !(dock === true || (dock && dock.includes(name)))) return undefined
      const view = views.get(name)
      if (view?.area.stack.locked) return null
      const size = view ? sizeOf(view) : NEW_SIZE
      const width = isSide(name) ? size : r.width
      const height = isSide(name) ? r.height : size
      return {
        preview: { x: name === 'right' ? r.right - width : r.left, y: name === 'bottom' ? r.bottom - height : r.top, width, height },
        run: (nodeId) => engine.dispatch({ type: 'moveToEdge', nodeId, edge: name, size: NEW_SIZE }),
      }
    },
    destroy() {
      clearTimeout(hoverTimer)
      cancelDrag?.()
      for (const view of [...views.values()]) remove(view)
      observer?.disconnect()
    },
  }
}
