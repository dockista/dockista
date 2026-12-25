import type { Page } from '@playwright/test'
import { expect, layout } from './helpers'

/** Moves panel a of a framework page into a window and back, with text typed on both sides. */
export async function popOutAndBack(page: Page, inWindow?: (window: Page) => Promise<void>): Promise<void> {
  await page.getByLabel('Input a').fill('typed before')
  const opened = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'Pop out' }).first().click()
  const window = await opened

  const input = window.getByLabel('Input a')
  await expect(input).toHaveValue('typed before')
  await expect.poll(() => layout(page)).toBe('row({b*},{c*})')
  await expect(page.getByText('Content of a')).toHaveCount(0)
  // Nothing of the application but the panel.
  await expect(window.getByText('Toolbar')).toBeHidden()
  const height = await window.evaluate(() => innerHeight)
  expect(await window.locator('.dk-root').boundingBox()).toMatchObject({ x: 0, y: 0, height })
  await inWindow?.(window)

  await input.fill('typed in the window')
  await window.close({ runBeforeUnload: true })
  await expect.poll(() => layout(page)).toBe('row({a*,b},{c*})')
  await expect(page.getByLabel('Input a')).toHaveValue('typed in the window')
}
