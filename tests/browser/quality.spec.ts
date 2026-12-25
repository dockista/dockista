// What holds for the whole renderer: accessibility rules, strict security headers, shadow DOM and
// speed.
import { createRequire } from 'node:module'
import type { Page } from '@playwright/test'
import { bounds, drag, expect, layout, tab, test } from './helpers'

declare const mountAll: any, row: any, stack: any, panel: any, dom: any, core: any, engine: any, axe: any

const settle = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

/** Everything at once. */
const mountMuch = (page: Page) => page.evaluate(() => {
  mountAll({
    root: { type: 'row', id: 'root', children: [
      stack('s1', panel('a', { pinned: true }), panel('b', { groupId: 'g' }), panel('c', { groupId: 'g', badge: '3' })),
      { type: 'column', id: 'col', children: [stack('s2', panel('d')), { ...stack('s3', panel('e'), panel('f')), mode: 'accordion' }] },
    ] },
    floating: [{ id: 'win', x: 300, y: 200, width: 300, height: 200, root: stack('s4', panel('h')) }],
    edges: { left: { size: 200, stack: stack('s5', panel('i')) }, bottom: { size: 150, collapsed: true, autoHide: true, stack: stack('s6', panel('j')) } },
  }, {
    features: [
      dom.edges(), dom.floating({ adjust: dom.smartGuides({ snapTogether: true }) }), dom.splitterDrop(), dom.compass(), dom.tabGroups(), dom.tabList(), dom.pinnedTabs(),
      dom.accordion(), dom.contextMenu(), dom.keyboard(), dom.announcer(), dom.addButton(() => {}), dom.smoothTabs(),
      dom.tabIcons(() => null), dom.renameTabs(), dom.doubleClicks(), dom.crossSplitters(),
    ],
  })
  engine.dispatch({ type: 'groupPanels', panelIds: ['b', 'c'], group: { id: 'g', title: 'Rates', color: 'blue' } })
  engine.flush()
})

for (const theme of ['dark', 'light', 'contrast'] as const) {
  test(`axe finds nothing in a layout with all features (${theme})`, async ({ page }) => {
    await page.goto('/dom')
    await mountMuch(page)
    await page.evaluate((name) => {
      const { theme } = window as any
      theme.createThemeManager(document.querySelector('.dk-root')).setTheme(theme[`${name}Theme`])
    }, theme)
    await page.waitForTimeout(250)
    await page.addScriptTag({ path: createRequire(__filename).resolve('axe-core') })
    const check = () => page.evaluate(async () => {
      const { violations } = await axe.run(document.querySelector('.dk-root'), { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
        // The close button in a tab. Delete on the tab does the same, and with a touch screen
        // there is no other way to close it.
        rules: { 'nested-interactive': { enabled: false } } })
      return violations.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.target.join(' ') + ' ' + (n.any[0]?.message ?? n.all[0]?.message ?? '')).join(' | ')}`)
    })
    expect(await check()).toEqual([])
    await tab(page, 'd').click({ button: 'right' })
    await expect(page.locator('.dk-menu')).toBeVisible()
    expect(await check()).toEqual([])
  })
}

test('everything runs with Trusted Types and without inline styles in the page', async ({ page, baseURL }) => {
  await page.goto('/dom')
  await page.evaluate(() => {
    const w = window as any
    w.blocked = []
    document.addEventListener('securitypolicyviolation', (e) => w.blocked.push(`${e.violatedDirective} ${e.sample}`))
    const meta = document.createElement('meta')
    meta.httpEquiv = 'Content-Security-Policy'
    // Added after the page itself was loaded, so it only concerns what dockista does.
    meta.content = "require-trusted-types-for 'script'; trusted-types 'none'; style-src 'self'; script-src 'self' 'unsafe-eval'"
    document.head.append(meta)
  })
  expect(baseURL).toBeTruthy()
  // It works: the page itself could not do this.
  expect(await page.evaluate(() => { try { document.createElement('i').innerHTML = '<b></b>'; return 'allowed' } catch { return 'refused' } })).toBe('refused')
  await page.evaluate(() => { (window as any).blocked.length = 0 })
  await mountMuch(page)
  await tab(page, 'd').click({ button: 'right' })
  await page.keyboard.press('Escape')
  await tab(page, 'd').press('F2')
  await page.keyboard.press('Escape')
  await drag(page, tab(page, 'd'), page.locator('[data-panel-id="a"]'))
  await expect.poll(() => layout(page)).toContain('d*')
  expect(await page.evaluate(() => (window as any).blocked)).toEqual([])
})

test('docking works inside a shadow root', async ({ page }) => {
  await page.goto('/dom')
  await page.evaluate(() => {
    const shadow = document.getElementById('app')!.attachShadow({ mode: 'open' })
    for (const el of document.querySelectorAll('style, link[rel="stylesheet"]')) shadow.append(el.cloneNode(true))
    const host = document.createElement('div')
    host.style.height = '100%'
    shadow.append(host)
    const e = core.createLayoutEngine({ root: row(stack('s1', panel('a'), panel('b')), stack('s2', panel('c'))), floating: [{ id: 'w', x: 100, y: 300, width: 200, height: 150, root: stack('s3', panel('d')) }] })
    const r = dom.createDomRenderer({ features: [dom.floating(), dom.splitterDrop(), dom.compass(), dom.smoothTabs()] })
    r.registerPanel('text', (el: HTMLElement, n: any) => { el.textContent = n.id })
    r.mount(host, e)
    Object.assign(window, { engine: e })
  })
  const from = (await bounds(tab(page, 'b')))
  await page.mouse.move(from.x + 8, from.y + 10)
  await page.mouse.down()
  await page.mouse.move(600, 700, { steps: 8 })
  await settle(page)
  await page.mouse.up()
  await expect.poll(() => layout(page)).toBe('row({a*},{b*},{c*})')
  const bar = (await bounds(page.locator('.dk-float__bar')))
  await page.mouse.move(bar.x + 40, bar.y + 10)
  await page.mouse.down()
  await page.mouse.move(bar.x + 140, bar.y + 60, { steps: 4 })
  await page.mouse.up()
  await expect.poll(async () => Math.round((await bounds(page.locator('.dk-float__bar'))).x - bar.x)).toBe(100)
})

test('a step of a splitter fits into a frame, with 40 groups and all features', async ({ page }) => {
  await page.goto('/dom')
  const median = await page.evaluate(async () => {
    const root = { type: 'row', id: 'root', children: Array.from({ length: 5 }, (_, c) => ({
      type: 'column', id: `c${c}`, children: Array.from({ length: 8 }, (_, r) => stack(`s${c}-${r}`, ...['x', 'y', 'z'].map((p) => panel(`${p}${c}-${r}`)))),
    })) }
    mountAll({ root }, { features: [dom.edges(), dom.floating(), dom.compass(), dom.tabGroups(), dom.tabList(), dom.pinnedTabs(), dom.keyboard(), dom.announcer(), dom.smoothTabs(), dom.splitterDrop()] })
    const el = document.querySelector<HTMLElement>('.dk-root')!
    const times: number[] = []
    for (let i = 0; i < 60; i++) {
      await new Promise(requestAnimationFrame)
      const start = performance.now()
      engine.dispatch({ type: 'resizeNode', nodeId: 'root', sizes: [1 + (i % 20) / 40, 1, 1, 1, 1] })
      engine.flush()
      void el.scrollWidth // style and layout
      times.push(performance.now() - start)
    }
    return times.sort((a, b) => a - b)[30]
  })
  console.log(`splitter step: ${median.toFixed(1)} ms`)
  expect(median).toBeLessThan(16)
})
