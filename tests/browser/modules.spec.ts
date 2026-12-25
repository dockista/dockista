// The features for tabs, headers, docking and sizes in a real browser.
import type { Page } from '@playwright/test'
import { bounds, drag, expect, layout, node, tab, test } from './helpers'

declare const mountAll: any, row: any, stack: any, panel: any, dom: any, column: any
declare const engine: any, renderer: any

test.beforeEach(({ page }) => page.goto('/dom'))
const box = async (page: Page, selector: string) => {
  const b = (await bounds(page.locator(selector).first()))
  return [b.x, b.y, b.width, b.height].map(Math.round)
}
const settle = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

test('the compass docks on its fields and shows where, and nothing is docked beside them', async ({ page }) => {
  await page.evaluate(() => mountAll({ root: row(stack('s1', panel('a'), panel('b')), stack('s2', panel('c'))) }, { features: [dom.compass()] }))
  const from = (await bounds(tab(page, 'a')))
  await page.mouse.move(from.x + 8, from.y + 10)
  await page.mouse.down()
  await page.mouse.move(900, 400, { steps: 6 })
  await settle(page)
  expect(await page.locator('.dk-compass:visible, [class*="dk-compass"]:visible').count()).toBeGreaterThan(0)
  await page.mouse.move(700, 700, { steps: 4 })
  await settle(page)
  await page.mouse.up()
  expect(await layout(page)).toBe('row({a*,b},{c*})')
  await expect(page.locator('[class*="dk-compass"]:visible')).toHaveCount(0)
})

test('a tab group folds, moves as a whole by its name, and its menu renames it', async ({ page }) => {
  await page.evaluate(() => {
    mountAll({ root: row(stack('s1', panel('a'), panel('b'), panel('x')), stack('s2', panel('c'))) }, { features: [dom.tabGroups()] })
    engine.dispatch({ type: 'groupPanels', panelIds: ['a', 'b'], group: { id: 'g', title: 'Rates', color: 'blue' } })
    engine.flush()
  })
  const chip = page.locator('[data-tab-group="g"]')
  await expect(chip).toHaveText('Rates')
  await chip.click()
  await expect(tab(page, 'a')).toBeHidden()
  await chip.click()
  await expect(tab(page, 'a')).toBeVisible()
  await drag(page, chip, node(page, 's2'))
  await expect.poll(() => layout(page)).toBe('row({x*},{c,a*,b})')
  await chip.click({ button: 'right' })
  await page.locator('.dk-menu input').first().fill('Credit')
  await page.keyboard.press('Enter')
  await expect(chip).toHaveText('Credit')
})

test('tabs that do not fit are in the list, where typing finds them', async ({ page }) => {
  await page.evaluate(() => mountAll({
    root: row(stack('s1', ...Array.from({ length: 30 }, (_, i) => panel(`p${i}`, { title: `Report number ${i}` }))), stack('s2', panel('c'))),
  }, { features: [dom.tabList()] }))
  const button = node(page, 's1').locator('.dk-control:visible, .dk-tab-list:visible').first()
  await button.click()
  await page.keyboard.type('27')
  await page.keyboard.press('Enter')
  await expect(tab(page, 'p27')).toHaveAttribute('aria-selected', 'true')
  await expect(tab(page, 'p27')).toBeInViewport()
  await expect(tab(page, 'p27')).toBeFocused()
  // Where everything fits there is no button.
  await expect(node(page, 's2').locator('.dk-control:visible, .dk-tab-list:visible')).toHaveCount(0)
})

test('several rows of tabs make the header grow up to the limit', async ({ page }) => {
  await page.evaluate(() => mountAll({
    root: row(stack('s1', ...Array.from({ length: 24 }, (_, i) => panel(`p${i}`, { title: `Report ${i}` }))), stack('s2', panel('c'))),
  }, { features: [dom.tabList({ rows: 2 })] }))
  await expect.poll(async () => (await box(page, '[data-node-id="s1"] > .dk-header'))[3]).toBeGreaterThan(60)
  expect((await box(page, '[data-node-id="s1"] > .dk-header'))[3]).toBeLessThan(70)
  expect((await box(page, '[data-node-id="s2"] > .dk-header'))[3]).toBe(33)
})

test('pinned tabs stay in view while the others scroll', async ({ page }) => {
  await page.evaluate(() => mountAll({
    root: row(stack('s1', panel('m', { title: 'Main', pinned: true }), panel('n', { title: 'News', pinned: true }), ...Array.from({ length: 20 }, (_, i) => panel(`p${i}`, { title: `Report ${i}` }))), stack('s2', panel('c'))),
  }, { features: [dom.pinnedTabs()] }))
  await page.evaluate(() => { engine.dispatch({ type: 'setActivePanel', stackId: 's1', panelId: 'p19' }); engine.flush() })
  await expect(tab(page, 'p19')).toBeInViewport({ ratio: 0.9 })
  const [mx, , mw] = await box(page, '[data-tab-panel="m"]')
  const [nx] = await box(page, '[data-tab-panel="n"]')
  expect(mx).toBe(0)
  expect(Math.abs(nx - mw)).toBeLessThanOrEqual(1)
})

test('an accordion shows tabs and panels in turn, and the open ones share the space', async ({ page }) => {
  await page.evaluate(() => mountAll({
    root: row({ ...stack('s1', panel('a'), panel('b'), panel('d')), mode: 'accordion', open: ['a', 'd'] }, stack('s2', panel('c'))),
  }, { features: [dom.accordion()] }))
  const tops = []
  for (const selector of ['[data-tab-panel="a"]', '[data-panel-id="a"]', '[data-tab-panel="b"]', '[data-tab-panel="d"]', '[data-panel-id="d"]']) tops.push(await box(page, selector))
  expect(tops.map(([, y]) => y)).toEqual(tops.map(([, y]) => y).sort((p, q) => p - q))
  expect(Math.abs(tops[1][3] - tops[4][3])).toBeLessThanOrEqual(1)
  expect(Math.abs(tops[4][1] + tops[4][3] - 800)).toBeLessThanOrEqual(1)
  expect(tops[0][2]).toBeGreaterThan(590)
  await tab(page, 'a').click({ position: { x: 40, y: 10 } })
  await expect(page.locator('[data-panel-id="a"]')).toBeHidden()
})

test('a pane stops at its maximum when the layout grows, and a double click makes panes equal', async ({ page }) => {
  await page.evaluate(() => mountAll({ root: row(stack('s1', panel('a', { maxWidth: 300 })), stack('s2', panel('c')), stack('s3', panel('d'))) }, { features: [dom.doubleClicks()] }))
  expect((await box(page, '[data-node-id="s1"]'))[2]).toBe(300)
  await page.setViewportSize({ width: 700, height: 600 })
  await expect.poll(async () => (await box(page, '[data-node-id="s1"]'))[2]).toBe(231)
  await page.evaluate(() => { engine.dispatch({ type: 'updatePanel', nodeId: 'a', patch: { maxWidth: undefined } }); engine.dispatch({ type: 'resizeNode', nodeId: 'root', sizes: [1, 4, 1] }); engine.flush() })
  await page.locator('.dk-splitter').first().dblclick()
  await expect.poll(() => page.evaluate(() => engine.getState().root.sizes)).toEqual([2, 2, 2])
})

test('two splitters are dragged together where they cross', async ({ page }) => {
  await page.evaluate(() => mountAll({
    root: { type: 'column', id: 'root', children: [{ type: 'row', id: 'top', children: [stack('s1', panel('a')), stack('s2', panel('b'))] }, stack('s3', panel('c'))] },
  }, { features: [dom.crossSplitters()] }))
  await page.mouse.move(600, 400)
  await expect(page.locator('.dk-splitter--cross')).toHaveCount(2)
  await page.mouse.down()
  await page.mouse.move(700, 500, { steps: 5 })
  await page.mouse.up()
  await expect.poll(() => box(page, '[data-node-id="s1"]')).toEqual([0, 0, 698, 498])
})

test('a file from outside is dropped where the preview shows it', async ({ page }) => {
  await page.evaluate(() => {
    const drops: unknown[] = []
    Object.assign(window, { drops })
    mountAll({ root: row(stack('s1', panel('a')), stack('s2', panel('c'))) }, {
      features: [dom.externalDrop({ accept: (e: DragEvent) => e.dataTransfer!.types.includes('Files'), onDrop: (e: DragEvent, target: unknown) => drops.push([e.dataTransfer!.files[0].name, target]) })],
    })
    const data = new DataTransfer()
    data.items.add(new File(['x'], 'prices.csv'))
    const target = document.querySelector('[data-panel-id="c"]')!
    const send = (type: string) => target.dispatchEvent(new DragEvent(type, { dataTransfer: data, clientX: 1180, clientY: 400, bubbles: true, cancelable: true }))
    send('dragover')
  })
  await expect(page.locator('.dk-drop-indicator')).toBeVisible()
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.items.add(new File(['x'], 'prices.csv'))
    document.querySelector('[data-panel-id="c"]')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX: 1150, clientY: 400, bubbles: true, cancelable: true }))
  })
  expect(await page.evaluate(() => (window as any).drops)).toEqual([['prices.csv', { targetId: 's2', position: 'right' }]])
  await expect(page.locator('.dk-drop-indicator')).toBeHidden()
})

test('a window is maximized and put back', async ({ page }) => {
  await page.evaluate(() => { mountAll({ root: row(stack('s1', panel('a'), panel('b')), stack('s2', panel('c'))) }); engine.dispatch({ type: 'floatNode', nodeId: 'b', bounds: { x: 100, y: 100, width: 300, height: 200 } }); engine.flush() })
  await page.locator('.dk-float__maximize').click()
  expect(await box(page, '.dk-float')).toEqual([0, 0, 1200, 800])
  await page.locator('.dk-float__maximize').click()
  expect(await box(page, '.dk-float')).toEqual([100, 100, 300, 200])
})

test('with every feature on, a new title changes one tab and nothing else', async ({ page }) => {
  const changed = await page.evaluate(async () => {
    const stacks = Array.from({ length: 30 }, (_, i) => stack(`s${i}`, panel(`a${i}`), panel(`b${i}`)))
    mountAll({ root: row(...stacks) }, {
      features: [dom.edges(), dom.floating(), dom.contextMenu(), dom.keyboard(), dom.announcer(), dom.tabGroups(), dom.tabList(), dom.pinnedTabs(), dom.accordion(),
        dom.doubleClicks(), dom.crossSplitters(), dom.compass(), dom.tabIcons(() => null), dom.renameTabs(), dom.emptyState(() => {}), dom.addButton(() => {})],
    })
    await new Promise((done) => setTimeout(done, 100))
    const records: MutationRecord[] = []
    const observer = new MutationObserver((list) => records.push(...list))
    observer.observe(renderer.getRootElement(), { subtree: true, childList: true, attributes: true, characterData: true })
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'a7', title: 'New' })
    engine.flush()
    await new Promise((done) => setTimeout(done, 50))
    records.push(...observer.takeRecords())
    return records.map((r) => (r.target as Element).closest?.('.dk-tab')?.getAttribute('data-tab-panel') ?? r.target.nodeName)
  })
  expect(new Set(changed)).toEqual(new Set(['a7']))
})
