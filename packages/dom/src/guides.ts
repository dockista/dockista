// Geometry for moving and resizing floating windows. Nothing here touches the DOM. All
// values are px, relative to the top left of the area the windows live in.

export interface Rect { x: number; y: number; width: number; height: number }

export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

type Size = Pick<Rect, 'width' | 'height'>

// The sum is NaN or infinite as soon as one of the values is.
const finite = (r: Rect): boolean => Number.isFinite(r.x + r.y + r.width + r.height)

/** Keeps at least `visible` px of the window reachable inside the area and its top edge (the
 * title bar) inside, or the whole window with `Infinity`. If there is not enough room, the
 * top left stays reachable. */
export function keepInside(rect: Rect, area: Size, visible = 100): Rect {
  const { x, y, width, height } = rect
  // A hidden container measures 0. Moving the window into that would lose its position.
  if (!(area.width > 0 && area.height > 0)) return rect
  const partX = Math.min(visible, width)
  const partY = Math.min(visible, height)
  return {
    x: Math.max(partX - width, Math.min(x || 0, Math.max(0, area.width - partX))),
    y: Math.max(0, Math.min(y || 0, Math.max(0, area.height - partY))),
    width,
    height,
  }
}

/** `rect` is the window when the drag started and `dx`, `dy` the way since then. The edge
 * opposite to the dragged one never moves. */
export function resizeRect(
  rect: Rect, edge: ResizeEdge, dx: number, dy: number, min: Size, area: Size,
): Rect {
  const on = (side: string): boolean => edge.includes(side)
  const [x, width] = resizeAxis(rect.x, rect.width, dx, min.width, area.width, on('w'), on('e'))
  const [y, height] = resizeAxis(rect.y, rect.height, dy, min.height, area.height, on('n'), on('s'))
  const next = { x, y, width, height }
  return Number.isFinite(dx + dy) && finite(next) ? next : rect
}

// A window that already sticks out of the area may stay there, or it would jump on the
// first move. It only cannot go further. The part inside keeps the minimum too: dragging the
// inner edge outwards would otherwise push the whole window out of reach.
function resizeAxis(
  start: number, size: number, delta: number, min: number, area: number,
  atStart: boolean, atEnd: boolean,
): [start: number, size: number] {
  const end = start + size
  if (atStart) {
    const most = Math.min(end - min, Math.max(start, area - min))
    const next = Math.max(Math.min(0, start), Math.min(start + delta, most))
    return [next, end - next]
  }
  if (!atEnd) return [start, size]
  const least = Math.max(min, Math.min(end, min) - start)
  return [start, Math.max(least, Math.min(size + delta, Math.max(area, end) - start))]
}

/** A line to draw while something is aligned: for axis 'x' it is vertical, at x = `at`, from
 * y = `from` to y = `to`. For axis 'y' it is the other way round. */
export interface Guide { axis: 'x' | 'y'; at: number; from: number; to: number }

export interface SnapOptions {
  /** How near a line has to be to catch the window. In px, default 8. 0 turns it off. */
  distance?: number
  /** How much further the window has to go before it lets go again. In px, default 4. */
  release?: number
}

export interface Snapper {
  /** `guides` has at most one entry per axis. Input that is not finite gets the last good
   * result again. */
  move(proposed: Rect): { rect: Rect; guides: Guide[] }
}

/** Aligns a moving window with the edges and centres of `targets` and of the area. Create it
 * when a drag starts: it reads the targets once and remembers what holds the window. */
export function createSnapper(
  targets: readonly Rect[],
  area: Size,
  options: SnapOptions & { linesX?: readonly number[]; linesY?: readonly number[] } = {},
): Snapper {
  const rects = [{ x: 0, y: 0, width: area.width, height: area.height }, ...targets].filter(finite)
  const linesX = rects.flatMap((r) => linesOf(r.x, r.width, r.y, r.height))
  const linesY = rects.flatMap((r) => linesOf(r.y, r.height, r.x, r.width))
  const x = createAxis('x', linesX, options.linesX, options)
  const y = createAxis('y', linesY, options.linesY, options)
  let last = { rect: { x: 0, y: 0, width: 0, height: 0 }, guides: [] as Guide[] }

  return {
    move(proposed) {
      if (!finite(proposed)) return last
      const { width, height } = proposed
      const rect = { x: x.snap(proposed.x, width), y: y.snap(proposed.y, height), width, height }
      // Only now, because a guide reaches to where the other axis has put the window.
      last = { rect, guides: [...x.guides(rect.y, height), ...y.guides(rect.x, width)] }
      return last
    },
  }
}

/** `from` and `to` are the extent of the rect the line belongs to, `centre` is 1 or 0. */
interface Line { at: number; from: number; to: number; centre: number }

function linesOf(start: number, size: number, from: number, length: number): Line[] {
  return [0, 0.5, 1].map((part) => (
    { at: start + size * part, from, to: from + length, centre: part === 0.5 ? 1 : 0 }
  ))
}

function createAxis(
  axis: 'x' | 'y', lines: Line[], extra: readonly number[] = [],
  { distance = 8, release = 4 }: SnapOptions,
) {
  const far = distance + release
  for (const at of extra) {
    // Belongs to no rect, so it adds nothing to the length of a guide.
    if (Number.isFinite(at)) lines.push({ at, from: Infinity, to: -Infinity, centre: 0 })
  }
  lines.sort((a, b) => a.at - b.at)
  // The line that holds the window, and which part of the window: 0 start, 0.5 centre, 1 end.
  let held: Line | null = null
  let heldPart = 0

  /** Index of the first line at or after `at`. */
  function firstFrom(at: number): number {
    let low = 0
    let high = lines.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (lines[mid].at < at) low = mid + 1
      else high = mid
    }
    return low
  }

  return {
    snap(start: number, size: number): number {
      let best: Line | null = null
      let bestPart = 0
      let bestScore = Infinity
      for (let part = 0; part <= 1; part += 0.5) {
        const point = start + size * part
        for (let i = firstFrom(point - far); i < lines.length && lines[i].at <= point + far; i++) {
          const line = lines[i]
          const gap = Math.abs(line.at - point)
          const reach = line === held && part === heldPart ? far : distance
          // Measured against its longer reach, the line that holds also wins half way to the
          // next one, which would flicker otherwise. The tiny extra only decides between
          // equal distances, edge before centre, and is larger than rounding errors.
          const score = gap / reach + (line.centre + (part === 0.5 ? 1 : 0)) * 1e-6
          if (gap <= reach && score < bestScore) {
            best = line
            bestPart = part
            bestScore = score
          }
        }
      }
      held = best
      heldPart = bestPart
      return best ? best.at - size * bestPart : start
    },

    /** The line in use, over the window and all rects that share it. */
    guides(from: number, length: number): Guide[] {
      if (!held) return []
      const { at } = held
      let to = from + length
      // Half a pixel, because lines that look the same on screen are the same.
      for (let i = firstFrom(at - 0.5); i < lines.length && lines[i].at <= at + 0.5; i++) {
        from = Math.min(from, lines[i].from)
        to = Math.max(to, lines[i].to)
      }
      return [{ axis, at, from, to }]
    },
  }
}
