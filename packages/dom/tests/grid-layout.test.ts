import { describe, it, expect } from 'vitest'
import { resizePanes, sizesToGridTemplate } from '../src/grid-layout'

describe('sizesToGridTemplate', () => {
  it('converts sizes to fr units with splitter tracks', () => {
    expect(sizesToGridTemplate([1, 2, 1])).toBe('1fr 4px 2fr 4px 1fr')
  })

  it('handles minSizes with minmax and splitter tracks', () => {
    expect(sizesToGridTemplate([1, 2], [200, 300])).toBe('minmax(200px, 1fr) 4px minmax(300px, 2fr)')
  })

  it('handles single item', () => {
    expect(sizesToGridTemplate([1])).toBe('1fr')
  })

  // units[i] picks sizes[i]'s track kind.
  it('emits fr/px/% tracks interleaved with splitter tracks per the units array', () => {
    expect(sizesToGridTemplate([1, 200, 30], undefined, 4, ['fr', 'px', '%']))
      .toBe('1fr 4px 200px 4px calc((100% - 8px) * 30 / 100)')
  })

  it('lets the last track fill the container when there is no fr track', () => {
    expect(sizesToGridTemplate([280], undefined, 4, ['px'])).toBe('minmax(0px, 1fr)')
    expect(sizesToGridTemplate([50, 50], undefined, 4, ['%', '%']))
      .toBe('calc((100% - 4px) * 50 / 100) 4px minmax(0px, 1fr)')
    expect(sizesToGridTemplate([280, 240], [0, 100], 4, ['px', 'px'])).toBe('280px 4px minmax(100px, 1fr)')
  })

  it('scales fr sizes up that add up to less than 1', () => {
    expect(sizesToGridTemplate([0.25, 0.25])).toBe('0.5fr 4px 0.5fr')
    expect(sizesToGridTemplate([0.5, 100], undefined, 4, ['fr', 'px'])).toBe('1fr 4px 100px')
  })

  it('treats an omitted units[i] entry as fr (units array shorter than sizes)', () => {
    expect(sizesToGridTemplate([1, 100], undefined, 4, ['fr']))
      .toBe('1fr 4px 100fr')
  })

  it('applies a minimum to every kind of track', () => {
    expect(sizesToGridTemplate([1, 200, 30], [50, 250, 80], 4, ['fr', 'px', '%']))
      .toBe('minmax(50px, 1fr) 4px 250px 4px max(80px, (100% - 8px) * 30 / 100)')
    expect(sizesToGridTemplate([1, 200, 30], [50, 0, 0], 4, ['fr', 'px', '%']))
      .toBe('minmax(50px, 1fr) 4px 200px 4px calc((100% - 8px) * 30 / 100)')
  })

  it('omitting units entirely keeps every track fr (backward compat)', () => {
    // Explicit-undefined units must yield the exact same all-fr template as the
    // no-units code path — assert the literal output, not the function vs itself.
    expect(sizesToGridTemplate([1, 2, 1], undefined, 4, undefined)).toBe('1fr 4px 2fr 4px 1fr')
  })
})

describe('resizePanes', () => {
  const row = (sizes: number[], extra = {}) => ({ id: 'r', type: 'row' as const, children: [], sizes, ...extra })
  /** What a browser draws for fr sizes without minimums. */
  const drawn = (sizes: number[], space: number) => {
    const total = sizes.reduce((a, b) => a + b, 0)
    return sizes.map((s) => (s / total) * space)
  }

  it('lets narrow panes shrink to 32px, and to a share where that does not fit', () => {
    const wide = [1, 0.5, 0.25, 0.0625, 0.0625]
    expect(drawn(resizePanes(row(wide), [600, 300, 150, 37, 37], 4, -15, 1124), 1124).slice(3).map(Math.round)).toEqual([32, 42])
    expect(drawn(resizePanes(row(wide), [600, 300, 150, 18, 18], 4, -15, 1086), 1086).slice(3).map(Math.round)).toEqual([3, 33])
  })

  it('does not jump when a pane is below its floor already', () => {
    expect(resizePanes(row([10, 590], { units: ['px', 'px'] }), [10, 590], 1, 5, 600)).toEqual([15, 585])
    expect(resizePanes(row([10, 590], { units: ['px', 'px'] }), [10, 590], 1, -5, 600)).toEqual([10, 590])
  })

  it('starts from the drawn sizes where a minimum makes them differ', () => {
    const node = row([1, 1, 1], { minSizes: [600, 50, 50] })
    expect(drawn(resizePanes(node, [600, 296, 296], 1, 100, 1192), 1192).map(Math.round)).toEqual([700, 196, 296])
    expect(drawn(resizePanes(node, [600, 296, 296], 2, 100, 1192), 1192).map(Math.round)).toEqual([600, 396, 196])
  })

  it('writes each size in its own unit', () => {
    expect(resizePanes(row([280, 1], { units: ['px', 'fr'] }), [280, 916], 1, 150, 1196)).toEqual([430, 1])
    expect(resizePanes(row([50, 50], { units: ['%', '%'] }), [600, 600], 1, 150, 1200)).toEqual([62.5, 37.5])
  })
})
