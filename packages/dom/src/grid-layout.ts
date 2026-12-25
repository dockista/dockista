import { splittersShown } from '@dockista/core/internal'
import type { ColumnNode, RowNode, SizeUnit } from '@dockista/core'

export const SPLITTER_SIZE = 4

// `units[i]` picks sizes[i]'s track kind -- 'fr' (default, backward compat),
// 'px', or '%'. A minimum of 0 is the same as none.
//
// The tracks always fill the container: percentages share what the splitters leave, the
// last track takes the rest when no fr track does, and fr sizes that add up to less than 1
// (which CSS grid would leave partly empty) are scaled up.
export function sizesToGridTemplate(
  sizes: readonly number[],
  minSizes?: readonly number[],
  splitterSize = SPLITTER_SIZE,
  units?: readonly SizeUnit[],
  hidden?: readonly boolean[],
  splitters = splittersShown(sizes.map((_, i) => hidden?.[i] ?? false)),
): string {
  const tracks: string[] = []
  const visible = sizes.map((_, i) => i).filter((i) => !hidden?.[i])
  const last = visible.at(-1)
  const splittersPx = splitters.filter(Boolean).length * splitterSize
  const totalFr = visible.reduce((sum, i) => (units?.[i] ?? 'fr') === 'fr' ? sum + sizes[i] : sum, 0)
  const frScale = totalFr > 0 && totalFr < 1 ? 1 / totalFr : 1
  for (let i = 0; i < sizes.length; i++) {
    // A hidden child keeps its two tracks, so that nothing else has to change its place.
    if (i > 0) tracks.push(splitters[i] ? `${splitterSize}px` : '0px')
    if (hidden?.[i]) {
      tracks.push('0px')
      continue
    }
    const unit = units?.[i] ?? 'fr'
    const min = minSizes?.[i] ?? 0
    if (totalFr <= 0 && i === last) {
      tracks.push(`minmax(${min}px, 1fr)`)
    } else if (unit === 'px') {
      tracks.push(`${Math.max(min, sizes[i])}px`)
    } else if (unit === '%') {
      const share = `(100% - ${splittersPx}px) * ${sizes[i]} / 100`
      tracks.push(min > 0 ? `max(${min}px, ${share})` : `calc(${share})`)
    } else {
      const track = `${sizes[i] * frScale}fr`
      tracks.push(minSizes?.[i] != null ? `minmax(${minSizes[i]}px, ${track})` : track)
    }
  }
  return tracks.join(' ')
}

// The smallest pane a splitter makes when the pane has no minimum of its own.
export const MIN_PANE_PX = 32

/**
 * The sizes of a row or column, each in its own unit, after the splitter in front of child `i`
 * has moved by `delta` px. `px` are the panes as drawn. They and not the stored sizes are what
 * the user sees: a minimum, or a px or % neighbour, makes the two differ. `space` is what
 * percentages refer to.
 */
export function resizePanes(
  { sizes, units, ...limits }: Panes,
  px: readonly number[],
  i: number,
  delta: number,
  space: number,
  before = i - 1,
): number[] {
  const moved = limitMove(limits, px, i, delta, before)
  const next = [...px]
  next[before] += moved
  next[i] -= moved

  // A pane without a size is hidden and has no part in this. Its number stays as it is.
  const isFr = (k: number): boolean => (units?.[k] ?? 'fr') === 'fr' && px[k] > 0
  const frSum = (values: readonly number[]): number =>
    values.reduce((sum, value, k) => (isFr(k) ? sum + value : sum), 0)
  const frTotal = frSum(sizes)
  const frPx = frSum(next)
  return sizes.map((size, k) => {
    // A size of 0 is not valid.
    if (isFr(k)) return frPx > 0 ? (Math.max(next[k], 0.01) / frPx) * frTotal : size
    if (k !== i && k !== before) return size
    return units?.[k] === '%' ? (next[k] / space) * 100 : next[k]
  })
}

export type Panes = Pick<RowNode | ColumnNode, 'sizes' | 'units' | 'minSizes' | 'maxSizes'>

/** How far the splitter between the panes `before` and `i` can follow `delta`. */
export function limitMove(
  { minSizes, maxSizes }: Pick<Panes, 'minSizes' | 'maxSizes'>, px: readonly number[], i: number, delta: number, before = i - 1,
): number {
  const pair = px[before] + px[i]
  const min = (k: number): number => minSizes?.[k] || MIN_PANE_PX
  // Two panes that are too narrow for that can still be shifted a little.
  const isTight = min(before) + min(i) > pair
  const floor = (k: number): number => (isTight ? minSizes?.[k] || pair * 0.05 : min(k))
  // A pane that is below its floor already stays as it is, instead of jumping there.
  const max = (k: number): number => maxSizes?.[k] || Infinity
  const lowest = Math.min(0, Math.max(floor(before) - px[before], px[i] - max(i)))
  const highest = Math.max(0, Math.min(px[i] - floor(i), max(before) - px[before]))
  return Math.max(lowest, Math.min(highest, delta))
}

/**
 * The same panes with every one that would be larger than its maximum at exactly that size.
 * CSS grid has no maximum for fr tracks, so this needs the measured `space`.
 */
export function capPanes({ sizes, units, minSizes, maxSizes }: Panes, space: number, hidden: readonly boolean[]): Panes {
  const nextSizes = [...sizes]
  const nextUnits = sizes.map((_, i) => units?.[i] ?? 'fr')
  // Each one that is capped leaves more for the others, which may then reach their maximum.
  for (;;) {
    let fr = 0
    let rest = space
    sizes.forEach((_, i) => {
      if (hidden[i]) return
      if (nextUnits[i] === 'fr') fr += nextSizes[i]
      else rest -= nextUnits[i] === 'px' ? nextSizes[i] : (space * nextSizes[i]) / 100
    })
    const px = (i: number): number =>
      nextUnits[i] === 'fr' ? (Math.max(0, rest) / fr) * nextSizes[i] : nextUnits[i] === 'px' ? nextSizes[i] : (space * nextSizes[i]) / 100
    const over = sizes.findIndex((_, i) => !hidden[i] && maxSizes?.[i] && px(i) > maxSizes[i] + 0.5)
    if (over < 0) return { sizes: nextSizes, units: nextUnits, minSizes, maxSizes }
    nextSizes[over] = maxSizes![over]
    nextUnits[over] = 'px'
  }
}
