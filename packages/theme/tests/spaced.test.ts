import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import baseCss from '../../dom/src/base.css?raw'
import floatingCss from '../../dom/src/floating.css?raw'
import edgesCss from '../../dom/src/edges.css?raw'
import darkCss from '../src/themes/dark.css?raw'
import lightCss from '../src/themes/light.css?raw'
import spacedCss from '../src/themes/spaced.css?raw'
import { createThemeManager } from '../src/theme-manager'
import { graphiteTheme } from '../src/tokens'
import pkg from '../package.json'

// happy-dom does no layout, so this checks which declarations win against the renderer's own
// rules and against what the renderer and the theme manager write to `style`.
describe('spaced.css', () => {
  let styles: HTMLStyleElement[]
  let root: HTMLElement

  const add = (parent: HTMLElement, className: string): HTMLElement => {
    const el = document.createElement('div')
    el.className = className
    parent.append(el)
    return el
  }

  beforeEach(() => {
    // Before the others, because nobody promises an order of the imports.
    styles = [spacedCss, darkCss, lightCss, baseCss, floatingCss, edgesCss].map((css) => {
      const style = document.createElement('style')
      style.textContent = css
      document.head.append(style)
      return style
    })
    root = add(document.body, 'dk-root dk-spaced dk-theme-light')
    root.style.setProperty('--dk-splitter-size', '8px')
  })
  afterEach(() => {
    styles.forEach((s) => s.remove())
    root.remove()
  })

  it('makes cards of the stacks, also after the theme manager has set a theme', () => {
    const stack = add(add(root, 'dk-row'), 'dk-stack')
    createThemeManager(root).setTheme(graphiteTheme)
    expect(root.classList.contains('dk-spaced')).toBe(true)
    const { borderTopLeftRadius, borderTopWidth, boxSizing } = getComputedStyle(stack)
    expect([borderTopLeftRadius, borderTopWidth, boxSizing]).toEqual(['8px', '1px', 'border-box'])
  })

  it('leaves the gap around the layout with a margin, so the padding for the edge areas stays', () => {
    root.style.paddingLeft = '200px'
    const { marginLeft, width } = getComputedStyle(add(root, 'dk-row'))
    expect(marginLeft).toBe('8px')
    expect(width).not.toBe('100%')
    expect(getComputedStyle(root).paddingLeft).toBe('200px')
    root.style.paddingLeft = ''
    expect(parseFloat(getComputedStyle(root).paddingLeft) || 0).toBe(0)
  })

  it('has a flat stack in a window and in a folded area, which is only as wide as its tabs', () => {
    const area = add(root, 'dk-edge dk-edge--left dk-edge--closed')
    const inArea = add(add(area, 'dk-edge__body'), 'dk-stack')
    const inWindow = add(add(add(add(root, 'dk-floating-layer'), 'dk-float'), 'dk-float__body'), 'dk-stack')
    for (const stack of [inArea, inWindow]) {
      const { borderTopLeftRadius, borderTopWidth } = getComputedStyle(stack)
      expect([borderTopLeftRadius, borderTopWidth].map(parseFloat)).toEqual([0, 0])
    }
    expect(parseFloat(getComputedStyle(area).paddingLeft)).toBe(0)
    area.classList.remove('dk-edge--closed')
    expect(getComputedStyle(area).paddingLeft).toBe('8px')
    expect(parseFloat(getComputedStyle(area).paddingRight)).toBe(0)
  })
})

it('every stylesheet can be imported', () => {
  const files = ['dark', 'light', 'graphite', 'contrast', 'contrast-light', 'auto', 'spaced'].map((name) => `${name}.css`)
  expect(pkg.exports).toMatchObject(Object.fromEntries(files.map((file) => [`./${file}`, `./dist/${file}`])))
})
