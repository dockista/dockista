import { describe, it, expect } from 'vitest'
import css from '../src/base.css?raw'

// `.dk-tab:hover` (specificity 0,2,0) beats `.dk-tab--active`
// (0,1,0), so hovering the ACTIVE tab flashed it to the inactive-hover
// background. Scoping the hover to :not(.dk-tab--active) keeps its
// specificity below --active's, so the active tab's own background wins.
describe('base.css active-tab hover specificity', () => {
  it('scopes the hover rule to inactive tabs only', () => {
    expect(css).toContain(':not(.dk-tab--active):hover')
  })
})

// the z-index stack (splitter/drag-proxy/drop-indicator/
// maximized) was hardcoded with no theme hook — embedded in a host app with
// its own stacking contexts, there was no way to re-layer it short of an
// !important override. Tokenize every z-index with a --dk-z-* fallback.
describe('base.css z-index tokens', () => {
  it('tokenizes every z-index declaration with a --dk-z- custom property + fallback', () => {
    const zIndexLines = css.split('\n').filter((line) => /z-index\s*:/.test(line))
    // Sanity: the file has the 4 z-index rules this fix targets (splitter, drag-proxy,
    // drop-indicator, maximized) —
    // guards against the assertion below passing vacuously if a rule were ever deleted
    // instead of tokenized.
    expect(zIndexLines.length).toBe(4)
    for (const line of zIndexLines) {
      expect(line).toMatch(/var\(--dk-z-[\w-]+,\s*\d+\)/)
    }
  })
})

// `transition: all 200ms ease` on the drop indicator ignored
// --dk-transition-speed entirely (a theme's 0ms still animated it) and
// animated every property, not just the top/left/width/height that actually
// move the overlay.
describe('base.css drop indicator transition', () => {
  it('does not use transition: all anywhere (the drop indicator no longer does)', () => {
    expect(css).not.toContain('transition: all')
  })

  it('drives the drop indicator transition off --dk-transition-speed', () => {
    const start = css.indexOf('.dk-drop-indicator {')
    const end = css.indexOf('.dk-drop-indicator--visible')
    expect(start).toBeGreaterThan(-1)
    const rule = css.slice(start, end)
    expect(rule).toContain('var(--dk-transition-speed')
  })

  it('zeroes the drop indicator transition under prefers-reduced-motion', () => {
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\.dk-drop-indicator\s*\{[^}]*transition:\s*none/,
    )
  })
})
