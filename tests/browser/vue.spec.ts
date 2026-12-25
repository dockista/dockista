import { drag, expect, layout, node, tab, test } from './helpers'
import { popOutAndBack } from './pop-out-and-back'

test.beforeEach(({ page }) => page.goto('/vue'))

test('panels are components and follow a dragged tab', async ({ page }) => {
  await expect(page.getByText('Content of c')).toBeVisible()
  await drag(page, tab(page, 'a'), node(page, 's2'))
  await expect.poll(() => layout(page)).toBe('row({b*},{c,a*})')
  await expect(page.getByText('Content of a')).toBeVisible()
  await expect(page.getByText('Content of b')).toBeVisible()
})

test('a panel keeps its state in a window of its own', ({ page }) => popOutAndBack(page))

test('the layout has the height from its style and leaves room for the slot', async ({ page }) => {
  await expect(page.getByText('Content of c')).toBeVisible()
  expect(await page.locator('.dk-root').boundingBox()).toEqual({ x: 0, y: 40, width: 1200, height: 760 })
})

test('v-show hides and shows the layout', async ({ page }) => {
  await expect(page.getByText('Content of c')).toBeVisible()
  await page.evaluate(() => { (window as any).visible.value = false })
  await expect(page.locator('.dk-root')).toBeHidden()
  await page.evaluate(() => { (window as any).visible.value = true })
  await expect(page.getByText('Content of c')).toBeVisible()
})
