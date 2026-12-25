/** Viewport px per layout px of `el`, for example 0.5 inside `transform: scale(0.5)`. Pointer
 * positions and getBoundingClientRect() are viewport px; offsetWidth, grid tracks and inline
 * styles are layout px. */
export function scaleOf(el: HTMLElement): { x: number; y: number } {
  const rect = el.getBoundingClientRect()
  return { x: ratio(rect.width, el.offsetWidth), y: ratio(rect.height, el.offsetHeight) }
}

// offsetWidth is rounded to whole px, so a difference below one is not a scale. An unmeasured
// element (0) has none either.
function ratio(viewportPx: number, layoutPx: number): number {
  if (viewportPx <= 0 || layoutPx <= 0 || Math.abs(viewportPx - layoutPx) < 1) return 1
  return viewportPx / layoutPx
}

// RTL support. getComputedStyle(...).direction covers the real-world case (a `dir`
// attribute or `direction` CSS gets resolved by the UA into computed style, inherited
// down from any ancestor) but happy-dom's getComputedStyle doesn't resolve inheritance
// for the `dir` HTML attribute (only for `direction` set via inline/author CSS) -- so
// the closest([dir]) walk is kept as a fallback for that gap, and is harmless/redundant
// in a real browser where the first check already caught it.
export function isRtl(el: Element): boolean {
  if (getComputedStyle(el).direction === 'rtl') return true
  return (el.closest('[dir]') as HTMLElement | null)?.dir === 'rtl'
}
