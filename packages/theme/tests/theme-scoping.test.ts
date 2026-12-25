import { describe, it, expect, afterEach } from 'vitest'
import darkCss from '../src/themes/dark.css?raw'
import lightCss from '../src/themes/light.css?raw'
import graphiteCss from '../src/themes/graphite.css?raw'
import contrastCss from '../src/themes/contrast.css?raw'
import contrastLightCss from '../src/themes/contrast-light.css?raw'

// all theme files used to write to the bare `.dk-root` selector at
// equal specificity — importing more than one (the natural way to build a
// switcher) meant whichever stylesheet loaded last won permanently, for every
// token, with no way to select a theme. Each theme must be scoped to its own
// `.dk-theme-*` class so they can coexist and a class on the root picks
// the active one.
describe('theme CSS scoping', () => {
  it('each theme file defines its own .dk-root.dk-theme-* selector', () => {
    expect(darkCss).toContain('.dk-root.dk-theme-dark')
    expect(lightCss).toContain('.dk-root.dk-theme-light')
    expect(graphiteCss).toContain('.dk-root.dk-theme-graphite')
    expect(contrastCss).toContain('.dk-root.dk-theme-contrast {')
    expect(contrastLightCss).toContain('.dk-root.dk-theme-contrast-light')
  })

  describe('coexistence when all are loaded (live cascade)', () => {
    let styles: HTMLStyleElement[]
    let root: HTMLElement

    afterEach(() => {
      styles?.forEach((s) => s.remove())
      root?.remove()
    })

    // Simulate "importing all theme files" — inject them as separate
    // <style> tags (same order tsup copies them to dist), then attach an
    // element with the given class combination to the live document.
    // happy-dom only resolves stylesheet custom properties for attached
    // elements — same technique as the computed-style-fallback tests.
    function bgFor(className: string): string {
      styles = [darkCss, lightCss, graphiteCss, contrastCss, contrastLightCss].map((css) => {
        const style = document.createElement('style')
        style.textContent = css
        document.head.appendChild(style)
        return style
      })
      root = document.createElement('div')
      root.className = className
      document.body.appendChild(root)
      return getComputedStyle(root).getPropertyValue('--dk-color-background').trim()
    }

    it('.dk-theme-dark selects dark theme values', () => {
      expect(bgFor('dk-root dk-theme-dark')).toBe('#1e1e1e')
    })

    it('.dk-theme-light selects light theme values, not whichever file was imported last', () => {
      expect(bgFor('dk-root dk-theme-light')).toBe('#f3f3f3')
    })

    it('.dk-theme-graphite selects graphite theme values', () => {
      expect(bgFor('dk-root dk-theme-graphite')).toBe('#1a1d21')
    })

    it('.dk-theme-contrast and .dk-theme-contrast-light select their own values', () => {
      expect(bgFor('dk-root dk-theme-contrast')).toBe('#000000')
      styles.forEach((s) => s.remove())
      expect(bgFor('dk-root dk-theme-contrast-light')).toBe('#ffffff')
    })

    it('bare .dk-root (no theme class) falls back to the dark default', () => {
      expect(bgFor('dk-root')).toBe('#1e1e1e')
    })
  })
})
