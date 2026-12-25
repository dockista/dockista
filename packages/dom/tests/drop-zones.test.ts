import { describe, it, expect } from 'vitest'
import { calculateDropZones } from '../src/drop-zones'

// A drop zone's HIT rect (x/y/width/height) is where the pointer must be; its PREVIEW
// rect is where the dropped panel actually lands, which is what the drop indicator
// draws. The bug this guards: the indicator used to draw the narrow hit strip (e.g. the
// top 25% band) instead of the resulting placement (the top HALF), so it never showed
// where the panel would land.
const rect = { x: 0, y: 0, width: 400, height: 200 } as DOMRect

describe('calculateDropZones — preview regions', () => {
  const zones = calculateDropZones('n1', rect)
  const byPos = (p: string) => zones.find((z) => z.position === p)!

  it('center (tab) previews the FULL panel', () => {
    expect(byPos('tab').preview).toEqual({ x: 0, y: 0, width: 400, height: 200 })
  })

  it('top previews the TOP half', () => {
    expect(byPos('top').preview).toEqual({ x: 0, y: 0, width: 400, height: 100 })
  })

  it('bottom previews the BOTTOM half', () => {
    expect(byPos('bottom').preview).toEqual({ x: 0, y: 100, width: 400, height: 100 })
  })

  it('left previews the LEFT half', () => {
    expect(byPos('left').preview).toEqual({ x: 0, y: 0, width: 200, height: 200 })
  })

  it('right previews the RIGHT half', () => {
    expect(byPos('right').preview).toEqual({ x: 200, y: 0, width: 200, height: 200 })
  })

  it('hit rects still tile the panel into edge strips + center (regression)', () => {
    // top strip is the top 25% band in the middle-x column — unchanged hit geometry.
    expect(byPos('top')).toMatchObject({ x: 100, y: 0, width: 200, height: 50 })
    expect(byPos('tab')).toMatchObject({ x: 100, y: 50, width: 200, height: 100 })
  })

  it('under RTL the visual-left zone still previews the visual LEFT half', () => {
    // RTL mirrors only the logical position (left↔right), never the visual preview side:
    // the zone sitting at the panel's left edge must still highlight the left half.
    const rtl = calculateDropZones('n1', rect, true)
    const visualLeft = rtl.find((z) => z.x === 0 && z.width === 400 * 0.25)!
    expect(visualLeft.position).toBe('right') // logical position is mirrored…
    expect(visualLeft.preview).toEqual({ x: 0, y: 0, width: 200, height: 200 }) // …preview is not
  })
})
