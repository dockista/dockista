import type { Page } from '@playwright/test'
import { bounds, drag, expect, layout, node, tab, test } from './helpers'

declare const mount: any, row: any, stack: any, panel: any, core: any, dom: any, theme: any
declare const engine: any, renderer: any

test.beforeEach(({ page }) => page.goto('/dom'))

/** Mounts `count` tabs with long titles in s1 beside s2 with the tabs d and e. */
const mountOverflow = (page: Page, count: number, options = {}) =>
  page.evaluate(([n, opts]) => {
    const tabs = Array.from({ length: n }, (_, i) => panel(`t${i}`, { title: `A long title ${i}` }))
    mount(row(stack('s1', ...tabs), stack('s2', panel('d'), panel('e'))), opts)
  }, [count, options] as const)

const box = async (page: Page, selector: string) => (await bounds(page.locator(selector).first()))

/** Presses on a tab, moves by dx/dy and releases there. */
async function nudge(page: Page, id: string, dx: number, dy: number): Promise<void> {
  const from = (await bounds(tab(page, id)))
  const x = from.x + 10
  const y = from.y + from.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 3 })
  await page.mouse.up()
}

/** Two frames, so that the engine has notified and the browser has laid out. */
const settle = (page: Page) =>
  page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

test('a tab can be dragged into another stack and moved back with the keyboard', async ({ page }) => {
  await page.evaluate(() => mount(row(stack('s1', panel('a'), panel('b')), stack('s2', panel('c')))))
  await drag(page, tab(page, 'a'), node(page, 's2'))
  await expect.poll(() => layout(page)).toBe('row({b*},{c,a*})')
  await expect(page.getByText('Content of a')).toBeVisible()

  await tab(page, 'a').focus()
  await page.keyboard.press('Control+ArrowLeft')
  await expect.poll(() => layout(page)).toBe('row({b,a*},{c*})')
})

test.describe('dropping tabs', () => {
  for (const [id, dx, dy] of [['b', 7, 0], ['b', -7, 0], ['b', 0, 7], ['c', -8, 0], ['a', 7, 0]] as const) {
    test(`a click on tab ${id} that slips by ${dx}/${dy} px only activates it`, async ({ page }) => {
      await page.evaluate(() => mount(row(stack('s1', panel('a'), panel('b'), panel('c')), stack('s2', panel('d')))))
      await nudge(page, id, dx, dy)
      const tabs = ['a', 'b', 'c'].map((t) => (t === id ? `${t}*` : t)).join()
      await expect.poll(() => layout(page)).toBe(`row({${tabs}},{d*})`)
    })
  }

  for (const share of [0.3, 0.6, 0.97]) {
    test(`the free part of the header at ${share * 100} % appends the tab`, async ({ page }) => {
      await page.evaluate(() => mount(row(stack('s1', panel('a'), panel('b')), stack('s2', panel('c')))))
      await drag(page, tab(page, 'b'), page.locator('[data-node-id="s2"] .dk-header'), { x: share, y: 0.5 })
      await expect.poll(() => layout(page)).toBe('row({a*},{c,b*})')
    })
  }

  test('the space behind the last tab moves a tab to the end of its own stack', async ({ page }) => {
    await page.evaluate(() => mount(row(stack('s1', panel('a'), panel('b'), panel('c')), stack('s2', panel('d')))))
    await drag(page, tab(page, 'a'), page.locator('[data-node-id="s1"] .dk-header'), { x: 0.6, y: 0.5 })
    await expect.poll(() => layout(page)).toBe('row({b,c,a*},{d*})')
  })

  test('the panel below the header still splits, also with the header at the bottom', async ({ page }) => {
    for (const headerPosition of ['top', 'bottom']) {
      await page.evaluate((position) => {
        ;(window as any).renderer?.unmount()
        const engine = core.createLayoutEngine({
          root: row(stack('s1', panel('a'), panel('b')), stack('s2', panel('c'))),
          settings: { headerPosition: position },
        })
        const renderer = dom.createDomRenderer()
        renderer.mount(document.getElementById('app'), engine)
        Object.assign(window, { engine, renderer })
      }, headerPosition)
      const strip = page.locator('[data-node-id="s2"] .dk-header')
      // Just outside the header, on the side of the content.
      await drag(page, tab(page, 'b'), strip, { x: 0.5, y: headerPosition === 'top' ? 1.3 : -0.3 })
      await expect.poll(() => layout(page)).toBe(
        headerPosition === 'top' ? 'row({a*},column({b*},{c*}))' : 'row({a*},column({c*},{b*}))')
    }
  })

  test('setSettings locks and unlocks the tabs of an open layout', async ({ page }) => {
    await page.evaluate(() => {
      mount(row(stack('s1', panel('a'), panel('b')), stack('s2', panel('c'))))
      engine.dispatch({ type: 'setSettings', settings: { tabReorder: false } })
    })
    await settle(page)
    await drag(page, tab(page, 'a'), node(page, 's2'))
    await settle(page)
    expect(await layout(page)).toBe('row({a*,b},{c*})')

    await page.evaluate(() => engine.dispatch({ type: 'setSettings', settings: { tabReorder: true } }))
    await settle(page)
    await drag(page, tab(page, 'a'), node(page, 's2'))
    await expect.poll(() => layout(page)).toBe('row({b*},{c,a*})')
  })

  test('tabs scrolled out of a neighbouring strip do not catch the drop', async ({ page }) => {
    await mountOverflow(page, 16)
    await drag(page, tab(page, 'e'), tab(page, 'd'), { x: 0.2, y: 0.5 })
    await expect.poll(() => layout(page)).toContain('{e*,d}')

    await drag(page, tab(page, 't0'), tab(page, 'd'), { x: 0.8, y: 0.5 })
    await expect.poll(() => layout(page)).toContain('{e,d,t0*}')
  })

  test('releasing outside the layout cancels the drag', async ({ page }) => {
    for (const constrainDrag of [true, false]) {
      await page.evaluate((constrain) => {
        ;(window as any).renderer?.unmount()
        document.getElementById('app')!.style.cssText = 'height: 500px; width: 800px; margin-left: 200px'
        const engine = core.createLayoutEngine({
          root: row(stack('s1', panel('a'), panel('b')), stack('s2', panel('c'))),
          settings: { constrainDrag: constrain },
        })
        const renderer = dom.createDomRenderer()
        renderer.mount(document.getElementById('app'), engine)
        Object.assign(window, { engine, renderer })
      }, constrainDrag)
      await nudge(page, 'b', -230, 100)
      await settle(page)
      // The click that ends the gesture still activates the tab.
      expect(await layout(page)).toBe('row({a,b*},{c*})')
      await expect(page.locator('.dk-drag-proxy, .dk-drop-indicator')).toHaveCount(0)
    }
  })

  test('a drag source fills an empty layout, docks beside a single panel and ignores a slip on itself', async ({ page }) => {
    await page.evaluate(() => {
      document.getElementById('app')!.style.cssText = 'height: 500px'
      const source = document.createElement('div')
      source.id = 'source'
      source.textContent = 'New panel'
      document.body.append(source)
      mount(null)
      let n = 0
      renderer.createDragSource(source, () => ({ id: `n${++n}`, panelType: 'text' }))
    })
    const source = page.locator('#source')
    const root = page.locator('.dk-root')

    await drag(page, source, source, { x: 0.05, y: 0.5 })
    await settle(page)
    expect(await layout(page)).toBe('empty')

    await drag(page, source, root)
    await expect.poll(() => layout(page)).toBe('{n1*}')
    await expect(page.getByText('Content of n1')).toBeVisible()

    await page.evaluate(() => engine.dispatch({ type: 'loadLayout', config: { root: panel('p') } }))
    await expect(page.getByText('Content of p')).toBeVisible()
    await drag(page, source, root, { x: 0.9, y: 0.5 })
    await expect.poll(() => layout(page)).toBe('row({p*},{n2*})')
  })

  test('any character in the id of a maximized stack is fine', async ({ page }) => {
    await page.evaluate(() => {
      mount(row(stack('s"]1', panel('a'), panel('b')), stack('s2', panel('c'))))
      engine.dispatch({ type: 'maximize', nodeId: 's"]1' })
    })
    await expect(page.locator('.dk-maximized')).toBeVisible()
    await drag(page, tab(page, 'a'), page.locator('.dk-maximized .dk-header'), { x: 0.5, y: 0.5 })
    await expect.poll(() => layout(page)).toBe('row({b,a*},{c*})')
    await expect(page.locator('.dk-drag-proxy')).toHaveCount(0)
  })
})

test.describe('transformed ancestors and themes', () => {
  test('splitter and drop indicator follow the pointer in a scaled container', async ({ page }) => {
    await page.evaluate(() => {
      document.getElementById('app')!.style.cssText = 'height: 100%; transform: scale(0.5); transform-origin: 0 0'
      mount(row(stack('s1', panel('a'), panel('b')), stack('s2', panel('c'))))
    })
    const before = await box(page, '.dk-splitter')
    await drag(page, page.locator('.dk-splitter'), page.locator('.dk-splitter'), { x: 50.5, y: 0.5 })
    await expect.poll(async () => Math.round((await box(page, '.dk-splitter')).x - before.x)).toBe(100)

    const from = await box(page, '[data-tab-panel="b"]')
    const target = await box(page, '[data-node-id="s2"]')
    await page.mouse.move(from.x + 5, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 5 })
    const indicator = page.locator('.dk-drop-indicator')
    // It moves there with a transition.
    await expect.poll(async () => {
      const b = await indicator.boundingBox()
      return b && Math.abs(b.x - target.x) + Math.abs(b.y - target.y) + Math.abs(b.width - target.width) < 2
    }).toBe(true)
    // The label stays at the pointer.
    const label = await box(page, '.dk-drag-proxy')
    expect(label.x).toBeCloseTo(target.x + target.width / 2 + 10, 0)
    await page.mouse.up()
  })

  test('the drag label has the theme and font of the layout, and both survive a remount', async ({ page }) => {
    const styleOf = (selector: string) => page.locator(selector).first().evaluate((el) => {
      const { backgroundColor, fontFamily } = getComputedStyle(el)
      return { backgroundColor, fontFamily }
    })
    await page.evaluate(() => {
      mount(row(stack('s1', panel('a'), panel('b')), stack('s2', panel('c'))))
      const root = renderer.getRootElement()
      root.style.setProperty('--dk-color-header-bg', 'rgb(1, 2, 3)')
      root.style.setProperty('--dk-font-family', 'monospace')
    })
    const from = await box(page, '[data-tab-panel="a"]')
    await page.mouse.move(from.x + 10, from.y + 10)
    await page.mouse.down()
    await page.mouse.move(600, 400, { steps: 5 })
    expect(await styleOf('.dk-drag-proxy')).toEqual({ backgroundColor: 'rgb(1, 2, 3)', fontFamily: 'monospace' })
    await page.keyboard.press('Escape')
    await page.mouse.up()

    await page.evaluate(() => {
      renderer.unmount()
      renderer.mount(document.getElementById('app'), engine)
    })
    expect(await styleOf('.dk-header')).toEqual({ backgroundColor: 'rgb(1, 2, 3)', fontFamily: 'monospace' })
  })

  test('panels have readable text in every theme', async ({ page }) => {
    await page.evaluate(() => mount(stack('s1', panel('a'))))
    for (const [theme, scheme] of [['dark', 'dark'], ['light', 'light'], ['graphite', 'dark'], ['contrast', 'dark'], ['contrastLight', 'light']]) {
      const result = await page.evaluate((name) => {
        const { createThemeManager, ...themes } = theme
        createThemeManager(renderer.getRootElement()).setTheme(themes[`${name}Theme`])
        const style = getComputedStyle(document.querySelector('.dk-content')!)
        const luminance = (color: string) => {
          const [r, g, b] = color.match(/[\d.]+/g)!.map(Number).map((v) => {
            const s = v / 255
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
          })
          return 0.2126 * r + 0.7152 * g + 0.0722 * b
        }
        const [hi, lo] = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => b - a)
        return { contrast: (hi + 0.05) / (lo + 0.05), scheme: style.colorScheme }
      }, theme)
      expect(result.contrast).toBeGreaterThan(7)
      expect(result.scheme).toBe(scheme)
    }
  })
})

test.describe('tab overflow', () => {
  const strip = '[data-node-id="s1"] .dk-tabs'
  const scrollLeft = (page: Page) => page.locator(strip).evaluate((el) => el.scrollLeft)
  /** Whether the tab lies completely inside the strip. */
  const inView = (page: Page, id: string) => page.evaluate(([s, panelId]) => {
    const r = document.querySelector(s)!.getBoundingClientRect()
    const t = document.querySelector(`[data-tab-panel="${panelId}"]`)?.getBoundingClientRect()
    return t !== undefined && t.left >= r.left - 1 && t.right <= r.right + 1
  }, [strip, id] as const)

  test('the strip keeps its scroll position and shows a newly active tab', async ({ page }) => {
    await mountOverflow(page, 15)
    await page.locator(strip).evaluate((el) => { el.scrollLeft = 300 })
    await page.evaluate(() => engine.dispatch({ type: 'removeNode', nodeId: 't14' }))
    await expect(tab(page, 't14')).toHaveCount(0)
    expect(await scrollLeft(page)).toBe(300)

    await page.evaluate(() => engine.dispatch({ type: 'setActivePanel', stackId: 's1', panelId: 't13' }))
    await expect.poll(() => inView(page, 't13')).toBe(true)
    await page.evaluate(() => engine.dispatch({ type: 'setActivePanel', stackId: 's1', panelId: 't0' }))
    await expect.poll(() => inView(page, 't0')).toBe(true)
    await page.evaluate(() => engine.dispatch({
      type: 'addPanel', targetId: 's1', position: 'tab', panel: { id: 'new', panelType: 'text' },
    }))
    await expect.poll(() => inView(page, 'new')).toBe(true)
  })

  test('showing a tab does not scroll the page', async ({ page }) => {
    await page.evaluate(() => { document.body.style.paddingTop = '2000px' })
    await mountOverflow(page, 15)
    await page.evaluate(() => engine.dispatch({ type: 'setActivePanel', stackId: 's1', panelId: 't13' }))
    await expect.poll(() => inView(page, 't13')).toBe(true)
    expect(await page.evaluate(() => scrollY)).toBe(0)
  })

  test('the wheel scrolls the strip, and no scrollbar takes its height', async ({ page }) => {
    // What a page without styles of its own has on Windows.
    await mountOverflow(page, 15)
    expect(await page.locator(strip).evaluate((el) => (el as HTMLElement).offsetHeight - el.clientHeight)).toBe(0)
    await page.locator(strip).hover()
    await page.mouse.wheel(0, 200)
    await expect.poll(() => scrollLeft(page)).toBe(200)
    await page.mouse.wheel(0, -500)
    await expect.poll(() => scrollLeft(page)).toBe(0)
  })

  test('wheel and active tab work from right to left as well', async ({ page }) => {
    await page.evaluate(() => { document.documentElement.dir = 'rtl' })
    await mountOverflow(page, 15)
    await page.locator(strip).hover()
    await page.mouse.wheel(0, 200)
    await expect.poll(() => scrollLeft(page)).toBe(-200)
    for (const id of ['t14', 't0']) {
      await page.evaluate((panelId) => engine.dispatch({ type: 'setActivePanel', stackId: 's1', panelId }), id)
      await expect.poll(() => inView(page, id)).toBe(true)
    }
  })

  test('resting at the end of the strip during a drag scrolls it', async ({ page }) => {
    await mountOverflow(page, 15)
    const from = await box(page, '[data-tab-panel="d"]')
    const s = await box(page, strip)
    await page.mouse.move(from.x + 10, from.y + 10)
    await page.mouse.down()
    await page.mouse.move(s.x + s.width - 5, s.y + 10, { steps: 5 })
    const end = await page.locator(strip).evaluate((el) => el.scrollWidth - el.clientWidth)
    await expect.poll(() => scrollLeft(page), { timeout: 10_000 }).toBeGreaterThan(end - 2)
    await page.mouse.up()
    // At the right end the pointer is over the last tab.
    await expect.poll(() => layout(page)).toMatch(/t14,d\*\}|d\*,t14\}/)
  })

  test('the overflow menu is only there while it is needed', async ({ page }) => {
    await page.evaluate(() => {
      const windowErrors: string[] = []
      Object.assign(window, { windowErrors })
      addEventListener('error', (e) => windowErrors.push(e.message))
    })
    await mountOverflow(page, 2, { list: true })
    await expect(page.locator('.dk-control--tabs').first()).toBeHidden()
    await expect(page.locator('.dk-menu').first()).toBeHidden()

    await page.evaluate(() => renderer.unmount())
    await mountOverflow(page, 15, { list: true })
    const menu = page.locator('.dk-menu')
    const button = page.locator('[data-node-id="s1"] .dk-control--tabs')
    await expect(menu).toBeHidden()
    await button.click()
    await expect(menu).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()

    await button.click()
    await menu.getByText('A long title 12').click()
    await expect(menu).toBeHidden()
    await expect.poll(() => inView(page, 't12')).toBe(true)
    // Tabs hidden on the left are listed as well.
    await button.click()
    await expect(menu.getByText('A long title 0', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => (window as any).windowErrors)).toEqual([])
  })

  test('the overflow menu opens at its button and above the panels', async ({ page }) => {
    await page.evaluate(() => {
      document.getElementById('app')!.style.cssText = 'height: 600px; margin: 50px; will-change: transform'
    })
    await mountOverflow(page, 15, { list: true })
    await page.evaluate(() => {
      const bar = document.createElement('div')
      bar.style.cssText = 'position: absolute; inset: 0; z-index: 50'
      document.querySelector('[data-node-id="s1"] .dk-content:not([hidden])')!.append(bar)
    })
    await page.locator('[data-node-id="s1"] .dk-control--tabs').click()
    const button = await box(page, '[data-node-id="s1"] .dk-control--tabs')
    const menu = await box(page, '.dk-menu')
    expect(menu.y).toBeCloseTo(button.y + button.height, 0)
    expect(menu.x).toBeCloseTo(button.x, 0)
    // Playwright refuses to click what something else covers.
    await page.locator('.dk-menu [role="option"]').nth(2).click({ timeout: 5000 })
  })

  for (const [name, dir, width, headerPosition] of [
    ['with the header at the bottom', 'ltr', 600, 'bottom'],
    ['in a narrow stack at the left edge', 'ltr', 130, 'top'],
    ['from right to left', 'rtl', 600, 'top'],
  ] as const) {
    test(`the overflow menu stays in the window ${name}`, async ({ page }) => {
      await page.evaluate((d) => { document.documentElement.dir = d }, dir)
      await page.evaluate(([px, position]) => {
        const stacks = [stack('s1', ...Array.from({ length: 15 }, (_, i) => panel(`t${i}`))), stack('s2', panel('d'))]
        // From right to left the first stack is on the right.
        if (document.documentElement.dir === 'rtl') stacks.reverse()
        const sizes = stacks.map((s: any) => (s.id === 's1' ? { size: px, unit: 'px' } : 1))
        mount({ ...row(...stacks), sizes }, { list: true })
        engine.dispatch({ type: 'setSettings', settings: { headerPosition: position } })
        engine.flush()
      }, [width, headerPosition] as const)
      await page.locator('[data-node-id="s1"] .dk-control--tabs').click()
      const menu = await box(page, '.dk-menu')
      const button = await box(page, '[data-node-id="s1"] .dk-control--tabs')
      const { width: vw, height: vh } = page.viewportSize()!
      expect(menu.x).toBeGreaterThanOrEqual(0)
      expect(menu.y).toBeGreaterThanOrEqual(0)
      expect(menu.x + menu.width).toBeLessThanOrEqual(vw)
      expect(menu.y + menu.height).toBeLessThanOrEqual(vh)
      // Right above or below the button, not over it.
      expect(headerPosition === 'top' ? menu.y - button.y - button.height : menu.y + menu.height - button.y).toBeCloseTo(0, 0)
    })
  }

  test('the overflow control still works after a change while the layout was not on the page', async ({ page }) => {
    // Few enough to fit with every system font.
    await mountOverflow(page, 3, { list: true })
    const control = page.locator('[data-node-id="s1"] .dk-control--tabs')
    await expect(control).toBeHidden()
    await page.evaluate(() => {
      const app = document.getElementById('app')!
      app.remove()
      engine.dispatch({ type: 'focusPanel', nodeId: 't0' })
      engine.flush()
      document.body.append(app)
    })
    await expect(control).toBeHidden()
    await page.evaluate(() => { document.getElementById('app')!.style.width = '300px' })
    await expect(control).toBeVisible()
  })
})

test.describe('sizes', () => {
  const load = (page: Page, root: object) =>
    page.evaluate((r) => { (window as any).renderer?.unmount(); mount(r) }, root)
  const widths = (page: Page) => page.evaluate(() =>
    ['s1', 's2', 's3', 's4'].flatMap((id) => {
      const el = document.querySelector(`[data-node-id="${id}"]`)
      return el ? [Math.round(el.getBoundingClientRect().width)] : []
    }))
  const p = (id: string) => ({ type: 'panel', id, panelType: 'text' })
  const s = (id: string) => ({ type: 'stack', id, children: [p(`p-${id}`)] })
  const sized = (sizes: unknown[], minSizes?: number[]) =>
    ({ type: 'row', id: 'root', children: sizes.map((_, i) => s(`s${i + 1}`)), sizes, minSizes })

  test('a stack or a single panel as the root fills the container', async ({ page }) => {
    await load(page, s('s1'))
    expect(await box(page, '.dk-stack')).toEqual({ x: 0, y: 0, width: 1200, height: 800 })
    await load(page, p('a'))
    expect(await box(page, '.dk-content')).toEqual({ x: 0, y: 0, width: 1200, height: 800 })
  })

  test('px, % and small fr sizes fill the container exactly', async ({ page }) => {
    await load(page, sized([{ size: 280, unit: 'px' }, 1]))
    expect(await widths(page)).toEqual([280, 916])
    await page.evaluate(() => engine.dispatch({ type: 'removeNode', nodeId: 's2' }))
    await expect.poll(() => widths(page)).toEqual([1200])

    await load(page, sized([{ size: 50, unit: '%' }, { size: 50, unit: '%' }]))
    expect(await widths(page)).toEqual([598, 598])
    await load(page, sized(Array(4).fill({ size: 25, unit: '%' })))
    expect(await widths(page)).toEqual([297, 297, 297, 297])
    await load(page, sized([0.3, 0.3]))
    expect(await widths(page)).toEqual([598, 598])
  })

  test('panels that do not fit with their minimum sizes can be scrolled to', async ({ page }) => {
    await load(page, sized([1, 1, 1], [500, 500, 500]))
    const root = page.locator('.dk-root')
    await page.mouse.move(600, 400)
    await page.mouse.wheel(400, 0)
    await expect.poll(() => root.evaluate((el) => el.scrollLeft)).toBe(308)

    // The drop indicator scrolls along.
    const target = await box(page, '[data-node-id="s3"]')
    const from = await box(page, '[data-tab-panel="p-s2"]')
    await page.mouse.move(from.x + 10, from.y + 10)
    await page.mouse.down()
    await page.mouse.move(target.x + 250, 400, { steps: 5 })
    await expect.poll(async () => Math.round((await page.locator('.dk-drop-indicator').boundingBox())?.x ?? -1))
      .toBe(Math.round(target.x))
    await page.keyboard.press('Escape')
    await page.mouse.up()

    // Maximized, the stack fills the visible part.
    await page.evaluate(() => engine.dispatch({ type: 'maximize', nodeId: 's3' }))
    await expect.poll(async () => (await box(page, '[data-node-id="s3"]')).x).toBe(0)
    expect((await box(page, '[data-node-id="s3"]')).width).toBe(1200)
  })

  test('maximizing resizes only the maximized stack', async ({ page }) => {
    await load(page, {
      type: 'row', id: 'root',
      children: [s('s1'), s('s2'), { type: 'column', id: 'col', children: [s('s3'), s('s4')] }],
    })
    const before = await widths(page)
    await page.evaluate(() => {
      const seen: string[] = []
      Object.assign(window, { seen })
      const observer = new ResizeObserver((entries) => {
        for (const { target } of entries) seen.push((target as HTMLElement).dataset.nodeId!)
      })
      document.querySelectorAll('.dk-stack').forEach((el) => observer.observe(el))
    })
    await settle(page)
    await page.evaluate(() => { (window as any).seen.length = 0; engine.dispatch({ type: 'maximize', nodeId: 's1' }) })
    await expect(node(page, 's1')).toHaveClass(/dk-maximized/)
    await settle(page)
    expect(await widths(page)).toEqual([1200, ...before.slice(1)])
    await page.evaluate(() => engine.dispatch({ type: 'restore' }))
    await expect(node(page, 's1')).not.toHaveClass(/dk-maximized/)
    await settle(page)
    expect(await widths(page)).toEqual(before)
    expect(new Set(await page.evaluate(() => (window as any).seen))).toEqual(new Set(['s1']))
  })

  /** Presses on splitter `index`, moves the pointer to each x and releases it there. */
  async function dragSplitter(page: Page, index: number, ...xs: number[]) {
    const from = (await bounds(page.locator('.dk-splitter').nth(index)))
    await page.mouse.move(from.x + 2, 400)
    await page.mouse.down()
    for (const x of xs) await page.mouse.move(x, 400, { steps: 4 })
    await page.mouse.up()
    await settle(page)
  }
  const splitterX = async (page: Page, index: number) =>
    Math.round((await bounds(page.locator('.dk-splitter').nth(index))).x) + 2

  for (const [name, sizes, minSizes, index] of [
    ['fr', [1, 1, 1], undefined, 0],
    ['px beside fr', [{ size: 280, unit: 'px' }, 1, 1], undefined, 0],
    ['fr beside px', [1, 1, { size: 280, unit: 'px' }], undefined, 1],
    ['%', [{ size: 30, unit: '%' }, { size: 30, unit: '%' }, { size: 40, unit: '%' }], undefined, 1],
    ['px at the end that fills the rest', [{ size: 200, unit: 'px' }, { size: 200, unit: 'px' }], undefined, 0],
    ['a pane at its minimum', [1, 1, 1], [600, 50, 50], 1],
  ] as const) {
    test(`the splitter ends where the pointer is: ${name}`, async ({ page }) => {
      await load(page, sized([...sizes], minSizes && [...minSizes]))
      const others = await widths(page)
      const start = await splitterX(page, index)
      await dragSplitter(page, index, start - 90)
      expect(await splitterX(page, index)).toBe(start - 90)
      // Past the limit and back in one go.
      await dragSplitter(page, index, 1, 1199, start + 40)
      expect(await splitterX(page, index)).toBe(start + 40)
      const now = await widths(page)
      now.forEach((width, i) => {
        if (i !== index && i !== index + 1) expect(width).toBe(others[i])
      })
    })
  }

  test('a splitter still follows after ten splits, and Escape takes a drag back', async ({ page }) => {
    await load(page, sized([1, 1]))
    await page.evaluate(() => {
      for (let i = 0; i < 9; i++) {
        engine.dispatch({ type: 'addPanel', targetId: i ? `n${i - 1}` : 's2', position: 'right', panel: { id: `n${i}`, panelType: 'text' } })
      }
    })
    await expect(page.locator('.dk-splitter')).toHaveCount(10)
    const before = await Promise.all(Array.from({ length: 10 }, (_, i) => splitterX(page, i)))
    // The narrow panes at the end share what they have, nobody else moves.
    await dragSplitter(page, 9, before[9] - 3)
    expect(await Promise.all(before.slice(0, 9).map((_, i) => splitterX(page, i)))).toEqual(before.slice(0, 9))
    expect(await splitterX(page, 9)).toBeLessThanOrEqual(before[9])

    await page.mouse.move(before[0], 400)
    await page.mouse.down()
    await page.mouse.move(before[0] + 100, 400, { steps: 3 })
    await expect.poll(() => splitterX(page, 0)).toBe(before[0] + 100)
    await page.keyboard.press('Escape')
    await expect.poll(() => splitterX(page, 0)).toBe(before[0])
    await page.mouse.move(before[0] + 50, 400)
    await settle(page)
    expect(await splitterX(page, 0)).toBe(before[0])
    await page.mouse.up()
  })

  test('minimum sizes count for px and % as well', async ({ page }) => {
    await load(page, sized([{ size: 50, unit: 'px' }, 1, { size: 5, unit: '%' }], [200, 0, 150]))
    expect(await widths(page)).toEqual([200, 842, 150])
  })

  test('the arrow keys, Home and End move a splitter', async ({ page }) => {
    await load(page, sized([{ size: 300, unit: 'px' }, 1], [100, 50]))
    const splitter = page.locator('.dk-splitter')
    await expect(splitter).toHaveAttribute('aria-valuenow', '25')
    await splitter.focus()
    await page.keyboard.press('Shift+ArrowRight')
    expect((await widths(page))[0]).toBe(420)
    await expect(splitter).toHaveAttribute('aria-valuenow', '35')
    await page.keyboard.press('Home')
    expect((await widths(page))[0]).toBe(100)
    await page.keyboard.press('End')
    expect((await widths(page))[1]).toBe(50)
  })

  test('a splitter keeps the width of its track in forced-colors mode', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' })
    await load(page, sized([1, 1]))
    expect((await box(page, '.dk-splitter')).width).toBe(4)
  })
})

test.describe('panel content', () => {
  test('nothing of a covered panel shows through or takes the keyboard', async ({ page }) => {
    await page.evaluate(() => {
      mount(row(stack('s1', panel('a')), stack('s2', panel('b')), stack('s3', panel('c'))))
      const bar = document.createElement('input')
      bar.style.cssText = 'position: absolute; inset: 0; z-index: 200'
      document.querySelector('[data-panel-id="a"]')!.append(bar)
      engine.dispatch({ type: 'maximize', nodeId: 's2' })
    })
    await expect(node(page, 's2')).toHaveClass(/dk-maximized/)
    const owner = () => page.evaluate(() => {
      const el = document.elementFromPoint(100, 400)
      return el?.closest<HTMLElement>('.dk-stack')?.dataset.nodeId
    })
    expect(await owner()).toBe('s2')

    await tab(page, 'b').focus()
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => document.activeElement!.closest('.dk-covered'))).toBeNull()
    }

    await page.evaluate(() => engine.dispatch({ type: 'restore' }))
    await expect.poll(owner).toBe('s1')
  })

  test('a panel class with its own display does not show inactive tabs', async ({ page }) => {
    await page.addStyleTag({ content: '.flex-panel { display: flex }' })
    await page.evaluate(() => {
      const engine = core.createLayoutEngine({ root: stack('s1', panel('a'), panel('b')) })
      const renderer = dom.createDomRenderer()
      renderer.registerPanel('text', (el: HTMLElement, n: any) => {
        el.classList.add('flex-panel')
        el.textContent = `Content of ${n.id}`
      })
      renderer.mount(document.getElementById('app'), engine)
    })
    await expect(page.getByText('Content of a')).toBeVisible()
    await expect(page.getByText('Content of b')).toBeHidden()
  })

  test('long content scrolls with the wheel', async ({ page }) => {
    await page.evaluate(() => {
      mount(stack('s1', panel('a')))
      const long = document.createElement('div')
      long.style.height = '2000px'
      document.querySelector('[data-panel-id="a"]')!.append(long)
    })
    await page.mouse.move(600, 400)
    await page.mouse.wheel(0, 300)
    await expect.poll(() => page.locator('.dk-content').evaluate((el) => el.scrollTop)).toBe(300)
  })
})

test.describe('panels that a change does not concern', () => {
  /** Panels with an iframe, a list scrolled to 1234 px and a text field each. */
  async function mountLive(page: Page, root: string) {
    await page.evaluate(async (source) => {
      const loads: Record<string, number> = {}
      Object.assign(window, { loads })
      const engine = core.createLayoutEngine({ root: new Function('row', 'stack', 'panel', `return ${source}`)(row, stack, panel) })
      const renderer = dom.createDomRenderer()
      renderer.registerPanel('text', (el: HTMLElement, n: any) => {
        const frame = document.createElement('iframe')
        frame.srcdoc = 'frame'
        frame.style.height = '50px'
        frame.addEventListener('load', () => { loads[n.id] = (loads[n.id] ?? 0) + 1 })
        const list = document.createElement('div')
        list.className = 'list'
        list.style.cssText = 'height: 200px; overflow: auto'
        const long = document.createElement('div')
        long.style.height = '5000px'
        list.append(long)
        el.append(frame, list, document.createElement('input'))
        requestAnimationFrame(() => { list.scrollTop = 1234 })
      })
      renderer.mount(document.getElementById('app'), engine)
      Object.assign(window, { engine, renderer })
    }, root)
    await expect.poll(() => page.evaluate(() =>
      Object.keys((window as any).loads).length === document.querySelectorAll('iframe').length)).toBe(true)
    await settle(page)
  }
  const loads = (page: Page) => page.evaluate(() => (window as any).loads)
  const scrolled = (page: Page, id: string) =>
    page.locator(`[data-panel-id="${id}"] .list`).evaluate((el) => el.scrollTop)

  const changes: [string, object][] = [
    ['closing the stack before', { type: 'removeNode', nodeId: 's1' }],
    ['docking left of the first stack', { type: 'addPanel', targetId: 's1', position: 'left', panel: { id: 'new', panelType: 'other' } }],
    ['docking below the first stack', { type: 'addPanel', targetId: 's1', position: 'bottom', panel: { id: 'new', panelType: 'other' } }],
    ['closing the tab before', { type: 'removeNode', nodeId: 'b' }],
    ['moving a tab away', { type: 'moveNode', sourceId: 'b', targetId: 's3', position: 'right' }],
  ]
  for (const [name, command] of changes) {
    test(`keep iframes, scroll position and focus: ${name}`, async ({ page }) => {
      await mountLive(page, "row(stack('s1', panel('a')), stack('s2', panel('b'), panel('c')), stack('s3', panel('d')))")
      const before = await loads(page)
      const input = page.locator('[data-panel-id="d"] input')
      await input.focus()
      await page.keyboard.type('10')
      await page.evaluate((c) => { engine.dispatch(c); engine.flush() }, command)
      await page.keyboard.type('55')
      await page.waitForTimeout(200)
      expect(await input.inputValue()).toBe('1055')
      const after = await loads(page)
      for (const id of ['c', 'd']) expect(after[id]).toBe(before[id])
      expect(await scrolled(page, 'd')).toBe(1234)
    })
  }

  test('a panel that moves keeps its iframe where the browser can move elements', async ({ page }) => {
    test.skip(!(await page.evaluate(() => 'moveBefore' in Element.prototype)), 'no moveBefore()')
    await mountLive(page, "row(stack('s1', panel('a'), panel('b')), stack('s2', panel('c')))")
    const before = await loads(page)
    for (const command of [
      { type: 'moveNode', sourceId: 'a', targetId: 's2', position: 'tab' },
      { type: 'moveNode', sourceId: 'a', targetId: 's1', position: 'bottom' },
      { type: 'moveNode', sourceId: 'c', targetId: 'a', position: 'left' },
    ]) {
      await page.evaluate((c) => { engine.dispatch(c); engine.flush() }, command)
      await page.waitForTimeout(100)
    }
    expect(await layout(page)).toBe('row(column({b*},row({c*},{a*})))')
    expect(await loads(page)).toEqual(before)
  })
})

test.describe('work per change', () => {
  /** 50 stacks with 200 panels, each with a small table. */
  const mountMany = (page: Page) => page.evaluate(() => {
    let k = 0
    const column = (c: number) => ({
      type: 'column', id: `c${c}`,
      children: Array.from({ length: 5 }, (_, r) => stack(`s${c}-${r}`, ...Array.from({ length: 4 }, () => panel(`p${k++}`)))),
    })
    const engine = core.createLayoutEngine({ root: row(...Array.from({ length: 10 }, (_, c) => column(c))) })
    const renderer = dom.createDomRenderer()
    const counts = { mutations: 0, icons: 0, updates: 0 }
    renderer.registerPanel('text', (el: HTMLElement) => {
      el.append(document.createElement('table'))
      return { update: () => { counts.updates++ } }
    })
    renderer.mount(document.getElementById('app'), engine)
    const note = (records: MutationRecord[]) => {
      counts.mutations += records.length
      for (const r of records) for (const n of r.addedNodes) if (n instanceof SVGElement) counts.icons++
    }
    const observer = new MutationObserver(note)
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
    const take = () => {
      note(observer.takeRecords())
      const result = { ...counts }
      Object.assign(counts, { mutations: 0, icons: 0, updates: 0 })
      return result
    }
    Object.assign(window, { engine, renderer, take })
  })
  const take = (page: Page): Promise<{ mutations: number; icons: number; updates: number }> =>
    page.evaluate(() => (window as any).take())

  // Counts work and not time, so a slow machine does not matter. The limits leave room for a few
  // more attributes, but not for work that grows with the number of panels.
  test('does not grow with the number of panels', async ({ page }) => {
    await mountMany(page)
    const cost = async (command: object) => {
      await take(page)
      await page.evaluate((c) => { engine.dispatch(c); engine.flush() }, command)
      return take(page)
    }
    const few = (max: number) => ({ asymmetricMatch: (n: number) => n <= max, toString: () => `at most ${max}` })

    expect(await cost({ type: 'setPanelTitle', nodeId: 'p0', title: 'New' })).toEqual({ mutations: few(8), icons: 0, updates: 1 })
    expect(await cost({ type: 'setPanelState', nodeId: 'p0', state: 1 })).toEqual({ mutations: few(2), icons: 0, updates: 1 })
    expect(await cost({ type: 'focusPanel', nodeId: 'p0' })).toEqual({ mutations: few(4), icons: 0, updates: 0 })
    expect(await cost({ type: 'focusPanel', nodeId: 'p4' })).toEqual({ mutations: few(8), icons: 0, updates: 0 })
    expect(await cost({ type: 'setActivePanel', stackId: 's0-0', panelId: 'p1' })).toEqual({ mutations: few(16), icons: 0, updates: 0 })

    // The page only sees one more or less for each step of the splitter.
    const splitter = await box(page, '.dk-row > .dk-splitter')
    await page.mouse.move(splitter.x + 2, 100)
    await page.mouse.down()
    await take(page)
    await page.mouse.move(splitter.x + 22, 100, { steps: 10 })
    await settle(page)
    const drag = await take(page)
    expect(drag).toEqual({ mutations: few(30), icons: 0, updates: 0 })
    expect(drag.mutations).toBeGreaterThan(0)
    await page.mouse.up()
  })

  test('no style rule makes the browser look through the whole page', async ({ page }) => {
    expect(await page.evaluate(() => Array.from(document.styleSheets).flatMap((sheet) =>
      Array.from(sheet.cssRules).map((r) => r.cssText).filter((text) => text.includes(':has(')))) ).toEqual([])
  })

  test('the maximize button works while titles change all the time', async ({ page }) => {
    await mountMany(page)
    await page.evaluate(() => {
      let i = 0
      setInterval(() => engine.dispatch({ type: 'setPanelTitle', nodeId: 'p8', title: `T${i++}` }), 16)
    })
    const button = page.locator('[data-node-id="s0-0"] .dk-controls button').first()
    for (const label of ['Restore', 'Maximize', 'Restore']) {
      await button.click({ delay: 90 })
      await expect(button).toHaveAttribute('aria-label', label)
    }
  })
})

test.describe('keyboard, focus and targets', () => {
  test('a click into an iframe focuses its panel', async ({ page }) => {
    await page.evaluate(() => {
      mount(row(stack('s1', panel('a')), stack('s2', panel('b')), stack('s3', panel('c'))))
      for (const id of ['b', 'c']) {
        const frame = document.createElement('iframe')
        frame.srcdoc = '<p>frame</p>'
        document.querySelector(`[data-panel-id="${id}"]`)!.append(frame)
      }
    })
    const focused = () => page.evaluate(() => engine.getState().focusedNodeId)
    await page.locator('[data-panel-id="a"]').click()
    expect(await focused()).toBe('a')
    const click = (id: string) => page.frameLocator(`[data-panel-id="${id}"] iframe`).locator('p').click()
    await click('b')
    await expect.poll(focused).toBe('b')
    await click('c')
    await expect.poll(focused).toBe('c')
    await page.locator('[data-panel-id="a"]').click()
    expect(await focused()).toBe('a')
    await click('c')
    await expect.poll(focused).toBe('c')
  })

  test('tabs and menu work with the keyboard and the mouse inside a shadow root', async ({ page }) => {
    await page.evaluate(() => {
      const root = document.getElementById('app')!.attachShadow({ mode: 'open' })
      for (const sheet of document.querySelectorAll('style, link[rel="stylesheet"]')) root.append(sheet.cloneNode(true))
      const host = document.createElement('div')
      host.style.height = '100%'
      root.append(host)
      const tabs = Array.from({ length: 14 }, (_, i) => panel(`t${i}`, { title: `A long title ${i}` }))
      const engine = core.createLayoutEngine({ root: row(stack('s1', ...tabs), stack('s2', panel('c'))) })
      const renderer = dom.createDomRenderer({ features: [dom.tabList()] })
      renderer.mount(host, engine)
      Object.assign(window, { engine, renderer })
    })
    await tab(page, 't0').focus()
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => layout(page)).toContain('t1*')
    await page.keyboard.press('Delete')
    await expect(tab(page, 't1')).toHaveCount(0)
    await expect(tab(page, 't0')).toBeFocused()

    await page.locator('.dk-control--tabs').first().click()
    await page.getByRole('option', { name: 'A long title 12' }).click()
    await expect.poll(() => layout(page)).toContain('t12*')
  })

  test('the list of tabs works with the keyboard alone', async ({ page }) => {
    await mountOverflow(page, 15, { list: true })
    const button = page.locator('[data-node-id="s1"] .dk-control--tabs')
    await button.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('combobox')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused()
    await page.keyboard.press('Enter')
    await page.keyboard.type('title 14')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('tab', { name: 'A long title 14' })).toBeFocused()
    await expect.poll(() => layout(page)).toContain('t14*')
  })

  test('a longer title brings the overflow menu', async ({ page }) => {
    await mountOverflow(page, 2, { list: true })
    await page.evaluate(() => renderer.getRootElement().style.setProperty('--dk-tab-max-width', 'none'))
    const control = page.locator('[data-node-id="s1"] .dk-control--tabs')
    await expect(control).toBeHidden()
    await page.evaluate(() => engine.dispatch({ type: 'setPanelTitle', nodeId: 't0', title: 'x'.repeat(200) }))
    await expect(control).toBeVisible()
  })

  test('Tab goes from the active tab to the header buttons', async ({ page }) => {
    await mountOverflow(page, 5)
    await tab(page, 't0').focus()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Maximize' }).first()).toBeFocused()
    await expect(page.getByRole('tab', { name: 'A long title 0', exact: true })).toBeVisible()
    await expect(page.getByRole('tabpanel', { name: 'A long title 0', exact: true })).toBeVisible()
  })

  test('buttons and splitters are large enough, and icons and focus rings stand out in every theme', async ({ page }) => {
    await page.evaluate(() => mount(row(stack('s1', panel('a')), stack('s2', panel('b'))), { onPopout: () => {} }))
    for (const button of await page.locator('.dk-header button').all()) {
      const { width, height } = (await bounds(button))
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(24)
    }
    const splitter = await box(page, '.dk-splitter')
    const hit = (x: number) => page.evaluate((px) => document.elementFromPoint(px, 400)!.className, x)
    expect(await hit(splitter.x - 3)).toContain('dk-splitter')
    expect(await hit(splitter.x + 7)).toContain('dk-splitter')

    for (const name of ['dark', 'light', 'graphite', 'contrast', 'contrastLight']) {
      const contrast = await page.evaluate((n) => {
        const { createThemeManager, ...themes } = theme
        createThemeManager(renderer.getRootElement()).setTheme({ ...themes[`${n}Theme`], transitionSpeed: '0ms' })
        const luminance = (color: string) => {
          const [r, g, b] = color.match(/[\d.]+/g)!.map(Number).map((v) => {
            const s = v / 255
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
          })
          return 0.2126 * r + 0.7152 * g + 0.0722 * b
        }
        const ratio = (a: string, b: string) => {
          const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
          return (hi + 0.05) / (lo + 0.05)
        }
        const style = (s: string) => getComputedStyle(document.querySelector(s)!)
        document.querySelector<HTMLElement>('.dk-tab')!.focus()
        return {
          opacity: style('.dk-controls button').opacity + style('.dk-tab__close').opacity,
          control: ratio(style('.dk-controls button').color, style('.dk-header').backgroundColor),
          close: ratio(style('.dk-tab__close').color, style('.dk-tab--active').backgroundColor),
        }
      }, name)
      expect(contrast.opacity).toBe('11')
      expect(contrast.control).toBeGreaterThan(3)
      expect(contrast.close).toBeGreaterThan(3)
    }
  })

  test('from right to left, a close button keeps its distance to the title', async ({ page }) => {
    await page.evaluate(() => {
      document.documentElement.dir = 'rtl'
      mount(stack('s1', panel('a'), panel('b')))
    })
    const title = await box(page, '.dk-tab__title')
    const icon = await box(page, '.dk-tab__close svg')
    expect(title.x - (icon.x + icon.width)).toBeCloseTo(8, 0)
  })

  test('a color token cannot load an address', async ({ page }) => {
    const requests: string[] = []
    page.on('request', (r) => requests.push(r.url()))
    await page.evaluate(() => {
      mount(row(stack('s1', panel('a')), stack('s2', panel('b'))))
      const manager = theme.createThemeManager(renderer.getRootElement())
      for (const token of Object.keys(theme.darkTheme).filter((t) => t.startsWith('color'))) manager.setToken(token, 'url(/leak.png)')
    })
    await page.locator('.dk-splitter').hover()
    await page.waitForTimeout(200)
    expect(requests.filter((url) => url.includes('leak'))).toEqual([])
  })

  test('a drag source can be dragged with a finger', async ({ page }) => {
    await page.evaluate(() => {
      document.getElementById('app')!.style.cssText = 'height: 500px'
      const source = document.createElement('div')
      source.id = 'source'
      source.style.cssText = 'height: 100px; touch-action: manipulation'
      document.body.append(source)
      mount(stack('s1', panel('a')))
      Object.assign(window, { handle: renderer.createDragSource(source, { id: 'new', panelType: 'text' }) })
    })
    const client = await page.context().newCDPSession(page)
    const touch = (type: string, points: object[]) => client.send('Input.dispatchTouchEvent', { type, touchPoints: points } as never)
    await touch('touchStart', [{ x: 600, y: 550 }])
    for (const y of [530, 500, 450, 400, 300]) await touch('touchMove', [{ x: 600, y }])
    await settle(page)
    await touch('touchEnd', [])
    await expect.poll(() => layout(page)).toContain('new')
    expect(await page.evaluate(() => {
      ;(window as any).handle.destroy()
      return document.getElementById('source')!.style.touchAction
    })).toBe('manipulation')
  })
})
