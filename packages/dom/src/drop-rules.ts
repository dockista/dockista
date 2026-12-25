import type { LayoutState } from '@dockista/core'
import { findIn, parentIn } from '@dockista/core/internal'
import { holdsOnly, panelsOf } from './drag-system'
import type { DragInfo, DropTarget, RendererFeature } from './feature'

export interface DropRules {
  /** Whether these panels may be dragged: one for a tab, several for a tab group or a whole
   * stack, none for something new from outside. Asked once, when the drag starts. */
  canDrag?(panelIds: readonly string[], event: PointerEvent): boolean
  /** Has the last word on a drop beside a group, among its tabs or on the compass. Windows and
   * areas at the rim are not asked, use `engine.intercept` for those. Return another target to change it, null to forbid
   * it, and nothing to keep it. Asked while dragging, too, so it has to be fast. */
  resolveDrop?(target: DropTarget, drag: DragInfo): DropTarget | null | void
  /** The size of a panel dropped beside another one: 'half' of it (default), or 'equal' for the
   * average of the row or column it joins. */
  sizing?: 'half' | 'equal'
}

/** Rules of the application for dragging with the pointer. For rules that commands and the
 * keyboard have to follow as well, use `engine.intercept`. */
export function dropRules({ canDrag, resolveDrop, sizing }: DropRules): RendererFeature {
  return ({ engine }) => ({
    update() {},
    canDrag({ nodeId, event }) {
      return canDrag?.(panelsOf(engine.getState(), nodeId).map((c) => c.id), event) ?? true
    },
    adjustDrop(target, drag) {
      const chosen = resolveDrop?.(target, drag)
      if (chosen === null) return null
      const next = chosen ?? target
      const size = sizing === 'equal' && next.size === undefined ? averageSize(engine.getState(), next, drag.nodeId) : undefined
      return size === undefined ? next : { ...next, size }
    },
    destroy() {},
  })
}

/** The fr size of an average pane in the row or column a drop joins. undefined if it joins none:
 * then half of the target is already the same size. */
function averageSize(state: LayoutState, { targetId, position }: DropTarget, nodeId: string | null): number | undefined {
  const node = findIn(state, targetId)
  const pane = node?.type === 'panel' ? parentIn(state, targetId) : node
  const joined = pane && parentIn(state, pane.id)
  const direction = position === 'left' || position === 'right' ? 'row' : 'column'
  if (position === 'tab' || joined?.type !== direction) return undefined
  const isFr = (i: number): boolean => (joined.units?.[i] ?? 'fr') === 'fr'
  const total = joined.sizes.reduce((sum, size, i) => (isFr(i) ? sum + size : sum), 0)
  // When the dragged pane leaves this very row, another one inherits its size.
  const count = joined.children.filter((c, i) =>
    isFr(i) && !(c.type === 'stack' && holdsOnly(c, nodeId) && !c.keepEmpty && !c.fill)).length
  return count > 0 ? total / count : undefined
}
