import { panelsOf } from './drag-system'
import type { Box, RendererFeature } from './feature'
import { isRtl, scaleOf } from './geometry'

/** The room made for something that has no tab yet, in px. */
const NEW_TAB = 120

/** While a tab is dragged over a strip, the others move aside and show the gap it will take.
 * Without the movement if the system asks for less of it. */
export function smoothTabs(): RendererFeature {
  return ({ root, engine }) => {
    let strip: HTMLElement | null = null

    function reset(): void {
      for (const el of strip?.children ?? []) (el as HTMLElement).style.transform = ''
      strip = null
    }

    /** Moves the tabs of `el` and returns the gap, in viewport px. */
    function makeRoom(el: HTMLElement, index: number, nodeId: string | null): Box | undefined {
      const vertical = el.getAttribute('aria-orientation') === 'vertical'
      const [offset, length] = vertical ? (['offsetTop', 'offsetHeight'] as const) : (['offsetLeft', 'offsetWidth'] as const)
      const [across, thickness] = vertical ? (['offsetLeft', 'offsetWidth'] as const) : (['offsetTop', 'offsetHeight'] as const)
      const items = ([...el.children] as HTMLElement[]).filter((item) => item[length] > 0)
      // An accordion has no strip, and with several rows a tab may have to change its row.
      const [first] = items
      if (!el[length] || items.some((item) => item[across] >= first[across] + first[thickness] || first[across] >= item[across] + item[thickness])) return undefined

      const ids = new Set(panelsOf(engine.getState(), nodeId).map((c) => c.id))
      const isDragged = ({ dataset: { tabPanel, tabGroup } }: HTMLElement): boolean =>
        tabPanel !== undefined ? ids.has(tabPanel) : tabGroup !== undefined && tabGroup === nodeId
      const moving = items.filter(isDragged)
      const order = items.filter((item) => !isDragged(item))
      const shown = ([...el.children] as HTMLElement[]).filter((item) => item.dataset.tabPanel !== undefined && !isDragged(item))
      // The next one that can be seen: `index` also counts the tabs of a folded group.
      const next = shown.slice(index).find((item) => item[length] > 0)
      const last = order.map((item) => item.dataset.tabPanel !== undefined).lastIndexOf(true)
      let at = next ? order.indexOf(next) : last + 1
      // In front of the first tab of a group is in front of its name.
      if (next && order[at - 1]?.dataset.tabGroup !== undefined) at--

      const scale = scaleOf(el)
      // With its margins, which only the names of groups have.
      const lengthOf = (item: HTMLElement): number => {
        const { marginLeft, marginRight, marginTop, marginBottom } = getComputedStyle(item)
        const px = (value: string): number => parseFloat(value) || 0
        // Not the rounded offsetWidth: with many tabs that would add up to several px.
        const { width, height } = item.getBoundingClientRect()
        return (vertical ? height / scale.y : width / scale.x) + (vertical ? px(marginTop) + px(marginBottom) : px(marginLeft) + px(marginRight))
      }
      const sum = (list: readonly HTMLElement[]): number => list.reduce((total, item) => total + lengthOf(item), 0)
      const elsewhere = moving.length > 0 ? [] : [...root.querySelectorAll<HTMLElement>('.dk-tab')].filter(isDragged)
      const room = sum(moving) || (vertical ? 0 : sum(elsewhere)) || NEW_TAB
      const mirrored = !vertical && isRtl(el)
      // Counted in reading direction, so that it is the same from right to left.
      const begin = mirrored ? -el[offset] - el[length] : el[offset]
      // Added up and not read: a pinned tab says where it sticks.
      const rest = new Map<HTMLElement, number>()
      let position = begin
      for (const item of items) {
        rest.set(item, position)
        position += lengthOf(item)
      }
      position = begin
      const put = (list: readonly HTMLElement[]): void => {
        for (const item of list) {
          const by = Math.round(position - rest.get(item)!) * (mirrored ? -1 : 1)
          const transform = by === 0 ? '' : `translate${vertical ? 'Y' : 'X'}(${by}px)`
          if (item.style.transform !== transform) item.style.transform = transform
          position += lengthOf(item)
        }
      }
      put(order.slice(0, at))
      const gap = position
      put(moving)
      position = gap + room
      put(order.slice(at))

      const r = el.getBoundingClientRect()
      // The pinned ones do not scroll.
      const isStuck = next?.classList.contains('dk-tab--pinned')
      const from = (mirrored ? -gap - room : gap) - el[offset] - (isStuck ? 0 : vertical ? el.scrollTop : el.scrollLeft)
      const [low, high, factor] = vertical ? [r.top, r.bottom, scale.y] : [r.left, r.right, scale.x]
      const start = Math.max(low, low + from * factor)
      const size = Math.min(high, low + (from + room) * factor) - start
      if (size <= 0) return undefined
      return vertical ? { x: r.x, y: start, width: r.width, height: size } : { x: start, y: r.y, width: size, height: r.height }
    }

    return {
      update() {},
      // The drag system then looks at where the tabs rest and not at where they are shown, or
      // the gap would run away from the pointer.
      tabs: (_stack, el) => el.classList.add('dk-tabs--smooth'),
      dragOver(target, { nodeId }) {
        const el = target?.position !== 'tab' || target.index === undefined ? null
          : [...root.querySelectorAll<HTMLElement>('.dk-stack')]
              .find((stack) => stack.dataset.nodeId === target.targetId && stack.closest('.dk-root') === root)
              ?.querySelector<HTMLElement>(':scope > .dk-header > .dk-tabs') ?? null
        if (el !== strip) reset()
        strip = el
        return el ? makeRoom(el, target!.index!, nodeId) : undefined
      },
      dragEnd: reset,
      destroy: reset,
    }
  }
}
