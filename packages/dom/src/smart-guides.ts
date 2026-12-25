import type { LayoutNode } from '@dockista/core'
import type { FloatingOptions } from './floating'
import type { DropTarget } from './feature'
import { isRtl } from './geometry'
import { createSnapper } from './guides'
import type { Rect, SnapOptions } from './guides'

export interface SmartGuidesOptions extends SnapOptions {
  /** Draws a line where the window is aligned. Default true. */
  lines?: boolean
  /** Also aligns with the splitters of the layout below. Default false. */
  splitters?: boolean
  /** Moves freely while this key is held. Default 'Alt', null for none. */
  suspendKey?: 'Alt' | 'Control' | 'Shift' | 'Meta' | null
  /** A window released flush beside another one joins it there, one released with the pointer on
   * the tabs of another one adds its own to them. Default false. */
  snapTogether?: boolean
}

/**
 * Aligns floating windows with each other and with the layout while they are moved:
 * `floating({ adjust: smartGuides() })`.
 */
export function smartGuides(options: SmartGuidesOptions = {}): NonNullable<FloatingOptions['adjust']> {
  const { lines = true, splitters = false, suspendKey = 'Alt', snapTogether = false } = options
  return ({ group, others, otherGroups, area, layer }) => {
    const origin = layer.getBoundingClientRect()
    const linesX: number[] = []
    const linesY: number[] = []
    if (splitters) {
      for (const el of layer.parentElement!.querySelectorAll('.dk-splitter')) {
        const { left, top, width, height } = el.getBoundingClientRect()
        if (height > width) linesX.push(left - origin.left, left + width - origin.left)
        else linesY.push(top - origin.top, top + height - origin.top)
      }
    }
    const snapper = createSnapper(others, area, { ...options, linesX, linesY })
    // Never more than one line per axis, so they are made once and only moved.
    const drawn = { x: createLine(layer, 'x'), y: createLine(layer, 'y') }
    const preview = layer.ownerDocument.createElement('div')
    preview.className = 'dk-drop-indicator'
    if (snapTogether) layer.append(preview)
    let target: DropTarget | null = null

    /** What the window would join at `rect`, and where. */
    function neighbourAt(rect: Rect, event: PointerEvent): { target: DropTarget; box: Rect } | null {
      const x = event.clientX - origin.left
      const y = event.clientY - origin.top
      // The one in front first.
      for (let i = others.length - 1; i >= 0; i--) {
        const o = others[i]
        if (x < o.x || x > o.x + o.width || y < o.y || y > o.y + o.height) continue
        const win = [...layer.querySelectorAll<HTMLElement>('.dk-float')].find((el) => el.dataset.floatId === otherGroups[i].id)
        const header = [...(win?.querySelectorAll('.dk-stack > .dk-header') ?? [])].find((el) => {
          const r = el.getBoundingClientRect()
          return event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom
        })
        const targetId = header?.closest<HTMLElement>('.dk-stack')?.dataset.nodeId
        // Rows and columns cannot become tabs.
        return targetId && group.root.type === 'stack' && !lockedIn(otherGroups[i].root, targetId) ? { target: { targetId, position: 'tab' }, box: o } : null
      }
      const flush = (a: number, b: number): boolean => Math.abs(a - b) < 1
      // Touching at a corner is not beside each other.
      const share = (a: number, aSize: number, b: number, bSize: number): boolean =>
        Math.min(a + aSize, b + bSize) - Math.max(a, b) >= Math.min(aSize, bSize) / 2
      const [before, after] = isRtl(layer) ? (['right', 'left'] as const) : (['left', 'right'] as const)
      for (let i = others.length - 1; i >= 0; i--) {
        const o = others[i]
        const { root } = otherGroups[i]
        if (root.type === 'stack' && root.locked === 'no-drop') continue
        const position =
          share(rect.y, rect.height, o.y, o.height) && flush(rect.x + rect.width, o.x) ? before
          : share(rect.y, rect.height, o.y, o.height) && flush(rect.x, o.x + o.width) ? after
          : share(rect.x, rect.width, o.x, o.width) && flush(rect.y + rect.height, o.y) ? 'top'
          : share(rect.x, rect.width, o.x, o.width) && flush(rect.y, o.y + o.height) ? 'bottom'
          : null
        if (!position) continue
        const isSide = position === before || position === after
        return {
          target: { targetId: root.id, position },
          // The other window sets the size across.
          box: isSide ? { ...rect, y: o.y, height: o.height } : { ...rect, x: o.x, width: o.width },
        }
      }
      return null
    }

    return {
      move(proposed, event) {
        const free = suspendKey !== null && event.getModifierState(suspendKey)
        const { rect, guides } = free ? { rect: proposed, guides: [] } : snapper.move(proposed)
        for (const axis of ['x', 'y'] as const) {
          const guide = guides.find((g) => g.axis === axis)
          const { style } = drawn[axis]
          drawn[axis].hidden = !guide || !lines
          if (!guide) continue
          style.left = `${axis === 'x' ? guide.at : guide.from}px`
          style.top = `${axis === 'x' ? guide.from : guide.at}px`
          style[axis === 'x' ? 'height' : 'width'] = `${guide.to - guide.from}px`
        }
        const joined = snapTogether && !free ? neighbourAt(rect, event) : null
        target = joined && joined.target
        preview.classList.toggle('dk-drop-indicator--visible', joined !== null)
        if (joined) {
          preview.style.left = `${joined.box.x}px`
          preview.style.top = `${joined.box.y}px`
          preview.style.width = `${joined.box.width}px`
          preview.style.height = `${joined.box.height}px`
        }
        return rect
      },
      drop: () => target,
      end() {
        preview.remove()
        drawn.x.remove()
        drawn.y.remove()
      },
    }
  }
}

/** Whether nothing may be added to the tabs of this stack. */
function lockedIn(node: LayoutNode, stackId: string): boolean {
  if (node.type === 'stack') return node.id === stackId && !!node.locked
  return node.type !== 'panel' && node.children.some((child) => lockedIn(child, stackId))
}

function createLine(layer: HTMLElement, axis: 'x' | 'y'): HTMLElement {
  const el = layer.ownerDocument.createElement('div')
  el.className = `dk-guide dk-guide--${axis}`
  el.hidden = true
  layer.append(el)
  return el
}
