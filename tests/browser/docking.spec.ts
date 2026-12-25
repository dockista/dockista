// Folding panes, joining windows, making room among tabs and dropping on splitters.
import type { Page } from '@playwright/test'
import { bounds, drag, expect, layout, node, tab, test } from './helpers'

declare const mountAll: any, row: any, stack: any, panel: any, dom: any, core: any, engine: any, renderer: any

test.beforeEach(({ page }) => page.goto('/dom'))
const box = async (page: Page, selector: string) => {
  const b = (await bounds(page.locator(selector).first()))
  return [b.x, b.y, b.width, b.height].map(Math.round)
}
const settle = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
const hidden = (page: Page, id: string) => page.evaluate((s) => engine.findNode(s).hidden === true, id)
const press = async (page: Page, x: number, y: number) => {
  await page.mouse.move(x, y)
  await page.mouse.down()
}

for (const dir of ['ltr', 'rtl'] as const) {
  test(`a pane with snap folds away at its splitter and is pulled out again (${dir})`, async ({ page }) => {
    await page.evaluate((d) => {
      document.documentElement.dir = d
      mountAll({ root: row({ ...stack('s1', panel('a', { minWidth: 200 })), snap: true }, stack('s2', panel('b')), { ...stack('s3', panel('c')), snap: true }) }, { features: [] })
    }, dir)
    const at = (x: number) => (dir === 'rtl' ? 1200 - x : x)
    const width = async (id: string) => (await box(page, `[data-node-id="${id}"]`))[2]
    await press(page, at(399), 400)
    await page.mouse.move(at(150), 400, { steps: 5 })
    await settle(page)
    expect([await hidden(page, 's1'), await width('s1')]).toEqual([false, 200])
    await page.mouse.move(at(60), 400, { steps: 3 })
    await settle(page)
    expect(await hidden(page, 's1')).toBe(true)
    await expect(node(page, 's1')).toBeHidden()
    // Back within the same drag.
    await page.mouse.move(at(300), 400, { steps: 5 })
    await settle(page)
    expect(await hidden(page, 's1')).toBe(false)
    expect(Math.abs((await width('s1')) - 300)).toBeLessThan(4)
    await page.mouse.move(at(20), 400, { steps: 5 })
    await page.mouse.up()
    expect(await hidden(page, 's1')).toBe(true)
    // The splitter stays at the rim and gets it out.
    await expect(page.locator('.dk-splitter').first()).toBeVisible()
    await press(page, at(2), 400)
    await page.mouse.move(at(260), 400, { steps: 8 })
    await page.mouse.up()
    expect(await hidden(page, 's1')).toBe(false)
    expect(Math.abs((await width('s1')) - 260)).toBeLessThan(5)
    // The last one goes to the other side.
    const last = (await bounds(page.locator('.dk-splitter').nth(1)))
    await press(page, last.x + 2, 400)
    await page.mouse.move(at(1195), 400, { steps: 8 })
    await settle(page)
    expect(await hidden(page, 's3')).toBe(true)
    await page.keyboard.press('Escape')
    await settle(page)
    expect(await hidden(page, 's3')).toBe(false)
    expect(Math.abs((await bounds(page.locator('.dk-splitter').nth(1))).x - last.x)).toBeLessThan(2)
    await page.mouse.up()
  })
}

test('a pane in the middle folds away with the keyboard as well', async ({ page }) => {
  await page.evaluate(() => mountAll({ root: row(stack('s1', panel('a')), { ...stack('s2', panel('b')), snap: true }, stack('s3', panel('c'))) }, { features: [] }))
  await page.locator('.dk-splitter').first().focus()
  await page.keyboard.press('End')
  await settle(page)
  expect([await hidden(page, 's2'), (await box(page, '[data-node-id="s2"]'))[2]]).toEqual([false, 32])
  await page.keyboard.press('ArrowRight')
  await settle(page)
  expect(await hidden(page, 's2')).toBe(true)
  await expect(page.locator('.dk-splitter').first()).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await settle(page)
  expect(await hidden(page, 's2')).toBe(false)
})

test('something dropped on a splitter goes between its neighbours without nesting', async ({ page }) => {
  await page.evaluate(() => mountAll({ root: row(stack('s1', panel('a')), stack('s2', panel('b')), stack('s3', panel('c'), panel('d'))) }, { features: [dom.splitterDrop()] }))
  const from = (await bounds(tab(page, 'd')))
  await press(page, from.x + 8, from.y + 10)
  await page.mouse.move(400, 500, { steps: 8 })
  // The preview glides to its place.
  await page.waitForTimeout(300)
  const [x, , width] = await box(page, '.dk-drop-indicator')
  await page.mouse.up()
  await expect.poll(() => layout(page)).toBe('row({a*},{d*},{b*},{c*})')
  const [landed, , landedWidth] = await box(page, '[data-panel-id="d"]')
  expect(Math.abs(landedWidth - width)).toBeLessThan(6)
  // It stays under the pointer.
  expect(landed < 400 && landed + landedWidth > 400).toBe(true)
  expect(Math.abs(landed - x)).toBeLessThan(160)
})

for (const dir of ['ltr', 'rtl'] as const) {
  test(`the other tabs make room where the dragged one will be (${dir})`, async ({ page }) => {
    await page.evaluate((d) => {
      document.documentElement.dir = d
      const wide = (id: string) => panel(id, { title: `Report ${id}` })
      mountAll({ root: row(stack('s1', wide('a'), wide('b'), wide('c')), stack('s2', wide('x'), wide('y'))) }, { features: [dom.smoothTabs()] })
    }, dir)
    const rest = await box(page, '[data-tab-panel="c"]')
    const a = (await bounds(tab(page, 'a')))
    const c = (await bounds(tab(page, 'c')))
    const far = dir === 'ltr' ? c.x + c.width - 5 : c.x + 5
    await press(page, a.x + a.width / 2, a.y + 10)
    await page.mouse.move(far, c.y + 12, { steps: 8 })
    await page.waitForTimeout(300)
    // c has moved to the start by the width of a, and the gap is where a goes.
    const moved = await box(page, '[data-tab-panel="c"]')
    expect(Math.abs(Math.abs(moved[0] - rest[0]) - a.width)).toBeLessThan(2)
    const gap = await box(page, '.dk-drop-indicator')
    // Resting does not change anything.
    await page.mouse.move(far, c.y + 14)
    await page.waitForTimeout(200)
    expect(await box(page, '.dk-drop-indicator')).toEqual(gap)
    await page.mouse.up()
    await expect.poll(() => layout(page)).toBe('row({b,c,a*},{x*,y})')
    const landed = await box(page, '[data-tab-panel="a"]')
    expect(Math.abs(landed[0] - gap[0])).toBeLessThan(3)
    // Into another strip, and cancelled: nothing stays behind.
    const x = (await bounds(tab(page, 'x')))
    await press(page, landed[0] + landed[2] / 2, landed[1] + 10)
    await page.mouse.move(x.x + x.width / 2 + (dir === 'ltr' ? -9 : 9), x.y + 12, { steps: 8 })
    await page.waitForTimeout(250)
    expect(Math.abs((await box(page, '[data-tab-panel="x"]'))[0] - x.x)).toBeGreaterThan(40)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect.poll(async () => (await box(page, '[data-tab-panel="x"]'))[0]).toBe(Math.round(x.x))
    expect(await page.locator('.dk-tab[style*="translate"]').count()).toBe(0)
  })
}

test('floating windows join when they are released beside each other or on the tabs', async ({ page }) => {
  const float = (id: string, x: number, y: number) => ({ id: `f${id}`, x, y, width: 300, height: 200, root: { type: 'stack', id: `s${id}`, children: [{ type: 'panel', id, panelType: 'text', title: id }] } })
  await page.evaluate((floating) => mountAll({ root: stack('main', panel('m')), floating }, { features: [dom.floating({ adjust: dom.smartGuides({ snapTogether: true }) })] }),
    [float('a', 100, 100), float('b', 600, 120), float('c', 100, 500)])
  const shape = () => page.evaluate(() => engine.getState().floating.map((g: any) => [g.root.type, g.root.children.map((c: any) => c.children?.map((p: any) => p.id).join('+') ?? c.id).join(), g.width]))
  const move = async (id: string, dx: number, dy: number, at?: [number, number]) => {
    const bar = (await bounds(page.locator(`[data-float-id="${id}"] .dk-float__bar`)))
    await press(page, bar.x + 40, bar.y + 12)
    if (at) await page.mouse.move(at[0], at[1], { steps: 8 })
    else await page.mouse.move(bar.x + 40 + dx, bar.y + 12 + dy, { steps: 8 })
    await settle(page)
  }
  // Near the right side of a: it snaps there, and the preview shows it.
  await move('fb', -197, 5)
  await expect(page.locator('.dk-floating-layer > .dk-drop-indicator')).toBeVisible()
  await page.mouse.up()
  await settle(page)
  expect(await shape()).toEqual([['stack', 'c', 300], ['row', 'a,b', 600]])
  expect((await box(page, '[data-node-id="sb"]'))[2]).toBeGreaterThan(290)
  // On the tabs of b.
  const target = (await bounds(tab(page, 'b')))
  await move('fc', 0, 0, [target.x + 100, target.y + 15])
  await page.mouse.up()
  await settle(page)
  expect(await shape()).toEqual([['row', 'a,b+c', 600]])
})

test('a tab changes its place with Ctrl+Shift+Arrow and keeps the focus', async ({ page }) => {
  await page.evaluate(() => mountAll({ root: row(stack('s1', panel('a'), panel('b'), panel('c')), stack('s2', panel('d'))) }, { features: [] }))
  await tab(page, 'a').focus()
  await page.keyboard.press('Control+Shift+ArrowRight')
  await page.keyboard.press('Control+Shift+ArrowRight')
  await expect.poll(() => layout(page)).toBe('row({b,c,a*},{d*})')
  await expect(tab(page, 'a')).toBeFocused()
  await page.keyboard.press('Control+Shift+ArrowRight')
  await page.keyboard.press('Control+Shift+ArrowLeft')
  await expect.poll(() => layout(page)).toBe('row({b,a*,c},{d*})')
})

test('a panel moves between a layout and one inside a panel, but not into itself', async ({ page }) => {
  await page.evaluate(() => {
    const config = { root: row(stack('s1', panel('a'), panel('b')), stack('s2', { ...panel('n'), panelType: 'nested' })) }
    engineOf('outer', config, document.getElementById('app')!)
    function engineOf(name: string, c: any, el: HTMLElement) {
      const e = core.createLayoutEngine(c)
      const r = dom.createDomRenderer({ dragGroup: 'g' })
      r.registerPanel('text', (p: HTMLElement, n: any) => { p.textContent = `Content of ${n.id}` })
      r.registerPanel('nested', (p: HTMLElement) => engineOf('inner', { root: { type: 'row', id: 'ir', children: [stack('i1', panel('x')), stack('i2', panel('y'))] } }, p))
      r.mount(el, e)
      Object.assign(window, { [name]: e })
    }
  })
  const show = (name: string) => page.evaluate((n) => {
    const s = (x: any): string => (x.type === 'panel' ? x.id : `${x.type}(${x.children.map(s)})`)
    return s((window as any)[n].getState().root)
  }, name)
  await drag(page, tab(page, 'a'), node(page, 'i2'))
  await expect.poll(() => show('inner')).toBe('row(stack(x),stack(y,a))')
  expect(await show('outer')).toBe('row(stack(b),stack(n))')
  await drag(page, tab(page, 'x'), node(page, 's1'))
  await expect.poll(() => show('outer')).toBe('row(stack(b,x),stack(n))')
  await drag(page, tab(page, 'n'), node(page, 'i2'))
  expect(await show('outer')).toBe('row(stack(b,x),stack(n))')
})

test('the drag image is the one of the application', async ({ page }) => {
  await page.evaluate(() => mountAll({ root: row(stack('s1', panel('a'), panel('b')), stack('s2', panel('c'))) }, {
    features: [], dragImage: (panels: any[]) => Object.assign(document.createElement('b'), { id: 'mine', textContent: panels.map((p) => p.id).join() }),
  }))
  const from = (await bounds(tab(page, 'a')))
  await press(page, from.x + 8, from.y + 10)
  await page.mouse.move(300, 300, { steps: 4 })
  await expect(page.locator('.dk-drag-proxy > #mine')).toHaveText('a')
  await page.mouse.up()
})

test('Escape brings back every pane that a drag has folded', async ({ page }) => {
  await page.evaluate(() => mountAll({ root: row({ ...stack('s1', panel('a')), snap: true, hidden: true }, { ...stack('s2', panel('b')), snap: true }) }, { features: [] }))
  await press(page, 2, 400)
  await page.mouse.move(400, 400, { steps: 5 })
  await settle(page)
  expect([await hidden(page, 's1'), await hidden(page, 's2')]).toEqual([false, false])
  await page.mouse.move(1198, 400, { steps: 5 })
  await settle(page)
  expect([await hidden(page, 's1'), await hidden(page, 's2')]).toEqual([false, true])
  await page.keyboard.press('Escape')
  await settle(page)
  expect([await hidden(page, 's1'), await hidden(page, 's2')]).toEqual([true, false])
  await page.mouse.up()
})

test('a pane in the middle that is pulled out takes its space from one side only', async ({ page }) => {
  await page.evaluate(() => mountAll({ root: row(stack('s1', panel('a')), { ...stack('s2', panel('b')), snap: true, hidden: true }, stack('s3', panel('c'))) }, { features: [] }))
  await expect(page.locator('.dk-splitter:visible')).toHaveCount(1)
  const third = await box(page, '[data-node-id="s3"]')
  const s = (await bounds(page.locator('.dk-splitter').first()))
  await press(page, s.x + 1, 400)
  await page.mouse.move(s.x - 99, 400, { steps: 6 })
  await settle(page)
  const now = (await bounds(page.locator('.dk-splitter').first()))
  expect(Math.abs(now.x - (s.x - 100))).toBeLessThan(5)
  expect(Math.abs((await box(page, '[data-node-id="s3"]'))[2] - third[2])).toBeLessThan(5)
  await page.mouse.up()
  await expect(page.locator('.dk-splitter:visible')).toHaveCount(2)
})

test('a click on a title bar joins nothing, and a rule can keep windows apart', async ({ page }) => {
  const float = (id: string, x: number) => ({ id: `f${id}`, x, y: 100, width: 300, height: 200, root: { type: 'stack', id: `s${id}`, children: [{ type: 'panel', id, panelType: 'text', title: id }] } })
  await page.evaluate((floating) => mountAll({ root: stack('main', panel('m')), floating }, { features: [dom.floating({ adjust: dom.smartGuides({ snapTogether: true }) })] }), [float('a', 100), float('b', 400)])
  const widths = () => page.evaluate(() => engine.getState().floating.map((g: any) => `${g.id}${g.width}`).sort().join())
  await page.locator('[data-float-id="fb"] .dk-float__bar').click({ position: { x: 60, y: 10 } })
  await settle(page)
  expect(await widths()).toBe('fa300,fb300')
  await page.evaluate(() => engine.intercept((c: any) => c.type !== 'moveNode'))
  const bar = (await bounds(page.locator('[data-float-id="fb"] .dk-float__bar')))
  await press(page, bar.x + 60, bar.y + 10)
  await page.mouse.move(bar.x + 64, bar.y + 40, { steps: 4 })
  await page.mouse.up()
  await settle(page)
  expect(await widths()).toBe('fa300,fb300')
})

test('tabs make room beside a tab group and beside pinned tabs that stick', async ({ page }) => {
  await page.evaluate(() => {
    const many = Array.from({ length: 14 }, (_, i) => panel(`p${i}`, { title: `Report ${i}` }))
    mountAll({ root: row(
      { ...stack('s1', panel('a'), panel('b', { groupId: 'g' }), panel('c', { groupId: 'g' }), panel('d')), groups: [{ id: 'g', title: 'Rates' }] },
      stack('s2', panel('pin', { pinned: true, title: 'Pinned' }), ...many),
    ) }, { features: [dom.tabGroups(), dom.pinnedTabs(), dom.smoothTabs()] })
    document.querySelector('[data-node-id="s2"] .dk-tabs')!.scrollLeft = 200
  })
  const a = (await bounds(tab(page, 'a')))
  const c = (await bounds(tab(page, 'c')))
  const chip = (await bounds(page.locator('.dk-tab-group')))
  const pinned = await box(page, '[data-tab-panel="pin"]')
  const p6 = (await bounds(tab(page, 'p6')))
  const p5 = (await bounds(tab(page, 'p5')))
  await press(page, a.x + 8, a.y + 10)
  await page.mouse.move(c.x + c.width - 4, c.y + 14, { steps: 8 })
  await page.waitForTimeout(250)
  expect(Math.abs((await bounds(page.locator('.dk-tab-group'))).x - (chip.x - a.width))).toBeLessThan(2)
  await page.mouse.move(p6.x + 5, p6.y + 14, { steps: 8 })
  await page.waitForTimeout(250)
  expect(await box(page, '[data-tab-panel="pin"]')).toEqual(pinned)
  expect(Math.abs((await bounds(tab(page, 'p5'))).x - p5.x)).toBeLessThan(2)
  expect(Math.abs((await bounds(tab(page, 'p6'))).x - (p6.x + a.width))).toBeLessThan(2)
  expect(Math.abs((await box(page, '.dk-drop-indicator'))[0] - p6.x)).toBeLessThan(3)
  await page.keyboard.press('Escape')
  await page.mouse.up()
})
