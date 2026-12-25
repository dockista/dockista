import { test as base, expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

export { expect }

/** Playwright's test, but an uncaught error on the page fails it. */
export const test = base.extend({
  page: async ({ page }, use) => {
    const errors: Error[] = []
    page.on('pageerror', (error) => errors.push(error))
    await use(page)
    expect(errors).toEqual([])
  },
})

/** Where an element is. An element that is just being replaced has no place for a moment. */
export async function bounds(element: Locator): Promise<NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>> {
  let found: Awaited<ReturnType<Locator['boundingBox']>> = null
  await expect.poll(async () => (found = await element.boundingBox())).not.toBeNull()
  return found!
}

/** The layout of the engine in `window.engine`, for example `row({a*,b},{c*})` with the active
 * tab of each stack marked. The page shows it by the time this returns. */
export function layout(page: Page): Promise<string> {
  return page.evaluate(() => {
    const show = (node: any): string => {
      if (!node) return 'empty'
      if (node.type === 'panel') return node.id
      if (node.type !== 'stack') return `${node.type}(${node.children.map(show).join()})`
      return `{${node.children.map((c: any, i: number) => c.id + (i === node.activeIndex ? '*' : '')).join()}}`
    }
    const { engine } = window as any
    engine.flush()
    return show(engine.getState().root)
  })
}

export const tab = (page: Page, panelId: string): Locator => page.locator(`[data-tab-panel="${panelId}"]`)
export const node = (page: Page, nodeId: string): Locator => page.locator(`[data-node-id="${nodeId}"]`)

/** Drags with the mouse from the left end of `source`, clear of a tab's close button, to a point
 * in `target` given as a share of its width and height. */
export async function drag(page: Page, source: Locator, target: Locator, at = { x: 0.5, y: 0.5 }): Promise<void> {
  const from = await bounds(source)
  const to = await bounds(target)
  await page.mouse.move(from.x + Math.min(10, from.width / 2), from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width * at.x, to.y + to.height * at.y, { steps: 10 })
  await page.mouse.up()
}
