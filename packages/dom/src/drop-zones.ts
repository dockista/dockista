import type { DropPosition } from '@dockista/core'

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface DropZone {
  nodeId: string
  position: DropPosition
  // Hit-test rectangle: where the pointer must be for this zone to win. These tile the
  // target panel into edge strips + a center square (see calculateDropZones).
  x: number
  y: number
  width: number
  height: number
  // Preview rectangle: where the dropped panel will actually LAND, for the drop
  // indicator to draw. A hit on the thin top strip lands in the top HALF, center lands
  // over the FULL panel (added as a tab), etc. — so the indicator shows the result, not
  // the narrow hit strip. Always the visual region regardless of RTL. Optional so
  // per-tab reorder zones (built in drag-system.ts) can omit it and fall back to the hit
  // rect.
  preview?: Rect
  // set only on the header zones (one per tab plus one for the whole header, built in
  // drag-system.ts's collectZones -- this module stays pure geometry with no DOM access).
  // Absent on every zone calculateDropZones itself returns, which always means "append, no
  // index".
  index?: number
  // the zone belongs to a tab in a vertical strip, so above and below decide
  vertical?: boolean
  // the size of the new pane, if it is not half of the target
  size?: number
  // the dropped tab gets exactly `index`. Without it the pointer's side of the zone decides
  // between before and after the tab the zone belongs to.
  exact?: boolean
  // set alongside `index` on a per-tab zone -- the owning stack's RTL-ness
  // (same isRtl check as the coarse zones below), so drag-system.ts's resolveDropIndex
  // can mirror its before/after-midpoint split under RTL the same way calculateDropZones
  // mirrors left/right below. Absent on every non-tab zone, same shape as `index`.
  rtl?: boolean
}

// `isRtl` mirrors only which LOGICAL position (left/right = before/after in the
// row's DOM/child order, per core's commands.ts) the visual-left/visual-right zones
// resolve to -- the zone rects themselves (x/y/width/height) stay at their visual
// screen position either way, since the drop indicator must still highlight where the
// pointer actually is. Under RTL a row's DOM-before child renders on the visual right
// (grid items flow right-to-left), so the visual-left zone is logically "after" the
// target and the visual-right zone is logically "before" it -- the opposite of LTR.
//
// `area` is the space the dropped panel will share with the target. It is larger than the
// hit area when part of the target (its header) has zones of its own.
export function calculateDropZones(nodeId: string, rect: Rect, isRtl = false, area = rect): DropZone[] {
  const { x, y, width, height } = rect
  const { x: ax, y: ay, width: aw, height: ah } = area
  const edgeRatio = 0.25
  const visualLeftPosition = isRtl ? 'right' : 'left'
  const visualRightPosition = isRtl ? 'left' : 'right'

  const half = 0.5
  return [
    // visual-left edge → lands in the left HALF (its logical position is mirrored under
    // RTL, but the preview is always the visual side the pointer is on).
    { nodeId, position: visualLeftPosition, x, y, width: width * edgeRatio, height,
      preview: { x: ax, y: ay, width: aw * half, height: ah } },
    // visual-right edge → right HALF.
    { nodeId, position: visualRightPosition, x: x + width * (1 - edgeRatio), y, width: width * edgeRatio, height,
      preview: { x: ax + aw * half, y: ay, width: aw * half, height: ah } },
    // top strip → top HALF.
    { nodeId, position: 'top', x: x + width * edgeRatio, y, width: width * (1 - 2 * edgeRatio), height: height * edgeRatio,
      preview: { x: ax, y: ay, width: aw, height: ah * half } },
    // bottom strip → bottom HALF.
    { nodeId, position: 'bottom', x: x + width * edgeRatio, y: y + height * (1 - edgeRatio), width: width * (1 - 2 * edgeRatio), height: height * edgeRatio,
      preview: { x: ax, y: ay + ah * half, width: aw, height: ah * half } },
    // center → added as a tab, lands over the FULL panel.
    { nodeId, position: 'tab', x: x + width * edgeRatio, y: y + height * edgeRatio, width: width * (1 - 2 * edgeRatio), height: height * (1 - 2 * edgeRatio),
      preview: { x: ax, y: ay, width: aw, height: ah } },
  ]
}

// Squared distance from (px, py) to the nearest point on zone's rect -- 0 when the
// point is inside (or on the boundary of) the rect. Squared avoids a needless sqrt
// since callers only ever compare distances, never read the magnitude.
function squaredDistanceToZone(zone: DropZone, px: number, py: number): number {
  const clampedX = Math.max(zone.x, Math.min(px, zone.x + zone.width))
  const clampedY = Math.max(zone.y, Math.min(py, zone.y + zone.height))
  const dx = px - clampedX
  const dy = py - clampedY
  return dx * dx + dy * dy
}

// a point that isn't strictly inside any zone (e.g. over a splitter gap between
// stacks) used to return null -- a silent no-op drop. Now falls back to the nearest
// zone by clamped-rect distance, so the drop always resolves to *something* as long as
// at least one zone exists. Zones are checked in order and the first exact match
// (distance 0) wins immediately, preserving the original first-match-in-array
// semantics for points that land inside more than one zone's boundary.
export function findClosestZone(zones: DropZone[], px: number, py: number): DropZone | null {
  if (zones.length === 0) return null

  let closest = zones[0]
  let closestDist = squaredDistanceToZone(closest, px, py)

  for (let i = 1; i < zones.length && closestDist > 0; i++) {
    const zone = zones[i]
    const dist = squaredDistanceToZone(zone, px, py)
    if (dist < closestDist) {
      closest = zone
      closestDist = dist
    }
  }

  return closest
}
