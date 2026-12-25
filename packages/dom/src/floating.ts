import { isHidden } from '@dockista/core/internal'
import type { FloatingGroup, FloatingPlace, LayoutNode, LayoutState } from '@dockista/core'
import type { DropTarget, FeatureContext, FeatureInstance, RendererFeature } from './feature'
import { isRtl } from './geometry'
import { keepInside, resizeRect } from './guides'
import type { Rect, ResizeEdge } from './guides'
import { ICONS } from './icons'
import { trackPointer } from './pointer'

export interface FloatingOptions {
  /** How much of a window stays inside the layout, in px. `Infinity` keeps all of it inside.
   * Default 100. */
  visible?: number
  /** Smallest size of a window. Default 160 x 100. */
  minSize?: { width: number; height: number }
  /** Has the last word on where a window goes while it is moved, for example to snap it.
   * Called once when a drag starts. The function it returns gets every new position. */
  adjust?: (drag: FloatingDrag) => {
    move(rect: Rect, event: PointerEvent): Rect
    /** Asked on release. The window then goes into another one at this place. */
    drop?(): DropTarget | null
    end?(): void
  }
}

export interface FloatingDrag {
  group: FloatingGroup
  /** Where the other windows are. */
  others: readonly Rect[]
  /** The same windows, in the same order. */
  otherGroups: readonly FloatingGroup[]
  area: { width: number; height: number }
  layer: HTMLElement
}

interface Win {
  group: FloatingGroup
  el: HTMLElement
  title: HTMLElement
  body: HTMLElement
  maxBtn: HTMLElement
  /** Fills the layout. Only for now, it is not saved. */
  maximized: boolean
  /** While dragged, the window follows the pointer and ignores the state. */
  drag: Rect | null
}

const EDGES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
const STEP = 10
/** How far a pointer may slip in a click, in px. */
const CLICK = 3
const DROP_SIZE = { width: 360, height: 240 }

/** Shows `state.floating`: windows above the layout that can be moved, resized and docked. */
export function floating(options: FloatingOptions = {}): RendererFeature {
  return (context) => createFloating(context, options)
}

function createFloating(context: FeatureContext, options: FloatingOptions): FeatureInstance {
  const { root, engine } = context
  const minSize = options.minSize ?? { width: 160, height: 100 }
  const doc = root.ownerDocument
  const layer = doc.createElement('div')
  layer.className = 'dk-floating-layer'
  root.append(layer)
  const windows = new Map<string, Win>()
  let cancelDrag: (() => void) | null = null

  const area = () => ({ width: root.clientWidth, height: root.clientHeight })
  const inside = (rect: Rect): Rect => keepInside(rect, area(), options.visible)
  const rectOf = (group: FloatingGroup): Rect => {
    const { x, y, width, height, anchorX, anchorY } = group
    const size = area()
    return inside({
      x: anchorX ? size.width - x - width : x,
      y: anchorY ? size.height - y - height : y,
      width, height,
    })
  }

  function place({ el, group, drag, maximized }: Win): void {
    const { x, y, width, height } = maximized ? { x: 0, y: 0, ...area() } : drag ?? rectOf(group)
    el.style.left = `${x}px`
    el.style.top = `${y}px`
    el.style.width = `${width}px`
    el.style.height = `${height}px`
  }

  function createWindow(group: FloatingGroup): Win {
    const el = doc.createElement('div')
    el.className = 'dk-float'
    el.dataset.floatId = group.id
    // Not modal: the layout behind it stays usable.
    el.setAttribute('role', 'dialog')

    const bar = doc.createElement('div')
    bar.className = 'dk-float__bar'
    bar.tabIndex = 0
    bar.setAttribute('role', 'group')
    bar.setAttribute('aria-label', context.text('moveWindow', 'Move window: arrow keys. Resize: Ctrl and arrow keys.'))
    const title = doc.createElement('span')
    title.className = 'dk-float__title'
    const button = (name: string, label: string, icon: () => SVGElement, run: () => void): HTMLElement => {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `dk-float__${name}`
      btn.title = label
      btn.setAttribute('aria-label', label)
      btn.append(icon())
      btn.addEventListener('click', run)
      return btn
    }
    const maxBtn = button('maximize', '', ICONS.maximize, () => setMaximized(win, !win.maximized))
    bar.append(
      title,
      maxBtn,
      button('dock', context.text('dock', 'Dock'), ICONS.restore, () => dock(win)),
      button('close', context.text('close', 'Close'), ICONS.close, () => context.requestClose([win.group.id])),
    )

    const body = doc.createElement('div')
    body.className = 'dk-float__body'
    el.append(bar, body)
    for (const edge of EDGES) {
      const grip = doc.createElement('div')
      grip.className = `dk-float__grip dk-float__grip--${edge}`
      grip.addEventListener('pointerdown', (e) => startResize(win, edge, e))
      el.append(grip)
    }

    const win: Win = { group, el, title, body, maxBtn, maximized: false, drag: null }
    setMaximized(win, false)
    // Captured, so it also works if the panel stops the event.
    el.addEventListener('pointerdown', () => {
      engine.dispatch({ type: 'bringToFront', nodeId: win.group.id })
    }, true)
    bar.addEventListener('pointerdown', (e) => startMove(win, e))
    // Moving a window is no reason to leave the field in it that has the focus.
    bar.addEventListener('mousedown', (e) => {
      if (body.contains((root.getRootNode() as Document | ShadowRoot).activeElement)) e.preventDefault()
    })
    bar.addEventListener('dblclick', (e) => { if (!onButton(e)) dock(win) })
    bar.addEventListener('keydown', (e) => onKey(win, e))
    return win
  }

  function setMaximized(win: Win, maximized: boolean): void {
    win.maximized = maximized
    win.maxBtn.replaceChildren(maximized ? ICONS.restore() : ICONS.maximize())
    win.maxBtn.title = maximized ? context.text('restore', 'Restore') : context.text('maximize', 'Maximize')
    win.maxBtn.setAttribute('aria-label', win.maxBtn.title)
    win.el.classList.toggle('dk-float--maximized', maximized)
    place(win)
  }

  const onButton = (e: Event): boolean => (e.target as Element).closest('button') !== null

  function startMove(win: Win, down: PointerEvent): void {
    if (down.button !== 0 || onButton(down) || isLocked() || win.maximized) return
    const start = rectOf(win.group)
    // From back to front.
    const others = engine.getState().floating.flatMap((g) => windows.get(g.id) ?? []).filter((w) => w !== win && !isHidden(w.group.root))
    let moved = false
    const adjust = options.adjust?.({
      group: win.group, others: others.map((w) => rectOf(w.group)), otherGroups: others.map((w) => w.group), area: area(), layer,
    })
    follow(win, down, (dx, dy, event) => {
      // A click is not a move.
      moved ||= Math.max(Math.abs(dx), Math.abs(dy)) >= CLICK
      if (!moved) return start
      const next = { ...start, x: start.x + dx, y: start.y + dy }
      return inside(adjust ? adjust.move(next, event) : next)
    }, () => adjust?.end?.(), () => (moved ? adjust?.drop?.() : null))
  }

  /** Puts a window into another one. Beside it both keep their size, so the other one grows. */
  function join(win: Win, at: Rect, target: DropTarget): void {
    const other = [...windows.values()].find((w) => w !== win && (w.group.root.id === target.targetId || w.body.contains(stackEl(target.targetId))))
    if (!other) return commit(win, at)
    const place = rectOf(other.group)
    const side = target.position === 'left' || target.position === 'right' ? 'width' : target.position === 'tab' ? null : 'height'
    engine.transaction(() => {
      engine.dispatch({
        type: 'moveNode', sourceId: win.group.root.id, ...target,
        ...(side ? { size: at[side] / place[side] } : {}),
      })
      // A rule of the app may keep it out.
      if (engine.getState().floating.some((g) => g.id === win.group.id)) return commit(win, at)
      engine.dispatch({ type: 'bringToFront', nodeId: other.group.id })
      if (!side) return
      const isFirst = side === 'width' ? (target.position === 'left') !== isRtl(root) : target.position === 'top'
      const axis = side === 'width' ? 'x' : 'y'
      commit(other, { ...place, [side]: place[side] + at[side], [axis]: isFirst ? place[axis] - at[side] : place[axis] })
    })
  }

  const stackEl = (id: string): Element | null =>
    [...layer.querySelectorAll<HTMLElement>('.dk-stack')].find((el) => el.dataset.nodeId === id) ?? null

  function startResize(win: Win, edge: ResizeEdge, down: PointerEvent): void {
    if (down.button !== 0 || isLocked()) return
    const start = rectOf(win.group)
    follow(win, down, (dx, dy) => resizeRect(start, edge, dx, dy, minSize, area()))
  }

  // The window moves without the engine. One command at the end is one step for undo, and
  // nothing else has to be drawn on the way.
  function follow(
    win: Win, down: PointerEvent,
    rectAt: (dx: number, dy: number, event: PointerEvent) => Rect, onDone?: () => void,
    dropAt?: () => DropTarget | null | undefined,
  ): void {
    cancelDrag?.()
    const done = (): void => {
      cancelDrag = null
      win.el.classList.remove('dk-float--dragging')
      onDone?.()
    }
    win.el.classList.add('dk-float--dragging')
    cancelDrag = trackPointer(down, {
      move(dx, dy, event) {
        win.drag = rectAt(dx, dy, event)
        place(win)
      },
      end() {
        const { drag } = win
        const target = dropAt?.()
        win.drag = null
        done()
        if (drag && target) join(win, drag, target)
        else if (drag) commit(win, drag)
      },
      cancel() {
        win.drag = null
        done()
        place(win)
      },
    })
  }

  // Measured from the nearer sides, so the window stays in its corner when the layout grows.
  function commit(win: Win, { x, y, width, height }: Rect): void {
    const size = area()
    const right = size.width - x - width
    const bottom = size.height - y - height
    const bounds: FloatingPlace = {
      width, height,
      ...(right < x ? { x: right, anchorX: 'right' } : { x }),
      ...(bottom < y ? { y: bottom, anchorY: 'bottom' } : { y }),
    }
    engine.dispatch({ type: 'setFloatingBounds', groupId: win.group.id, bounds })
  }

  function onKey(win: Win, e: KeyboardEvent): void {
    if (e.target !== e.currentTarget || e.altKey || isLocked() || win.maximized) return
    const dx = e.key === 'ArrowRight' ? STEP : e.key === 'ArrowLeft' ? -STEP : 0
    const dy = e.key === 'ArrowDown' ? STEP : e.key === 'ArrowUp' ? -STEP : 0
    if (!dx && !dy) return
    e.preventDefault()
    const now = rectOf(win.group)
    const factor = e.shiftKey ? 0.1 : 1
    commit(win, e.ctrlKey || e.metaKey
      ? resizeRect(now, 'se', dx * factor, dy * factor, minSize, area())
      : inside({ ...now, x: now.x + dx * factor, y: now.y + dy * factor }))
    // The next key press may come before the next frame.
    engine.flush()
  }

  const isLocked = (): boolean => engine.getState().settings.locked

  function dock(win: Win): void {
    if (!isLocked()) engine.dispatch({ type: 'dockNode', nodeId: win.group.id })
  }

  // The layout may be smaller than when the windows were placed. Only the display follows, so
  // they are back where they were once there is room again.
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => windows.forEach(place)) : null
  observer?.observe(root)

  return {
    update(state: LayoutState) {
      state.floating.forEach((group, i) => {
        let win = windows.get(group.id)
        const changed = win?.group !== group
        if (!win) {
          win = createWindow(group)
          windows.set(group.id, win)
          layer.append(win.el)
        }
        win.group = group
        // By z-index: moving the element instead would reload iframes in it.
        win.el.style.zIndex = `${i + 1}`
        win.el.classList.toggle('dk-hidden', isHidden(group.root))
        if (changed) {
          place(win)
          const name = titleOf(group.root)
          win.title.textContent = name
          win.el.setAttribute('aria-label', name)
        }
        context.renderTree(win.body, group.root)
      })
      const alive = new Set(state.floating.map((g) => g.id))
      for (const [id, win] of windows) {
        if (alive.has(id)) continue
        if (win.drag) cancelDrag?.()
        context.removeLater(win.el)
        windows.delete(id)
      }
    },
    // Everywhere in the layout is a place to dock, so floating needs a key.
    drop({ nodeId, x, y, event }) {
      if (!event.shiftKey) return undefined
      const node = nodeId === null ? undefined : engine.findNode(nodeId)
      if (node?.type === 'panel' && node.floatable === false) return null
      const origin = root.getBoundingClientRect()
      const rect = inside({ x: x - origin.left - 40, y: y - origin.top - 13, ...DROP_SIZE })
      return {
        preview: { ...rect, x: rect.x + origin.left, y: rect.y + origin.top },
        run: (id) => engine.dispatch({ type: 'floatNode', nodeId: id, bounds: rect }),
      }
    },
    destroy() {
      cancelDrag?.()
      observer?.disconnect()
      layer.remove()
    },
  }
}

/** The title of the active panel, of the first stack if there are several. */
function titleOf(node: LayoutNode): string {
  if (node.type === 'panel') return node.title
  const child = node.children[node.type === 'stack' ? node.activeIndex : 0]
  return child ? titleOf(child) : ''
}
