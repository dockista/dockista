import { describe, it, expect } from 'vitest'
import css from '../src/base.css?raw'

// pure-CSS a11y fixes aren't behaviorally testable in
// happy-dom (:focus-visible and @media (forced-colors) don't drive real UA
// behavior there) — assert the source text carries the required
// selectors/tokens instead. `?raw` is Vite's built-in raw-import suffix
// (vitest runs on Vite already), so this needs no new dependency — see
// tests/raw-css.d.ts for the one-off ambient module typing it requires.
describe('base.css accessibility', () => {
  it('defines :focus-visible rules backed by a --dk-color-focus-ring token', () => {
    expect(css).toContain(':focus-visible')
    expect(css).toContain('--dk-color-focus-ring')
  })

  it('has a forced-colors (Windows High Contrast) media block', () => {
    expect(css).toContain('forced-colors: active')
  })
})

// --dk-color-border was defined by every theme but
// never referenced in base.css (dead token) and .dk-tab--focused was a dead
// rule (nothing ever adds that class — removed in 7.7).
describe('base.css theme cleanup', () => {
  it('wires the --dk-color-border token into a rule', () => {
    expect(css).toContain('var(--dk-color-border')
  })
})

// the renderer now applies .dk-tab--focused to the focused
// component's tab (see packages/dom/tests/focus.test.ts) — re-add the rule 7.7
// deleted, backed by an AA-compliant themeable token (not a hardcoded color).
describe('base.css focus rule', () => {
  it('defines a .dk-tab--focused rule backed by a --dk-color-tab-focused-text token', () => {
    expect(css).toContain('.dk-tab--focused')
    expect(css).toContain('--dk-color-tab-focused-text')
  })
})
