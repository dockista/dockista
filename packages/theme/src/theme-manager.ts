import type { ThemeDefinition } from './tokens'
import { darkTheme, lightTheme, TOKEN_TO_CSS } from './tokens'

type Unsubscribe = () => void

// Pre-compute entries array once — avoids Object.entries() allocation on every setTheme call
const TOKEN_ENTRIES = Object.entries(TOKEN_TO_CSS) as [keyof ThemeDefinition, string][]

export interface ThemeManager {
  setTheme(theme: ThemeDefinition): void
  /** Uses `dark` or `light`, whichever the system is set to, and changes along with it until
   * `setTheme`, `clearTheme` or `destroy` is called. A change replaces single tokens set in the
   * meantime, so put your own values into the two themes. */
  followSystem(dark?: ThemeDefinition, light?: ThemeDefinition): void
  setToken(name: keyof ThemeDefinition, value: string): void
  setTokens(tokens: Partial<ThemeDefinition>): void
  getToken(name: keyof ThemeDefinition): string
  getTheme(): ThemeDefinition
  onThemeChange(callback: (theme: Partial<ThemeDefinition>) => void): Unsubscribe
  /** Removes all inline token overrides so any CSS-class-based theme shows through again. */
  clearTheme(): void
  /** Clears inline token overrides and all listeners. The manager is inert afterward. */
  destroy(): void
}

export function createThemeManager(rootElement: HTMLElement): ThemeManager {
  const listeners = new Set<(theme: Partial<ThemeDefinition>) => void>()
  /** Set while the theme follows the system. */
  let unfollow: Unsubscribe | undefined
  let destroyed = false

  function notifyListeners(changed: Partial<ThemeDefinition>): void {
    for (const listener of listeners) {
      // one throwing listener must not prevent the others from being notified.
      try {
        listener(changed)
      } catch (err) {
        console.error('[dockista] theme listener threw:', err)
      }
    }
  }

  // inline style wins (matches the cascade); fall back to computed style so
  // tokens set via a CSS class (not just inline) are still readable.
  function readToken(cssVar: string): string {
    const inline = rootElement.style.getPropertyValue(cssVar)
    return inline || getComputedStyle(rootElement).getPropertyValue(cssVar).trim()
  }

  function applyTheme(theme: ThemeDefinition): void {
    for (const [key, cssVar] of TOKEN_ENTRIES) {
      rootElement.style.setProperty(cssVar, theme[key])
    }
    notifyListeners(theme)
  }

  return {
    setTheme(theme: ThemeDefinition): void {
      if (destroyed) return
      unfollow?.()
      applyTheme(theme)
    },

    followSystem(dark = darkTheme, light = lightTheme): void {
      if (destroyed) return
      unfollow?.()
      const query = matchMedia('(prefers-color-scheme: dark)')
      const apply = (): void => applyTheme(query.matches ? dark : light)
      query.addEventListener('change', apply)
      unfollow = () => query.removeEventListener('change', apply)
      apply()
    },

    setToken(name: keyof ThemeDefinition, value: string): void {
      if (destroyed) return
      const cssVar = TOKEN_TO_CSS[name]
      if (cssVar) {
        rootElement.style.setProperty(cssVar, value)
        notifyListeners({ [name]: value } as Partial<ThemeDefinition>)
      }
    },

    setTokens(tokens: Partial<ThemeDefinition>): void {
      if (destroyed) return
      // notify with the FILTERED applied set, not the raw input — listeners
      // should see exactly what changed, not tokens that were skipped.
      const applied: Record<string, string> = {}
      for (const [key, value] of Object.entries(tokens)) {
        const cssVar = TOKEN_TO_CSS[key as keyof ThemeDefinition]
        if (cssVar && value !== undefined) {
          rootElement.style.setProperty(cssVar, value)
          applied[key] = value
        }
      }
      notifyListeners(applied as Partial<ThemeDefinition>)
    },

    getToken(name: keyof ThemeDefinition): string {
      const cssVar = TOKEN_TO_CSS[name]
      return cssVar ? readToken(cssVar) : ''
    },

    getTheme(): ThemeDefinition {
      const theme = {} as Record<string, string>
      for (const [key, cssVar] of TOKEN_ENTRIES) {
        theme[key] = readToken(cssVar)
      }
      return theme as unknown as ThemeDefinition
    },

    onThemeChange(callback: (theme: Partial<ThemeDefinition>) => void): Unsubscribe {
      listeners.add(callback)
      return () => { listeners.delete(callback) }
    },

    clearTheme(): void {
      if (destroyed) return
      unfollow?.()
      const cleared: Record<string, string> = {}
      for (const [key, cssVar] of TOKEN_ENTRIES) {
        rootElement.style.removeProperty(cssVar)
        cleared[key] = ''
      }
      notifyListeners(cleared as Partial<ThemeDefinition>)
    },

    destroy(): void {
      if (destroyed) return
      destroyed = true
      unfollow?.()
      for (const [, cssVar] of TOKEN_ENTRIES) {
        rootElement.style.removeProperty(cssVar)
      }
      listeners.clear()
    },
  }
}
