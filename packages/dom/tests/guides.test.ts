import { describe, it, expect } from 'vitest'
import { createSnapper, keepInside, resizeRect } from '../src/guides'
import type { Rect, ResizeEdge } from '../src/guides'

const area = { width: 1000, height: 600 }
const box = (x: number, y: number, width = 200, height = 100): Rect => ({ x, y, width, height })

describe('keepInside', () => {
  it('leaves a window alone that is inside or sticks out only a little', () => {
    expect(keepInside(box(10, 20), area)).toEqual(box(10, 20))
    expect(keepInside(box(-60, 20), area)).toEqual(box(-60, 20))
  })

  it('keeps 100 px reachable at the sides and at the bottom, and the top edge inside', () => {
    expect(keepInside(box(-900, -50), area)).toEqual(box(-100, 0))
    expect(keepInside(box(5000, 5000, 200, 300), area)).toEqual(box(900, 500, 200, 300))
  })

  it('keeps a window smaller than the visible part completely inside', () => {
    expect(keepInside(box(-30, 590, 60, 40), area)).toEqual(box(0, 560, 60, 40))
    expect(keepInside(box(990, 0, 60, 40), area)).toEqual(box(940, 0, 60, 40))
  })

  it('keeps the whole window inside with Infinity, or its top left if it is too large', () => {
    expect(keepInside(box(-5, 580), area, Infinity)).toEqual(box(0, 500))
    expect(keepInside(box(950, -5), area, Infinity)).toEqual(box(800, 0))
    expect(keepInside(box(-300, 40, 1500, 900), area, Infinity)).toEqual(box(0, 0, 1500, 900))
  })

  it('leaves the top left reachable in an area smaller than the visible part', () => {
    const tiny = { width: 50, height: 40 }
    expect(keepInside(box(0, 0), tiny)).toEqual(box(0, 0))
    expect(keepInside(box(30, 30), tiny)).toEqual(box(0, 0))
  })

  it('does not lose the position while the container is hidden and has no size', () => {
    expect(keepInside(box(300, 200), { width: 0, height: 0 })).toEqual(box(300, 200))
  })

  it('survives a broken position', () => {
    expect(keepInside(box(NaN, Infinity), area)).toEqual(box(0, 500))
  })
})

describe('resizeRect', () => {
  const min = { width: 120, height: 80 }
  const start = box(300, 200, 300, 200)
  const edges: ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

  it('moves only the dragged edges', () => {
    expect(resizeRect(start, 'e', 10, 99, min, area)).toEqual(box(300, 200, 310, 200))
    expect(resizeRect(start, 's', 99, 10, min, area)).toEqual(box(300, 200, 300, 210))
    expect(resizeRect(start, 'nw', -10, 20, min, area)).toEqual(box(290, 220, 310, 180))
    expect(resizeRect(start, 'sw', 10, 20, min, area)).toEqual(box(310, 200, 290, 220))
  })

  it.each(edges)('%s: keeps the opposite edge, the minimum and the area', (edge) => {
    for (const dx of [-5000, -301, -7, 0, 181, 5000]) {
      for (const dy of [-5000, -201, -7, 0, 121, 5000]) {
        const r = resizeRect(start, edge, dx, dy, min, area)
        if (!edge.includes('w')) expect(r.x).toBe(start.x)
        if (!edge.includes('n')) expect(r.y).toBe(start.y)
        if (!edge.includes('e')) expect(r.x + r.width).toBe(600)
        if (!edge.includes('s')) expect(r.y + r.height).toBe(400)
        expect(r.width).toBeGreaterThanOrEqual(min.width)
        expect(r.height).toBeGreaterThanOrEqual(min.height)
        expect(r.x).toBeGreaterThanOrEqual(0)
        expect(r.y).toBeGreaterThanOrEqual(0)
        expect(r.x + r.width).toBeLessThanOrEqual(area.width)
        expect(r.y + r.height).toBeLessThanOrEqual(area.height)
      }
    }
  })

  it('stops a west or north edge at the minimum', () => {
    expect(resizeRect(start, 'nw', 5000, 5000, min, area)).toEqual(box(480, 320, 120, 80))
  })

  it('does not jump when the window already sticks out, but does not go further either', () => {
    const left = box(-50, 0, 300, 200)
    expect(resizeRect(left, 'w', 0, 0, min, area)).toEqual(left)
    expect(resizeRect(left, 'w', -20, 0, min, area)).toEqual(left)
    expect(resizeRect(left, 'w', 20, 0, min, area)).toEqual(box(-30, 0, 280, 200))
    const right = box(900, 0, 300, 200)
    expect(resizeRect(right, 'e', 20, 0, min, area)).toEqual(right)
    expect(resizeRect(right, 'e', -20, 0, min, area)).toEqual(box(900, 0, 280, 200))
  })

  it('does not push a window that sticks out completely out of the area', () => {
    const right = box(800, 100, 300, 200)
    expect(resizeRect(right, 'w', 5000, 0, min, area)).toEqual(box(880, 100, 220, 200))
    const bottom = box(0, 500, 200, 300) // the title bar would be out of reach
    expect(resizeRect(bottom, 'n', 0, 5000, min, area)).toEqual(box(0, 520, 200, 280))
    const left = box(-150, 0, 300, 200)
    expect(resizeRect(left, 'e', -5000, 0, min, area)).toEqual(box(-150, 0, 270, 200))
    // Less than the minimum is inside already: no jump, and it can still grow.
    const far = box(900, 0, 300, 200)
    expect(resizeRect(far, 'w', 0, 0, min, area)).toEqual(far)
    expect(resizeRect(far, 'w', 50, 0, min, area)).toEqual(far)
    expect(resizeRect(far, 'w', -50, 0, min, area)).toEqual(box(850, 0, 350, 200))
  })

  it('can shrink a window that is larger than the area', () => {
    const large = box(0, 0, 1500, 900)
    expect(resizeRect(large, 'se', -700, -500, min, area)).toEqual(box(0, 0, 800, 400))
    expect(resizeRect(large, 'se', 10, 10, min, area)).toEqual(large)
  })

  it('returns the given rect for broken distances', () => {
    expect(resizeRect(start, 'se', NaN, 5, min, area)).toEqual(start)
    expect(resizeRect(start, 'nw', 5, -Infinity, min, area)).toEqual(start)
    expect(resizeRect(start, 'se', 5, 5, min, { width: NaN, height: 600 })).toEqual(start)
  })
})

describe('createSnapper', () => {
  // No line of the area is near where these tests move, unless they want one.
  const huge = { width: 100000, height: 100000 }
  const target = box(1000, 1000, 400, 300)
  const x = (snapper: ReturnType<typeof createSnapper>, at: number) =>
    snapper.move(box(at, 5000)).rect.x

  it('returns the proposed rect and no guides when nothing is near', () => {
    expect(createSnapper([target], huge).move(box(3000, 5000))).toEqual({
      rect: box(3000, 5000),
      guides: [],
    })
  })

  it('aligns start, centre and end with edges and centres, touching edges included', () => {
    const snapped = (at: number) => x(createSnapper([target], huge), at)
    expect(snapped(1005)).toBe(1000) // left on left
    expect(snapped(1395)).toBe(1400) // left on right, touching
    expect(snapped(795)).toBe(800) // right on left, touching
    expect(snapped(1205)).toBe(1200) // left on centre
    expect(snapped(1104)).toBe(1100) // centre on centre
  })

  it('aligns with the edges and the centre of the area', () => {
    const snapped = (at: Rect) => createSnapper([], area).move(at).rect
    expect(snapped(box(6, 7))).toEqual(box(0, 0))
    expect(snapped(box(797, 503))).toEqual(box(800, 500))
    expect(snapped(box(404, 246))).toEqual(box(400, 250))
  })

  it('aligns with extra lines, the guide is as long as the window', () => {
    const snapper = createSnapper([], huge, { linesX: [700], linesY: [NaN, 900] })
    expect(snapper.move(box(705, 5000))).toEqual({
      rect: box(700, 5000),
      guides: [{ axis: 'x', at: 700, from: 5000, to: 5100 }],
    })
    expect(snapper.move(box(3000, 896)).rect).toEqual(box(3000, 900))
  })

  it('catches at the distance and lets go only beyond distance + release', () => {
    const snapper = createSnapper([target], huge)
    expect(x(snapper, 991)).toBe(991)
    expect(x(snapper, 992)).toBe(1000)
    expect(x(snapper, 991)).toBe(1000)
    expect(x(snapper, 988)).toBe(1000)
    expect(x(snapper, 987)).toBe(987)
    // free again, so the shorter distance counts
    expect(x(snapper, 990)).toBe(990)
  })

  it('takes distance and release from the options, distance 0 turns it off', () => {
    const wide = createSnapper([target], huge, { distance: 20, release: 0 })
    expect(x(wide, 980)).toBe(1000)
    expect(x(wide, 979)).toBe(979)
    const off = createSnapper([target], huge, { distance: 0 })
    expect(off.move(box(1000, 5000)).guides).toEqual([])
    expect(x(off, 1001)).toBe(1001)
  })

  it('handles the axes independently', () => {
    const snapper = createSnapper([target], huge)
    expect(snapper.move(box(1005, 1005)).rect).toEqual(box(1000, 1000))
    // y lets go, x stays
    expect(snapper.move(box(1010, 1040)).rect).toEqual(box(1000, 1040))
  })

  it('takes the nearest line, also while another one holds', () => {
    const snapper = createSnapper([], huge, { linesX: [700, 706, 709] })
    expect(x(snapper, 701)).toBe(700)
    expect(x(snapper, 706)).toBe(706)
    expect(x(snapper, 709)).toBe(709)
    expect(x(snapper, 700)).toBe(700)
  })

  it('does not flicker half way between two lines', () => {
    const snapper = createSnapper([], huge, { linesX: [700, 710] })
    expect(x(snapper, 704)).toBe(700)
    expect(x(snapper, 705.5)).toBe(700)
    expect(x(snapper, 708)).toBe(710)
    expect(x(snapper, 704.5)).toBe(710)
  })

  it('prefers the edge at the same distance', () => {
    // Same width: left, centre and right are all 5.1 away, also after rounding errors.
    const [guide] = createSnapper([box(1000.3, 1000)], huge).move(box(1005.4, 5000)).guides
    expect([1000.3, 1200.3]).toContain(guide.at)
    // The left edge has one line on either side, the centre one of them first in order.
    const centreLeft = createSnapper([box(600, 0, 200)], huge, { linesX: [710] })
    expect(x(centreLeft, 705)).toBe(710)
  })

  it('draws one guide per line, over all rects that share it', () => {
    const snapper = createSnapper(
      [box(1000, 1000), box(1000, 3000, 50, 50), box(500, 9000, 500), box(3000, 20000)],
      huge,
    )
    // The moving window is included at its snapped position, not at the proposed one.
    expect(snapper.move(box(1003, 9998, 333, 77))).toEqual({
      rect: box(1000, 9998, 333, 77),
      guides: [{ axis: 'x', at: 1000, from: 1000, to: 10075 }],
    })
    expect(createSnapper([target], huge).move(box(1396, 1296)).guides).toEqual([
      { axis: 'x', at: 1400, from: 1000, to: 1400 },
      { axis: 'y', at: 1300, from: 1000, to: 1600 },
    ])
  })

  it('answers broken input with the last good result and ignores broken targets', () => {
    const snapper = createSnapper([box(NaN, 0), box(0, 0, Infinity), target], huge)
    for (const value of Object.values(snapper.move(box(NaN, 0)).rect)) expect(value).toBe(0)
    const good = snapper.move(box(1005, 5000))
    expect(good.rect).toEqual(box(1000, 5000))
    expect(snapper.move(box(NaN, 5000))).toEqual(good)
    expect(snapper.move(box(1005, 5000, Infinity))).toEqual(good)
    expect(x(snapper, 1006)).toBe(1000)
  })

  it('works with a DOMRect, whose values are not own properties', () => {
    const targets = [new DOMRect(1000, 1000, 400, 300)]
    const snapper = createSnapper(targets, new DOMRect(0, 0, 9000, 9000))
    expect(snapper.move(new DOMRect(1005, 5000, 200, 100)).rect).toEqual(box(1000, 5000))
    expect(keepInside(new DOMRect(-900, 0, 200, 100), new DOMRect(0, 0, 1000, 600))).toEqual(
      box(-100, 0),
    )
  })
})
