import { holdsOnly } from './drag-system'
import type { RendererFeature } from './feature'
import { isRtl } from './geometry'

/** How near the pointer has to be to the splitter, in px. */
const REACH = 6

/** Something dropped on a splitter goes between the two panes beside it, and both sides give it
 * space. */
export function splitterDrop(): RendererFeature {
  return ({ root, engine }) => ({
    update() {},
    drop({ nodeId, x, y }) {
      const state = engine.getState()
      const under = (root.getRootNode() as Document | ShadowRoot).elementFromPoint(x, y)
      if (!under || !root.contains(under) || state.settings.locked) return undefined
      // The tabs beside a splitter stay tabs.
      if (under.closest('.dk-header') && !under.closest('.dk-splitter')) return undefined
      const surface = (el: Element): Element | null => el.closest('.dk-float, .dk-edge, .dk-root')
      const splitter = [...root.querySelectorAll<HTMLElement>('.dk-splitter:not(.dk-covered)')].find((el) => {
        const r = el.getBoundingClientRect()
        const [byX, byY] = el.classList.contains('dk-splitter--horizontal') ? [REACH, 0] : [0, REACH]
        return surface(el) === surface(under) && r.width > 0 && r.height > 0 &&
          x >= r.left - byX && x <= r.right + byX && y >= r.top - byY && y <= r.bottom + byY
      })
      const track = splitter?.parentElement
      const node = track && engine.findNode(track.dataset.nodeId!)
      if (!track || (node?.type !== 'row' && node?.type !== 'column')) return undefined
      const i = [...track.querySelectorAll(':scope > .dk-splitter')].indexOf(splitter!) + 1
      const pair = [node.children[i - 1], node.children[i]]
      // Beside itself it would stay where it is. A hidden pane is pulled out here.
      if (pair.some((n) => n.type === 'stack' && (holdsOnly(n, nodeId) || n.hidden))) return undefined
      const isBarred = pair.map((n) => n.type === 'stack' && n.locked === 'no-drop')
      if (isBarred[0] && isBarred[1]) return null

      const isRow = node.type === 'row'
      const isFr = (k: number): boolean => (node.units?.[k] ?? 'fr') === 'fr'
      // As much as the two have on average. With a fixed size beside it, it shares with the other.
      const size = isFr(i - 1) && isFr(i) ? (node.sizes[i - 1] + node.sizes[i]) / 2 : undefined
      const after = size === undefined ? isFr(i - 1) : !isBarred[0]
      const target = {
        targetId: pair[after ? 0 : 1].id,
        position: isRow ? (after ? 'right' : 'left') : after ? 'bottom' : 'top',
        ...(size !== undefined ? { size } : {}),
      } as const

      const r = track.getBoundingClientRect()
      const s = splitter!.getBoundingClientRect()
      const side = isRow ? 'width' : 'height'
      const [before, behind] = [splitter!.previousElementSibling!, splitter!.nextElementSibling!].map((el) => el.getBoundingClientRect()[side])
      const total = node.sizes.reduce((sum, value, k) => (isFr(k) ? sum + value : sum), 0)
      const extent = size === undefined ? (after ? before : behind) / 2 : ((before + behind) / 2) * (total / (total + size))
      const middle = isRow ? s.left + s.width / 2 : s.top + s.height / 2
      // Without a size it takes half of one pane, otherwise it lies about in the middle.
      const mirrored = isRow && isRtl(track)
      const start = size !== undefined ? middle - extent / 2 : after !== mirrored ? middle - extent : middle
      const preview = isRow ? { x: start, y: r.y, width: extent, height: r.height } : { x: r.x, y: start, width: r.width, height: extent }
      return { target, preview }
    },
    destroy() {},
  })
}
