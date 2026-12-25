export interface ThemeDefinition {
  colorBackground: string
  colorSurface: string
  /** Text in the panels. */
  colorText: string
  /** CSS `color-scheme`, 'dark' or 'light': the look of native scrollbars and form controls. */
  colorScheme: string
  colorBorder: string
  colorHeaderBg: string
  colorTabBg: string
  colorTabBgActive: string
  colorTabBgHover: string
  colorTabText: string
  colorTabTextActive: string
  colorTabFocusedBg: string
  colorTabFocusedText: string
  colorSplitter: string
  colorSplitterHover: string
  colorDropIndicatorBg: string
  colorDropIndicatorBorder: string
  colorControl: string
  colorControlHover: string
  /** The outline of what has the keyboard focus. */
  colorFocusRing: string
  /** Text of a badge in a tab. The badge has the color `colorTabFocusedBg`. */
  colorBadgeText: string
  /** The lines that show what a floating window lines up with. */
  colorGuide: string
  headerHeight: string
  tabPadding: string
  borderRadius: string
  fontFamily: string
  fontSize: string
  shadowDrag: string
  transitionSpeed: string
}

export const TOKEN_TO_CSS: Record<keyof ThemeDefinition, string> = {
  colorBackground: '--dk-color-background',
  colorSurface: '--dk-color-surface',
  colorText: '--dk-color-text',
  colorScheme: '--dk-color-scheme',
  colorBorder: '--dk-color-border',
  colorHeaderBg: '--dk-color-header-bg',
  colorTabBg: '--dk-color-tab-bg',
  colorTabBgActive: '--dk-color-tab-bg-active',
  colorTabBgHover: '--dk-color-tab-bg-hover',
  colorTabText: '--dk-color-tab-text',
  colorTabTextActive: '--dk-color-tab-text-active',
  colorTabFocusedBg: '--dk-color-tab-focused-bg',
  colorTabFocusedText: '--dk-color-tab-focused-text',
  colorSplitter: '--dk-color-splitter',
  colorSplitterHover: '--dk-color-splitter-hover',
  colorDropIndicatorBg: '--dk-color-drop-indicator-bg',
  colorDropIndicatorBorder: '--dk-color-drop-indicator-border',
  colorControl: '--dk-color-control',
  colorControlHover: '--dk-color-control-hover',
  colorFocusRing: '--dk-color-focus-ring',
  colorBadgeText: '--dk-color-badge-text',
  colorGuide: '--dk-color-guide',
  headerHeight: '--dk-header-height',
  tabPadding: '--dk-tab-padding',
  borderRadius: '--dk-border-radius',
  fontFamily: '--dk-font-family',
  fontSize: '--dk-font-size',
  shadowDrag: '--dk-shadow-drag',
  transitionSpeed: '--dk-transition-speed',
}

export const CSS_TO_TOKEN: Record<string, keyof ThemeDefinition> = Object.fromEntries(
  Object.entries(TOKEN_TO_CSS).map(([k, v]) => [v, k as keyof ThemeDefinition]),
) as Record<string, keyof ThemeDefinition>

export const darkTheme: ThemeDefinition = {
  colorBackground: '#1e1e1e',
  colorSurface: '#252526',
  colorText: '#d4d4d4',
  colorScheme: 'dark',
  colorBorder: '#3c3c3c',
  colorHeaderBg: '#2d2d2d',
  colorTabBg: '#2d2d2d',
  colorTabBgActive: '#252526',
  colorTabBgHover: '#353535',
  colorTabText: '#969696',
  colorTabTextActive: '#ffffff',
  // Active-tab accent bar (base.css .dk-tab--active::before). Brightened from the old
  // indigo #354be3 (only 2.14:1 on the header — failed WCAG 1.4.11 non-text contrast and
  // was barely visible); #4d8bf0 is 4.11:1 on headerBg / 4.57:1 on the active tab and
  // matches the colorTabFocusedText blue family below.
  colorTabFocusedBg: '#4d8bf0',
  // AA-compliant against both colorTabBg (#2d2d2d, 6.59:1) and
  // colorTabBgActive (#1e1e1e, 7.98:1) — see .dk-tab--focused in base.css.
  colorTabFocusedText: '#8ab4ff',
  colorSplitter: 'transparent',
  colorSplitterHover: '#007acc',
  colorDropIndicatorBg: 'rgba(0, 122, 204, 0.2)',
  colorDropIndicatorBorder: '#007acc',
  colorControl: '#969696',
  colorControlHover: '#ffffff',
  colorFocusRing: '#4a9eff',
  colorBadgeText: '#000000',
  colorGuide: '#ff5c93',
  headerHeight: '32px',
  tabPadding: '0 12px',
  borderRadius: '0px',
  fontFamily: 'system-ui, -apple-system, sans-serif',
  fontSize: '13px',
  shadowDrag: '0 4px 12px rgba(0, 0, 0, 0.3)',
  transitionSpeed: '150ms',
}

export const lightTheme: ThemeDefinition = {
  ...darkTheme,
  colorBackground: '#f3f3f3',
  colorSurface: '#ffffff',
  colorText: '#1e1e1e',
  colorScheme: 'light',
  colorBorder: '#e0e0e0',
  colorHeaderBg: '#e8e8e8',
  colorTabBg: '#ececec',
  colorTabBgActive: '#ffffff',
  colorTabBgHover: '#d6d6d6',
  colorTabText: '#616161',
  colorTabTextActive: '#1e1e1e',
  colorTabFocusedBg: '#2979ff',
  // darkTheme's light-blue colorTabFocusedText fails against
  // light backgrounds — a darker blue instead, AA against colorTabBg (#ececec,
  // 7.56:1) and colorTabBgActive (#ffffff, 8.93:1).
  colorTabFocusedText: '#0b3fb0',
  colorSplitter: 'transparent',
  colorSplitterHover: '#2979ff',
  colorDropIndicatorBg: 'rgba(41, 121, 255, 0.15)',
  colorDropIndicatorBorder: '#2979ff',
  colorControl: '#616161',
  colorControlHover: '#1e1e1e',
  colorFocusRing: '#0b5fd0',
  colorGuide: '#d81b60',
  shadowDrag: '0 4px 12px rgba(0, 0, 0, 0.12)',
}

export const graphiteTheme: ThemeDefinition = {
  ...darkTheme,
  colorBackground: '#1a1d21',
  colorSurface: '#22262b',
  colorText: '#d4d8dc',
  colorBorder: '#2e3338',
  colorHeaderBg: '#1e2227',
  colorTabBg: '#1e2227',
  colorTabBgActive: '#22262b',
  colorTabBgHover: '#2a2f35',
  // #787f87 was 3.95:1 on the graphite tab bg — under the 4.5:1 AA floor for the tab
  // labels (13px normal text). #8b9299 is 5.08:1. colorControl shares this muted gray
  // by design (dark/light do too), so it moves with it.
  colorTabText: '#8b9299',
  colorTabTextActive: '#d4d8dc',
  colorTabFocusedBg: '#4a8fe7',
  colorSplitterHover: '#4a8fe7',
  colorDropIndicatorBg: 'rgba(74, 143, 231, 0.2)',
  colorDropIndicatorBorder: '#4a8fe7',
  colorControl: '#8b9299',
  colorControlHover: '#d4d8dc',
  shadowDrag: '0 4px 16px rgba(0, 0, 0, 0.4)',
}

/** High contrast on black. Text has at least 7:1, everything else that carries meaning 4.5:1. */
export const contrastTheme: ThemeDefinition = {
  ...darkTheme,
  colorBackground: '#000000',
  colorSurface: '#000000',
  colorText: '#ffffff',
  colorBorder: '#a6a6a6',
  colorHeaderBg: '#1f1f1f',
  colorTabBg: '#1f1f1f',
  colorTabBgActive: '#000000',
  colorTabBgHover: '#333333',
  colorTabText: '#d9d9d9',
  colorTabFocusedBg: '#ffd400',
  colorTabFocusedText: '#ffe45c',
  colorSplitter: '#a6a6a6',
  colorSplitterHover: '#ffd400',
  colorDropIndicatorBg: 'rgba(255, 212, 0, 0.25)',
  colorDropIndicatorBorder: '#ffd400',
  colorControl: '#ffffff',
  colorControlHover: '#ffd400',
  // Not the accent color: on the active tab the ring lies next to the accent bar.
  colorFocusRing: '#3ddcff',
  // A soft shadow cannot be seen on black, a line around menus and the drag label can.
  shadowDrag: '0 0 0 1px #a6a6a6',
}

/** High contrast on white, with the same limits as `contrastTheme`. */
export const contrastLightTheme: ThemeDefinition = {
  ...lightTheme,
  colorBackground: '#ffffff',
  colorText: '#000000',
  colorBorder: '#595959',
  colorHeaderBg: '#ebebeb',
  colorTabBg: '#ebebeb',
  colorTabText: '#2b2b2b',
  colorTabTextActive: '#000000',
  colorTabFocusedBg: '#0037b3',
  colorTabFocusedText: '#002e99',
  colorSplitter: '#595959',
  colorSplitterHover: '#0037b3',
  colorDropIndicatorBg: 'rgba(0, 55, 179, 0.2)',
  colorDropIndicatorBorder: '#0037b3',
  colorControl: '#2b2b2b',
  colorControlHover: '#0037b3',
  colorFocusRing: '#8f3e00',
  colorBadgeText: '#ffffff',
  colorGuide: '#b0124f',
  shadowDrag: '0 0 0 1px #595959',
}
