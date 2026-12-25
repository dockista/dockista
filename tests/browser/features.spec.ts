// The optional features in the real renderer and a real browser.
import type { Page } from '@playwright/test'
import { bounds, drag, expect, layout, node, tab, test } from './helpers'

declare const mountAll: any, mount: any, row: any, stack: any, panel: any, dom: any
declare const engine: any, layoutHistory: any, loads: any

test.beforeEach(({ page }) => page.goto('/dom'))

const setup = (page: Page) => page.evaluate(() => mountAll({
  root: row(stack('s1', panel('a'), panel('b'), panel('f', { panelType: 'frame' })), stack('s2', panel('c'))),
}))
const box = async (page: Page, selector: string) => {
  const b = (await bounds(page.locator(selector).first()))
  return [b.x, b.y, b.width, b.height].map(Math.round)
}
const floats = (page: Page) => page.evaluate(() => engine.getState().floating.map((g: any) => g.root.children.map((c: any) => c.id).join()))
const edgeTabs = (page: Page, name: string) => page.evaluate((n) => engine.getState().edges[n]?.stack.children.map((c: any) => c.id).join(), name)
/** Not in the middle: with a title of one letter that is the close button. */
const open = (page: Page, id: string) => tab(page, id).click({ position: { x: 8, y: 10 } })
const settle = (page: Page) =>
  page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

/** Drags to a point given in px from the top left of the layout, or from the right or bottom if negative. */
async function dragTo(page: Page, id: string, x: number, y: number, key?: string): Promise<void> {
  const from = (await bounds(tab(page, id)))
  await page.mouse.move(from.x + 10, from.y + from.height / 2)
  await page.mouse.down()
  if (key) await page.keyboard.down(key)
  await page.mouse.move(x < 0 ? 1200 + x : x, y < 0 ? 800 + y : y, { steps: 8 })
  await settle(page)
  await page.mouse.up()
  if (key) await page.keyboard.up(key)
  await settle(page)
}

test.describe('floating groups', () => {
  test('a tab floats with Shift, docks again by its tab, and its iframe is loaded only once', async ({ page }) => {
    await setup(page)
    await open(page, 'f')
    await expect.poll(() => page.evaluate(() => loads.f)).toBe(1)
    await dragTo(page, 'f', 200, 500, 'Shift')
    expect(await floats(page)).toEqual(['f'])
    expect(await box(page, '.dk-float')).toEqual([160, 487, 360, 240])
    await expect(page.locator('.dk-float iframe')).toBeVisible()
    await drag(page, tab(page, 'f'), node(page, 's2'))
    await expect.poll(() => layout(page)).toBe('row({a,b*},{c,f*})')
    await expect(page.locator('.dk-float')).toHaveCount(0)
    expect(await page.evaluate(() => loads.f)).toBe(1)
  })

  test('a window lies in front: drops on it do not reach the layout below', async ({ page }) => {
    await setup(page)
    await page.evaluate(() => { engine.dispatch({ type: 'floatNode', nodeId: 'c', bounds: { x: 100, y: 200, width: 400, height: 300 } }); engine.flush() })
    await drag(page, tab(page, 'a'), page.locator('.dk-float .dk-content'))
    await expect.poll(() => floats(page)).toEqual(['c,a'])
    expect(await layout(page)).toBe('row({b*,f})')
    await drag(page, tab(page, 'b'), page.locator('.dk-float .dk-content:visible'), { x: 0.95, y: 0.5 })
    await expect.poll(() => page.evaluate(() => engine.getState().floating[0].root.type)).toBe('row')
    await page.evaluate(() => { layoutHistory.undo(); layoutHistory.undo(); layoutHistory.undo() })
    await expect.poll(() => layout(page)).toContain('{a')
  })

  test('typing in a window survives moving it, and docking puts it back', async ({ page }) => {
    await setup(page)
    await dragTo(page, 'a', 700, 300, 'Shift')
    await page.getByLabel('Input of a').fill('hello')
    const bar = (await bounds(page.locator('.dk-float__bar')))
    await page.mouse.move(bar.x + 60, bar.y + 10)
    await page.mouse.down()
    await page.mouse.move(bar.x - 40, bar.y + 110, { steps: 5 })
    await page.mouse.up()
    expect(await box(page, '.dk-float')).toEqual([bar.x - 101, bar.y + 99, 360, 240].map(Math.round))
    await expect(page.getByLabel('Input of a')).toBeFocused()
    await page.getByRole('button', { name: 'Dock', exact: true }).click()
    await expect.poll(() => layout(page)).toBe('row({a*,b,f},{c*})')
    await expect(page.getByLabel('Input of a')).toHaveValue('hello')
  })
})

test.describe('edge areas', () => {
  test('a tab dropped at the very rim makes an area with tabs at the side, one further in splits the layout', async ({ page }) => {
    await setup(page)
    await dragTo(page, 'b', 3, 400)
    expect(await edgeTabs(page, 'left')).toBe('b')
    expect(await box(page, '.dk-edge--left')).toEqual([0, 0, 240, 800])
    expect((await box(page, '.dk-edge--left .dk-header')).slice(2)).toEqual([33, 800])
    const [, , width, height] = await box(page, '.dk-edge--left .dk-tab')
    expect(height).toBeGreaterThan(width)
    expect(await box(page, '.dk-root > .dk-row')).toEqual([240, 0, 960, 800])
    await dragTo(page, 'a', -16, 400)
    expect(await layout(page)).toBe('row({f*},{c*},{a*})')
    const [x] = await box(page, '[data-panel-id="a"]')
    expect(Math.abs(x - 880)).toBeLessThan(8)
  })

  test('auto-hide: the panel lies above the layout, takes input, and its iframe stays loaded', async ({ page }) => {
    await setup(page)
    await page.evaluate(() => {
      engine.dispatch({ type: 'moveToEdge', nodeId: 'f', edge: 'bottom', size: 200 })
      engine.dispatch({ type: 'moveToEdge', nodeId: 'b', edge: 'bottom' })
      engine.dispatch({ type: 'setEdge', edge: 'bottom', area: { collapsed: true, autoHide: true } })
      engine.flush()
    })
    const main = await box(page, '.dk-root > .dk-row')
    expect(main[3]).toBe(767)
    await open(page, 'b')
    await page.getByLabel('Input of b').fill('x')
    expect(await box(page, '.dk-root > .dk-row')).toEqual(main)
    await open(page, 'f')
    await expect(page.locator('.dk-edge iframe')).toBeVisible()
    await page.getByRole('button', { name: 'Keep open' }).click()
    await expect.poll(() => box(page, '.dk-root > .dk-row')).toEqual([0, 0, 1200, 600])
    await page.getByRole('button', { name: 'Keep open' }).click()
    await expect.poll(() => box(page, '.dk-root > .dk-row')).toEqual(main)
    await open(page, 'b')
    await page.mouse.click(300, 300)
    await expect(page.locator('.dk-edge--peek')).toHaveCount(0)
    expect(await page.evaluate(() => loads.f)).toBe(1)
  })
})

test('a whole group moves by the free part of its header, and a locked one takes no tabs', async ({ page }) => {
  await setup(page)
  await page.mouse.move(500, 16)
  await page.mouse.down()
  await page.mouse.move(900, 700, { steps: 8 })
  await page.mouse.up()
  await expect.poll(() => layout(page)).toBe('row(column({c*},{a*,b,f}))')
  await page.evaluate(() => { engine.dispatch({ type: 'updateStack', nodeId: 's2', patch: { locked: true } }); engine.flush() })
  await drag(page, tab(page, 'a'), node(page, 's2'))
  expect(await layout(page)).toBe('row(column({c*},{a*,b,f}))')
  await drag(page, tab(page, 'a'), node(page, 's2'), { x: 0.05, y: 0.5 })
  await expect.poll(() => layout(page)).toBe('row(column(row({a*},{c*}),{b*,f}))')
})

test('the tab menu opens by mouse and keyboard, and Float and Undo work', async ({ page }) => {
  await setup(page)
  await tab(page, 'b').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Float' }).click()
  await expect.poll(() => floats(page)).toEqual(['b'])
  await page.evaluate(() => layoutHistory.undo())
  await expect.poll(() => layout(page)).toBe('row({a*,b,f},{c*})')
  await tab(page, 'a').focus()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menu', { name: 'a' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Close', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(tab(page, 'a')).toBeFocused()
})

test('a panel is docked with the keyboard alone, and it is announced', async ({ page }) => {
  await setup(page)
  await open(page, 'a')
  await page.keyboard.press('Control+F7')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('.dk-move-hint')).toContainText('bottom of c')
  await expect.poll(() => box(page, '.dk-drop-indicator')).toEqual([602, 400, 598, 400])
  await page.keyboard.press('Enter')
  await expect.poll(() => layout(page)).toBe('row({b*,f},column({c*},{a*}))')
  await expect(tab(page, 'a')).toBeFocused()
  await expect(page.locator('[role="status"]').filter({ hasText: 'Moved a' })).toHaveCount(1)
  await page.keyboard.press('Control+Alt+ArrowLeft')
  await expect(tab(page, 'b')).toBeFocused()
})

test('without the features their panels are docked instead of lost', async ({ page }) => {
  const warnings: string[] = []
  page.on('console', (message) => { if (message.type() === 'warning') warnings.push(message.text()) })
  await page.evaluate(() => mountAll({
    root: row(stack('s1', panel('a'))),
    floating: [{ root: stack('w', panel('b')) }],
    edges: { bottom: { stack: stack('e', panel('c')) } },
  }, { features: [] }))
  await expect.poll(() => page.locator('.dk-stack .dk-tab').count()).toBe(3)
  expect(await page.evaluate(() => [engine.getState().floating.length, Object.keys(engine.getState().edges).length])).toEqual([0, 0])
  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toContain('features: [')
})

test('nothing moves, closes or resizes in a locked layout', async ({ page }) => {
  await setup(page)
  await page.evaluate(() => { engine.dispatch({ type: 'setSettings', settings: { locked: true } }); engine.flush() })
  await expect(page.locator('.dk-tab__close')).toHaveCount(0)
  await drag(page, tab(page, 'a'), node(page, 's2'))
  await drag(page, page.locator('.dk-splitter'), node(page, 's2'))
  expect(await layout(page)).toBe('row({a*,b,f},{c*})')
  expect(await page.evaluate(() => engine.getState().root.sizes)).toEqual([1, 1])
  await open(page, 'b')
  await expect.poll(() => layout(page)).toBe('row({a,b*,f},{c*})')
})
