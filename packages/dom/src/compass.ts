import { edgeOf, findIn } from '@dockista/core/internal'
import type { LayoutState } from '@dockista/core'
import { besideAll, cover, holdsOnly } from './drag-system'
import { calculateDropZones } from './drop-zones'
import type { Box, DropTarget, RendererFeature } from './feature'
import { isRtl } from './geometry'

export interface CompassOptions {
  /** With Shift held, a drop beside the fields is left to the other features, so that
   * `floating()` can open a window there. Default true. Without `floating()` set it to false,
   * or the panel goes to the nearest place as without the compass. */
  float?: boolean
}

// In the order of calculateDropZones.
const SIDES = ['left', 'right', 'top', 'bottom'] as const
/** The strip along the rim that belongs to edges(), in px. */
const RIM = 10

/** While something is dragged, a cross of fields shows where it can go in the stack under the
 * pointer, and four fields at the rim stand for a place beside the whole layout. Then a drop
 * only counts on a field or on the tabs. */
export function compass({ float = true }: CompassOptions = {}): RendererFeature {
  return ({ root, engine }) => {
    const doc = root.ownerDocument
    const create = (kind: string, names: readonly string[]): HTMLElement => {
      const el = doc.createElement('div')
      el.className = `dk-compass dk-compass--${kind}`
      // Only for the pointer. With the keyboard, keyboard() docks.
      el.setAttribute('aria-hidden', 'true')
      el.hidden = true
      el.append(...names.map((name) => {
        const field = doc.createElement('div')
        field.className = `dk-compass__field dk-compass__field--${name}`
        return field
      }))
      root.append(el)
      return el
    }
    const cross = create('cross', [...SIDES, 'middle'])
    const rim = create('rim', SIDES)
    const fields = [...cross.children, ...rim.children] as HTMLElement[]
    /** What the fields that can be used stand for. */
    const places = new Map<Element, { target: DropTarget; preview: Box }>()
    let stackEl: HTMLElement | null = null

    /** The stack of this layout around an element, which may be in a layout inside a panel. */
    function stackAround(el: Element | null | undefined): HTMLElement | null {
      const stack = el?.closest<HTMLElement>('.dk-stack')
      if (!stack) return null
      const owner = stack.closest('.dk-root')
      return owner === root ? stack : stackAround(owner?.parentElement)
    }

    function draw(state: LayoutState, nodeId: string | null): void {
      places.clear()
      const stack = stackEl && findIn(state, stackEl.dataset.nodeId!)
      if (stackEl && stack?.type === 'stack' && stack.locked !== 'no-drop' && !holdsOnly(stack, nodeId)) {
        const isArea = edgeOf(state, stack.id) !== undefined
        calculateDropZones(stack.id, stackEl.getBoundingClientRect(), isRtl(stackEl)).forEach((zone, i) => {
          // An area at the rim only takes tabs, a locked stack takes none.
          if (zone.position === 'tab' ? stack.locked : isArea) return
          places.set(cross.children[i], { target: { targetId: stack.id, position: zone.position }, preview: zone.preview! })
        })
      }
      cross.hidden = places.size === 0

      const tree = root.querySelector(':scope > .dk-row, :scope > .dk-column')
      // One stack alone has the same sides as the layout, and a maximized one covers it.
      rim.hidden = !tree || !state.root || state.maximizedNodeId !== null
      if (!rim.hidden) {
        const r = tree!.getBoundingClientRect()
        SIDES.forEach((side, i) => places.set(rim.children[i], besideAll(state.root!.id, r, side, isRtl(root))))
        cover(root, rim, r)
      }
      for (const field of fields) field.hidden = !places.has(field)
      if (cross.hidden) return
      const r = stackEl!.getBoundingClientRect()
      const area = root.getBoundingClientRect()
      const { width, height } = cross.getBoundingClientRect()
      // In a small stack at the rim the cross would reach out of the layout.
      const within = (at: number, size: number, from: number, to: number): number => Math.max(from, Math.min(at - size / 2, to - size))
      cover(root, cross, {
        x: within(r.x + r.width / 2, width, area.left, area.right),
        y: within(r.y + r.height / 2, height, area.top, area.bottom),
        width, height,
      })
    }

    /** How far a point is from the rim of the layout. Negative outside. */
    function depthOf(x: number, y: number): number {
      const r = root.getBoundingClientRect()
      return Math.min(x - r.left, r.right - x, y - r.top, r.bottom - y)
    }

    // Nobody asks for a drop outside the layout, so the fields would stay there.
    const onMove = (e: PointerEvent): void => { if (depthOf(e.clientX, e.clientY) < 0) hide() }

    function hide(): void {
      doc.removeEventListener('pointermove', onMove)
      cross.hidden = rim.hidden = true
      stackEl = null
    }

    return {
      update() {},
      drop({ nodeId, x, y, event }) {
        doc.addEventListener('pointermove', onMove)
        const scope = root.getRootNode() as Document | ShadowRoot
        const el = scope.elementFromPoint(x, y)
        // On a field the cross stays, also where it is larger than its stack.
        if (!fields.includes(el as HTMLElement)) stackEl = stackAround(el)
        const state = engine.getState()
        draw(state, nodeId)
        // Looked up again, because the cross may have come up right below the pointer.
        const hit = scope.elementFromPoint(x, y)
        const field = fields.find((f) => f === hit)
        for (const f of fields) f.classList.toggle('dk-compass__field--active', f === field)
        const place = field && places.get(field)
        if (place) return place
        // Nothing to show fields on, so the whole layout is the place.
        if (!stackEl && (!state.root || state.root.type === 'panel')) return undefined
        if (el?.closest('.dk-header')?.closest('.dk-root') === root) return undefined
        if (depthOf(x, y) <= RIM) return undefined
        return float && event.shiftKey ? undefined : null
      },
      dragEnd: hide,
      destroy() {
        hide()
        cross.remove()
        rim.remove()
      },
    }
  }
}
