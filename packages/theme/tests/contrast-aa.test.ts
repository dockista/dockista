import { describe, it, expect } from 'vitest'
import { darkTheme, lightTheme, graphiteTheme, contrastTheme, contrastLightTheme, type ThemeDefinition } from '../src/tokens'

// colorTabFocusedText renders as `.dk-tab--focused`'s `color` (base.css)
// on top of whichever tab background is actually painted underneath it -- colorTabBg
// for a focused-but-inactive tab, colorTabBgActive for a focused tab that's also the
// active one (see base.css's `.dk-tab--active`/`.dk-tab--focused` rules). Both must
// clear WCAG AA for normal text (>= 4.5:1), computed here via the real relative-
// luminance formula (WCAG 2.x 1.4.3) rather than trusted from a code-comment claim.

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  return [r, g, b]
}

// WCAG relative luminance: linearize each sRGB channel, then weight-sum.
function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// WCAG contrast ratio: (L1 + 0.05) / (L2 + 0.05), lighter over darker.
function contrastRatio(hexA: string, hexB: string): number {
  const lA = relativeLuminance(hexA)
  const lB = relativeLuminance(hexB)
  const lighter = Math.max(lA, lB)
  const darker = Math.min(lA, lB)
  return (lighter + 0.05) / (darker + 0.05)
}

const AA_NORMAL_TEXT_MIN = 4.5

const themes: Array<{ name: string; theme: ThemeDefinition }> = [
  { name: 'dark', theme: darkTheme },
  { name: 'light', theme: lightTheme },
  { name: 'graphite', theme: graphiteTheme },
  { name: 'contrast', theme: contrastTheme },
  { name: 'contrastLight', theme: contrastLightTheme },
]

describe('text colors meet WCAG AA contrast (#7-AA-test)', () => {
  for (const { name, theme } of themes) {
    it(`${name}: colorTabFocusedText vs colorTabBg is >= ${AA_NORMAL_TEXT_MIN}:1`, () => {
      const ratio = contrastRatio(theme.colorTabFocusedText, theme.colorTabBg)
      expect(ratio).toBeGreaterThanOrEqual(AA_NORMAL_TEXT_MIN)
    })

    it(`${name}: colorText vs colorSurface is >= ${AA_NORMAL_TEXT_MIN}:1`, () => {
      expect(contrastRatio(theme.colorText, theme.colorSurface)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT_MIN)
    })

    it(`${name}: colorTabFocusedText vs colorTabBgActive is >= ${AA_NORMAL_TEXT_MIN}:1`, () => {
      const ratio = contrastRatio(theme.colorTabFocusedText, theme.colorTabBgActive)
      expect(ratio).toBeGreaterThanOrEqual(AA_NORMAL_TEXT_MIN)
    })

    it(`${name}: colorBadgeText vs the badge is >= ${AA_NORMAL_TEXT_MIN}:1`, () => {
      expect(contrastRatio(theme.colorBadgeText, theme.colorTabFocusedBg)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT_MIN)
    })
  }
})

// WCAG 1.4.11: icons and the outline around the focused element need 3:1.
describe('icons and the focus ring stand out from what they are drawn on', () => {
  for (const { name, theme } of themes) {
    for (const color of ['colorControl', 'colorFocusRing'] as const) {
      for (const background of ['colorHeaderBg', 'colorTabBg', 'colorTabBgActive', 'colorTabBgHover'] as const) {
        it(`${name}: ${color} on ${background}`, () => {
          expect(contrastRatio(theme[color], theme[background])).toBeGreaterThanOrEqual(3)
        })
      }
    }
  }
})

// The high contrast themes promise more: WCAG AAA for text, and the AA value for text also for
// everything that is only a line or an icon.
describe.each([['contrast', contrastTheme], ['contrastLight', contrastLightTheme]] as const)('%s', (_name, theme) => {
  const everywhere = ['colorBackground', 'colorSurface', 'colorHeaderBg', 'colorTabBg', 'colorTabBgActive', 'colorTabBgHover'] as const

  it.each([
    ['colorText', ['colorBackground', 'colorSurface']],
    ['colorTabText', ['colorHeaderBg', 'colorTabBg']],
    ['colorTabTextActive', ['colorHeaderBg', 'colorTabBgActive', 'colorTabBgHover']],
    ['colorTabFocusedText', ['colorTabBg', 'colorTabBgActive']],
    ['colorBadgeText', ['colorTabFocusedBg']],
  ] as const)('%s has at least 7:1', (text, backgrounds) => {
    for (const background of backgrounds) {
      expect(contrastRatio(theme[text], theme[background]), background).toBeGreaterThanOrEqual(7)
    }
  })

  it.each([
    'colorBorder', 'colorSplitter', 'colorSplitterHover', 'colorTabFocusedBg', 'colorDropIndicatorBorder',
    'colorControl', 'colorControlHover', 'colorFocusRing',
  ] as const)('%s has at least 4.5:1 on every background', (line) => {
    for (const background of everywhere) {
      expect(contrastRatio(theme[line], theme[background]), background).toBeGreaterThanOrEqual(4.5)
    }
  })

  // Shown above the panels only.
  it('colorGuide has at least 4.5:1', () => {
    expect(contrastRatio(theme.colorGuide, theme.colorSurface)).toBeGreaterThanOrEqual(4.5)
  })
})
