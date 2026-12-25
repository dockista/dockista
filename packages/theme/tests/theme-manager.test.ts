import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createThemeManager, type ThemeManager } from '../src/theme-manager'
import { darkTheme, lightTheme, graphiteTheme } from '../src/tokens'

describe('createThemeManager', () => {
  let root: HTMLElement

  beforeEach(() => {
    root = document.createElement('div')
  })

  it('setToken sets CSS custom property by token name', () => {
    const tm = createThemeManager(root)
    tm.setToken('colorBackground', '#ff0000')
    expect(root.style.getPropertyValue('--dk-color-background')).toBe('#ff0000')
  })

  it('getToken reads CSS custom property by token name', () => {
    const tm = createThemeManager(root)
    root.style.setProperty('--dk-color-background', '#123456')
    expect(tm.getToken('colorBackground')).toBe('#123456')
  })

  it('setTheme sets all tokens', () => {
    const tm = createThemeManager(root)
    tm.setTheme(darkTheme)
    expect(root.style.getPropertyValue('--dk-color-background')).toBe('#1e1e1e')
    expect(root.style.getPropertyValue('--dk-font-size')).toBe('13px')
  })

  it('setTokens sets partial tokens', () => {
    const tm = createThemeManager(root)
    tm.setTokens({ colorBackground: '#000', colorSurface: '#111' })
    expect(root.style.getPropertyValue('--dk-color-background')).toBe('#000')
    expect(root.style.getPropertyValue('--dk-color-surface')).toBe('#111')
  })

  it('onThemeChange fires on setTheme', () => {
    const tm = createThemeManager(root)
    const cb = vi.fn()
    tm.onThemeChange(cb)
    tm.setTheme(lightTheme)
    expect(cb).toHaveBeenCalledWith(lightTheme)
  })

  it('onThemeChange fires on setToken', () => {
    const tm = createThemeManager(root)
    const cb = vi.fn()
    tm.onThemeChange(cb)
    tm.setToken('colorBackground', '#abcdef')
    expect(cb).toHaveBeenCalledOnce()
    expect(cb.mock.calls[0][0]).toEqual({ colorBackground: '#abcdef' })
  })

  it('onThemeChange fires on setTokens', () => {
    const tm = createThemeManager(root)
    const cb = vi.fn()
    tm.onThemeChange(cb)
    const partial = { colorBackground: '#000', colorSurface: '#111' }
    tm.setTokens(partial)
    expect(cb).toHaveBeenCalledOnce()
    expect(cb.mock.calls[0][0]).toEqual(partial)
  })

  it('unsubscribe stops onThemeChange', () => {
    const tm = createThemeManager(root)
    const cb = vi.fn()
    const unsub = tm.onThemeChange(cb)
    unsub()
    tm.setTheme(lightTheme)
    expect(cb).not.toHaveBeenCalled()
  })

  it('getTheme returns full current theme state', () => {
    const tm = createThemeManager(root)
    tm.setTheme(graphiteTheme)
    const theme = tm.getTheme()
    expect(theme.colorBackground).toBe('#1a1d21')
    expect(theme.colorSurface).toBe('#22262b')
    expect(theme.fontSize).toBe('13px')
    expect(theme.colorTabFocusedBg).toBe('#4a8fe7')
  })

  describe('computed-style fallback', () => {
    // happy-dom only resolves stylesheet-class custom properties via getComputedStyle
    // for elements attached to the document, so these tests append `root` to <body>
    // and inject a <style> tag, cleaning both up afterward.
    let style: HTMLStyleElement

    afterEach(() => {
      root.remove()
      style?.remove()
    })

    it('getToken falls back to computed style when no inline value is set', () => {
      style = document.createElement('style')
      style.textContent = '.dk-root-token { --dk-color-background: red; }'
      document.head.appendChild(style)
      root.className = 'dk-root-token'
      document.body.appendChild(root)

      const tm = createThemeManager(root)
      expect(tm.getToken('colorBackground')).toBe('red')
    })

    it('getTheme falls back to computed style when no inline value is set', () => {
      style = document.createElement('style')
      style.textContent = '.dk-root-theme { --dk-color-surface: blue; }'
      document.head.appendChild(style)
      root.className = 'dk-root-theme'
      document.body.appendChild(root)

      const tm = createThemeManager(root)
      expect(tm.getTheme().colorSurface).toBe('blue')
    })

    it('inline value still wins over the stylesheet-class value', () => {
      style = document.createElement('style')
      style.textContent = '.dk-root-inline { --dk-color-background: red; }'
      document.head.appendChild(style)
      root.className = 'dk-root-inline'
      document.body.appendChild(root)

      const tm = createThemeManager(root)
      tm.setToken('colorBackground', '#00ff00')
      expect(tm.getToken('colorBackground')).toBe('#00ff00')
    })
  })

  describe('clearTheme / destroy', () => {
    let style: HTMLStyleElement

    afterEach(() => {
      root.remove()
      style?.remove()
    })

    it('clearTheme removes inline props so a CSS-class value shows through', () => {
      style = document.createElement('style')
      style.textContent = '.dk-root-clear { --dk-color-background: red; }'
      document.head.appendChild(style)
      root.className = 'dk-root-clear'
      document.body.appendChild(root)

      const tm = createThemeManager(root)
      tm.setToken('colorBackground', '#00ff00')
      expect(tm.getToken('colorBackground')).toBe('#00ff00')

      tm.clearTheme()
      expect(root.style.getPropertyValue('--dk-color-background')).toBe('')
      expect(tm.getToken('colorBackground')).toBe('red')
    })

    it('clearTheme notifies listeners', () => {
      const tm = createThemeManager(root)
      const cb = vi.fn()
      tm.onThemeChange(cb)
      tm.setTheme(darkTheme)
      tm.clearTheme()
      expect(cb).toHaveBeenCalledTimes(2)
    })

    it('destroy clears inline props and listeners; a post-destroy setToken does not notify', () => {
      const tm = createThemeManager(root)
      const cb = vi.fn()
      tm.onThemeChange(cb)
      tm.setTheme(darkTheme)
      expect(root.style.getPropertyValue('--dk-color-background')).toBe('#1e1e1e')

      tm.destroy()
      expect(root.style.getPropertyValue('--dk-color-background')).toBe('')

      cb.mockClear()
      tm.setToken('colorBackground', '#ffffff')
      expect(cb).not.toHaveBeenCalled()
    })
  })

  describe('followSystem', () => {
    // happy-dom has no way to change the setting of the system.
    const system = Object.assign(new EventTarget(), { matches: false })
    const background = () => root.style.getPropertyValue('--dk-color-background')
    function switchTo(dark: boolean): void {
      system.matches = dark
      system.dispatchEvent(new Event('change'))
    }

    beforeEach(() => {
      system.matches = false
      vi.stubGlobal('matchMedia', (query: string) => {
        expect(query).toBe('(prefers-color-scheme: dark)')
        return system
      })
    })
    afterEach(() => { vi.unstubAllGlobals() })

    it('uses the theme for the setting of the system, and changes with it', () => {
      const tm = createThemeManager(root)
      const cb = vi.fn()
      tm.onThemeChange(cb)
      tm.followSystem()
      expect(background()).toBe(lightTheme.colorBackground)
      switchTo(true)
      expect(background()).toBe(darkTheme.colorBackground)
      expect(cb.mock.calls).toEqual([[lightTheme], [darkTheme]])
    })

    it('takes other themes for dark and light, and the last call counts', () => {
      const tm = createThemeManager(root)
      tm.followSystem()
      tm.followSystem(graphiteTheme, { ...lightTheme, colorBackground: '#fafafa' })
      expect(background()).toBe('#fafafa')
      const cb = vi.fn()
      tm.onThemeChange(cb)
      switchTo(true)
      expect(cb.mock.calls).toEqual([[graphiteTheme]])
    })

    it.each([
      ['setTheme', (tm: ThemeManager) => tm.setTheme(graphiteTheme), graphiteTheme.colorBackground],
      ['clearTheme', (tm: ThemeManager) => tm.clearTheme(), ''],
      ['destroy', (tm: ThemeManager) => tm.destroy(), ''],
    ])('%s ends it', (_name, end, expected) => {
      const tm = createThemeManager(root)
      tm.followSystem()
      end(tm)
      switchTo(true)
      expect(background()).toBe(expected)
    })
  })

  describe('listener isolation and setTokens applied-set notification', () => {
    it('a throwing listener does not block a second listener', () => {
      const tm = createThemeManager(root)
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const throwing = vi.fn(() => {
        throw new Error('listener boom')
      })
      const ok = vi.fn()
      tm.onThemeChange(throwing)
      tm.onThemeChange(ok)

      tm.setToken('colorBackground', '#123123')

      expect(throwing).toHaveBeenCalledOnce()
      expect(ok).toHaveBeenCalledOnce()
      expect(consoleErrorSpy).toHaveBeenCalledOnce()
      consoleErrorSpy.mockRestore()
    })

    it('setTokens notifies only the filtered applied subset, not the raw input', () => {
      const tm = createThemeManager(root)
      const cb = vi.fn()
      tm.onThemeChange(cb)

      tm.setTokens({
        colorBackground: '#000',
        notARealToken: 'ignored',
        colorSurface: undefined,
      } as unknown as Partial<import('../src/tokens').ThemeDefinition>)

      expect(cb).toHaveBeenCalledOnce()
      expect(cb.mock.calls[0][0]).toEqual({ colorBackground: '#000' })
    })
  })
})

it('does nothing after destroy()', () => {
  const root = document.createElement('div')
  const old = createThemeManager(root)
  old.destroy()
  old.setTheme(darkTheme)
  old.setToken('colorBackground', '#111111')
  old.setTokens({ colorBackground: '#222222' })
  expect(root.style.length).toBe(0)

  // The element may have a new manager by now.
  createThemeManager(root).setToken('colorBackground', '#333333')
  old.clearTheme()
  old.destroy()
  expect(root.style.length).toBe(1)
})
