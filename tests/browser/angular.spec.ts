import { bounds, drag, expect, layout, node, tab, test } from './helpers'
import { popOutAndBack } from './pop-out-and-back'

test.beforeEach(({ page }) => page.goto('/angular'))

test('panels are components and follow a dragged tab', async ({ page }) => {
  await expect(page.getByText('Content of c')).toBeVisible()
  await drag(page, tab(page, 'a'), node(page, 's2'))
  await expect.poll(() => layout(page)).toBe('row({b*},{c,a*})')
  await expect(page.getByText('Content of a')).toBeVisible()
  await expect(page.getByText('Content of b')).toBeVisible()
})

test('a panel keeps its state in a window of its own', ({ page }) => popOutAndBack(page))

test('host styles of a panel do not show an inactive tab or let the panel grow', async ({ page }) => {
  const a = page.locator('[data-panel-id=a]')
  await expect(a).toHaveCSS('display', 'flex')
  await expect(a).toHaveClass(/dk-content/)
  await expect(page.locator('[data-panel-id=b]')).toBeHidden()
  await a.evaluate((el) => { (el.appendChild(document.createElement('div')) as HTMLElement).style.cssText = 'flex: none; height: 2000px' })
  expect((await bounds(a)).height).toBeLessThan(700)
})

test('dragging a splitter runs no change detection, also after a command from the Angular zone', async ({ page }) => {
  await page.getByRole('button', { name: 'Add' }).click()
  await expect(page.getByText('Content of d')).toBeVisible()
  const splitter = page.locator('.dk-splitter').last()
  const box = (await bounds(splitter))
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  const before = await page.evaluate(() => (window as any).checks.count)
  await page.mouse.move(box.x + 100, box.y + 100, { steps: 30 })
  await page.evaluate(() => new Promise(requestAnimationFrame))
  expect(await page.evaluate(() => (window as any).checks.count)).toBe(before)
  expect((await bounds(splitter)).x).toBeGreaterThan(box.x + 50)
  await page.mouse.up()
})
