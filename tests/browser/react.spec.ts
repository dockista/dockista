import { drag, expect, layout, node, tab, test } from './helpers'
import { popOutAndBack } from './pop-out-and-back'

test.beforeEach(({ page }) => page.goto('/react'))

test('panels are components and follow a dragged tab', async ({ page }) => {
  await expect(page.getByText('Content of c')).toBeVisible()
  await drag(page, tab(page, 'a'), node(page, 's2'))
  await expect.poll(() => layout(page)).toBe('row({b*},{c,a*})')
  await expect(page.getByText('Content of a')).toBeVisible()
  await expect(page.getByText('Content of b')).toBeVisible()
})

test('a panel keeps its state and context in a window of its own', ({ page }) => popOutAndBack(page, async (window) => {
  await expect(window.getByText('My desk')).toBeVisible()
}))

test('the layout takes the height that the toolbar leaves', async ({ page }) => {
  await expect(page.getByText('Content of c')).toBeVisible()
  expect(await page.locator('.dk-root').boundingBox()).toEqual({ x: 0, y: 40, width: 1200, height: 760 })
})

test('typing in the middle of a text that is panel state', async ({ page }) => {
  const input = page.getByLabel('Input c')
  await input.fill('hello world')
  await input.press('Home')
  for (let i = 0; i < 5; i++) await input.press('ArrowRight')
  await input.pressSequentially('ABC', { delay: 60 })
  await expect(input).toHaveValue('helloABC world')
  // Several keys within one frame.
  await input.evaluate((el: HTMLInputElement) => {
    for (const key of 'xyz') {
      el.setRangeText(key, el.selectionStart!, el.selectionStart!, 'end')
      // React ignores an input event if its own setter has seen the value.
      const value = el.value
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
      el.dispatchEvent(new InputEvent('input', { bubbles: true }))
    }
  })
  await expect(input).toHaveValue('helloABCxyz world')
})

test('dragging a splitter renders no panel', async ({ page }) => {
  await expect(page.getByText('Content of c')).toBeVisible()
  await page.evaluate(() => { (window as any).renders.count = 0 })
  await drag(page, page.locator('.dk-splitter'), page.locator('.dk-root'), { x: 0.7, y: 0.5 })
  await expect.poll(() => page.evaluate(() => (window as any).engine.getState().root.sizes[0])).toBeGreaterThan(1.2)
  expect(await page.evaluate(() => (window as any).renders.count)).toBe(0)
})
