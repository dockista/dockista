import { expect, test } from './helpers'

declare const engine: any, mount: any, stack: any, panel: any

// Playwright keeps its pages visible, even in a minimized window. An iframe from another site
// below the fold is the case in which a real browser stops frames here as well.
test('listeners are called although the browser delivers no animation frames', async ({ page, baseURL }) => {
  await page.goto('/dom')
  await page.evaluate((url) => {
    const iframe = document.createElement('iframe')
    iframe.src = url
    iframe.style.marginTop = '5000px'
    document.body.append(iframe)
  }, new URL('/dom', baseURL!.replace('127.0.0.1', 'localhost')).href)
  await expect.poll(() => page.frames().length).toBe(2)
  const frame = page.frames()[1]
  await frame.waitForFunction(() => 'mount' in window, undefined, { polling: 50 })

  const result = await frame.evaluate(async () => {
    mount(stack('s1', panel('a')))
    let frames = 0
    let commands = 0
    requestAnimationFrame(() => frames++)
    engine.subscribe((_: unknown, batch: unknown[]) => { commands += batch.length })
    engine.dispatch({ type: 'setPanelTitle', nodeId: 'a', title: 'new' })
    await new Promise((resolve) => setTimeout(resolve, 1000))
    return { frames, commands }
  })
  expect(result).toEqual({ frames: 0, commands: 1 })
})
