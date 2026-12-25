import { describe, it, expect } from 'vitest'
import darkCss from '../src/themes/dark.css?raw'
import lightCss from '../src/themes/light.css?raw'
import graphiteCss from '../src/themes/graphite.css?raw'
import contrastCss from '../src/themes/contrast.css?raw'
import contrastLightCss from '../src/themes/contrast-light.css?raw'
import { autoCss } from '../src/auto-css'
import { darkTheme, lightTheme, graphiteTheme, contrastTheme, contrastLightTheme, TOKEN_TO_CSS, type ThemeDefinition } from '../src/tokens'

// themes/*.css and the ThemeDefinition token objects in tokens.ts hold the
// same values in two places with no mechanism keeping them in sync — a CSS edit
// or a tokens.ts edit can drift from the other silently. This test parses the
// actual custom-property declarations out of each theme's CSS rule block and
// diffs them against the corresponding token object (mapped through
// TOKEN_TO_CSS), so any drift — a changed value, a missing property, an extra
// property — fails the suite instead of shipping unnoticed.

// Extracts the `{ ... }` block whose selector contains `.<className>` from a
// theme CSS file. All theme files currently define exactly one rule
// block each; matching on the class (rather than just taking the first block)
// keeps this correct if that ever changes.
function extractRuleBlock(css: string, className: string): string {
  const re = new RegExp(`[^{}]*\\.${className}[^{}]*\\{([^}]*)\\}`)
  const match = css.match(re)
  if (!match) {
    throw new Error(`no rule block found for .${className}`)
  }
  return match[1]
}

// Parses `--dk-...: value;` declarations out of a rule block into a plain map.
function parseCustomProperties(block: string): Record<string, string> {
  const props: Record<string, string> = {}
  const re = /(--dk-[a-z-]+)\s*:\s*([^;]+);/g
  let match: RegExpExecArray | null
  while ((match = re.exec(block))) {
    props[match[1]] = match[2].trim()
  }
  return props
}

// Maps a ThemeDefinition object through TOKEN_TO_CSS into the same shape as
// parseCustomProperties's output, so the two can be compared directly.
function tokensAsCssProps(theme: ThemeDefinition): Record<string, string> {
  return Object.fromEntries(
    Object.entries(theme).map(([key, value]) => [TOKEN_TO_CSS[key as keyof ThemeDefinition], value]),
  )
}

// The build makes auto.css out of these two. The dark half is what follows the media query.
const auto = autoCss(darkCss, lightCss).split('@media (prefers-color-scheme: dark)')

describe('theme CSS <-> tokens.ts sync', () => {
  const cases: Array<{ name: string; css: string; className: string; theme: ThemeDefinition }> = [
    { name: 'dark', css: darkCss, className: 'dk-theme-dark', theme: darkTheme },
    { name: 'light', css: lightCss, className: 'dk-theme-light', theme: lightTheme },
    { name: 'graphite', css: graphiteCss, className: 'dk-theme-graphite', theme: graphiteTheme },
    { name: 'contrast', css: contrastCss, className: 'dk-theme-contrast', theme: contrastTheme },
    { name: 'contrast-light', css: contrastLightCss, className: 'dk-theme-contrast-light', theme: contrastLightTheme },
    { name: 'light half of auto', css: auto[0], className: 'dk-theme-auto', theme: lightTheme },
    { name: 'dark half of auto', css: auto[1], className: 'dk-theme-auto', theme: darkTheme },
  ]

  for (const { name, css, className, theme } of cases) {
    it(`${name}: custom properties exactly match the token object via TOKEN_TO_CSS`, () => {
      const cssProps = parseCustomProperties(extractRuleBlock(css, className))
      const tokenProps = tokensAsCssProps(theme)
      expect(cssProps).toEqual(tokenProps)
    })
  }
})
