import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, layout, tab, test } from './helpers'

declare const popout: any, child: any, engine: any

/** Pops out a node and waits until its window shows it. */
async function pop(page: Page, nodeId: string, panelId = nodeId): Promise<Page> {
  const opened = page.waitForEvent('popup')
  await page.evaluate((id) => { popout.open(id) }, nodeId)
  const window = await opened
  await expect(window.getByText(`Content of ${panelId}`)).toBeVisible()
  // Not before the main window has let go of it.
  await expect.poll(() => page.evaluate((id) => engine.findNode(id) === undefined, nodeId)).toBe(true)
  return window
}

/** The panels that exist right now, in all windows, one entry for each time. "?" is a window that
 * is open but does not answer. One that closes while it is asked has no panels any more. */
async function panels(page: Page): Promise<string> {
  const ids = await Promise.all(page.context().pages().map((p) =>
    p.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-panel-id]')].map((el) => el.dataset.panelId!)).catch(() => (p.isClosed() ? [] : ['?']))))
  return ids.flat().sort().join()
}

/** The layout with its sizes. Leaves out what may differ after a panel was away: the active tab
 * and the ids of rows and columns. */
function shape(page: Page, saved = false): Promise<string> {
  return page.evaluate((fromStorage) => {
    const show = (node: any): string => {
      if (node.type === 'panel') return node.id
      const children = node.children.map(show)
      if (node.type === 'stack') return `{${children}}`
      const tracks = node.sizes.map((s: any, i: number) =>
        (typeof s === 'number' ? { size: s, unit: node.units?.[i] ?? 'fr' } : { unit: 'fr', ...s }))
      const total = tracks.reduce((sum: number, t: any) => sum + (t.unit === 'fr' ? t.size : 0), 0)
      const size = (t: any) => (t.unit === 'fr' ? `${Math.round((t.size / total) * 100)}%` : `${t.size}${t.unit}`)
      return `${node.type}(${children.map((c: string, i: number) => `${c}:${size(tracks[i])}`)})`
    }
    const root = fromStorage ? JSON.parse(localStorage.getItem('layout')!).root : engine.getState().root
    return root ? show(root) : 'empty'
  }, saved)
}

const savedShape = (page: Page): Promise<string> => shape(page, true)
const ready = (page: Page): Promise<unknown> => page.waitForFunction(() => 'popout' in window)
const windows = (page: Page): Page[] => page.context().pages().filter((p) => p !== page)
/** As the user closes it, with its pagehide event. */
const close = (window: Page): Promise<void> => window.close({ runBeforeUnload: true })

/** The test pages under another address, with an extra header for the popped-out windows. */
async function withHeader(baseURL: string, header: Record<string, string>, run: (url: string) => Promise<void>): Promise<void> {
  const proxy = createServer((req, res) => {
    const { hostname, port } = new URL(baseURL)
    const forward = request({ hostname, port, path: req.url, headers: req.headers }, (answer) => {
      res.writeHead(answer.statusCode!, { ...answer.headers, ...(req.url!.includes('dk-popout=') ? header : {}) })
      answer.pipe(res)
    })
    forward.on('error', () => res.destroy())
    forward.end()
  })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  try {
    await run(`http://127.0.0.1:${(proxy.address() as AddressInfo).port}`)
  } finally {
    proxy.closeAllConnections()
    proxy.close()
  }
}

test('a panel moves into its own window and comes back when that is closed', async ({ page }) => {
  await page.goto('/popout')
  await expect(page.getByText('Content of b')).toBeVisible()

  const opened = page.waitForEvent('popup')
  await page.evaluate(() => { popout.open('b') })
  const child = await opened
  await expect(child.getByText('Content of b')).toBeVisible()
  await expect.poll(() => layout(page)).toBe('row({a*},{c*})')

  await child.close({ runBeforeUnload: true })
  await expect.poll(() => layout(page)).toBe('row({a*},{b*},{c*})')
})

test.describe('reload of the main window', () => {
  for (const delay of [0, 400]) {
    test(`persistInstanceId keeps the window open, app starts after ${delay} ms`, async ({ page }) => {
      await page.goto(`/popout?layout=split&persist&delay=${delay}`)
      await ready(page)
      const before = await shape(page)
      const b = await pop(page, 'b')
      await b.locator('input').fill('typed in the window')

      for (let i = 0; i < 2; i++) {
        await page.reload()
        await ready(page)
        await expect.poll(() => panels(page)).toBe('a,b,c')
        // Longer than a window has to answer. It must still be the owner of the panel.
        await page.waitForTimeout(3500)
        expect(b.isClosed()).toBe(false)
        expect(await layout(page)).toBe('row({a*},{c*})')
      }

      await close(b)
      await expect.poll(() => shape(page)).toBe(before)
      await expect(page.locator('[data-panel-id=b] input')).toHaveValue('typed in the window')
      await expect.poll(() => savedShape(page)).toBe(before)
    })

    test(`by default the window closes and the panel is back, app starts after ${delay} ms`, async ({ page }) => {
      await page.goto(`/popout?layout=split&delay=${delay}`)
      await ready(page)
      const before = await shape(page)
      const b = await pop(page, 'b')
      await b.locator('input').fill('typed in the window')
      // The user has to leave the window to reload the other one.
      await b.evaluate(() => window.dispatchEvent(new Event('blur')))

      await page.reload()
      await ready(page)
      await expect.poll(() => windows(page).length).toBe(0)
      expect(await shape(page)).toBe(before)
      await expect(page.locator('[data-panel-id=b] input')).toHaveValue('typed in the window')
    })
  }

  test('a window that was closed while the main window was loading does not take its panel along', async ({ page }) => {
    await page.goto('/popout?layout=split&persist&delay=800')
    await ready(page)
    const before = await shape(page)
    const b = await pop(page, 'b')
    await page.reload()
    await close(b)
    await ready(page)
    await expect.poll(() => shape(page), { timeout: 8000 }).toBe(before)
  })

  test('both windows reload at the same time', async ({ page }) => {
    await page.goto('/popout?layout=split&persist&delay=300')
    await ready(page)
    const before = await shape(page)
    const b = await pop(page, 'b')
    await Promise.all([page.reload(), b.reload()])
    await ready(page)
    await expect(b.getByText('Content of b')).toBeVisible()
    await page.waitForTimeout(3500)
    expect(await panels(page)).toBe('a,b,c')
    await close(b)
    await expect.poll(() => shape(page)).toBe(before)
  })
})

test('closing the main window leaves a complete layout behind and no orphaned window', async ({ page, context }) => {
  await page.goto('/popout?layout=split&persist&timeout=1500')
  const before = await shape(page)
  const b = await pop(page, 'b')
  const closed = b.waitForEvent('close')
  await close(page)
  await closed

  const next = await context.newPage()
  await next.goto('/popout?layout=split&persist')
  await ready(next)
  expect(await shape(next)).toBe(before)
})

test('a reload of the popped-out window gives it its panel back', async ({ page }) => {
  await page.goto('/popout?layout=split')
  const before = await shape(page)
  const b = await pop(page, 'b')
  for (let i = 0; i < 2; i++) {
    await b.locator('input').fill(`round ${i}`)
    await b.reload()
    await expect(b.locator('input')).toHaveValue(`round ${i}`)
    await expect.poll(() => panels(page)).toBe('a,b,c')
    expect(await layout(page)).toBe('row({a*},{c*})')
  }
  await close(b)
  await expect.poll(() => shape(page)).toBe(before)
  await expect(page.locator('[data-panel-id=b] input')).toHaveValue('round 1')
})

test('a duplicate of the main tab has its own complete layout and leaves the windows alone', async ({ page }) => {
  await page.goto('/popout?layout=split&persist')
  const before = await shape(page)
  const b = await pop(page, 'b')
  // Copies sessionStorage, like the browser's "duplicate tab".
  const opened = page.waitForEvent('popup')
  await page.evaluate(() => { window.open(location.href) })
  const copy = await opened
  await ready(copy)
  expect(await shape(copy)).toBe(before)

  await close(b)
  await expect.poll(() => shape(page)).toBe(before)
  await page.waitForTimeout(500)
  expect(await shape(copy)).toBe(before)
})

test('a duplicate of the popped-out window takes the panel over', async ({ page, context }) => {
  await page.goto('/popout?layout=split')
  const before = await shape(page)
  const b = await pop(page, 'b')
  const closed = b.waitForEvent('close')
  const copy = await context.newPage()
  await copy.goto(b.url())
  await closed
  await expect(copy.getByText('Content of b')).toBeVisible()
  expect(await panels(page)).toBe('a,b,c')
  await copy.close({ runBeforeUnload: true })
  await expect.poll(() => shape(page)).toBe(before)
})

test('when the browser blocks the window, the panel floats instead', async ({ page }) => {
  await page.goto('/popout')
  await page.evaluate(() => {
    const iframe = document.createElement('iframe')
    iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin')
    iframe.src = '/popout?layout=split'
    document.body.replaceChildren(iframe)
  })
  await expect.poll(() => page.frames().length).toBe(2)
  const frame = page.frames()[1]
  await frame.waitForFunction(() => 'popout' in window)
  expect(await frame.evaluate(() => popout.open('b'))).toBeNull()
  expect(await frame.evaluate(() => [engine.getState().floating.length, engine.findNode('b')?.id, popout.list()])).toEqual([1, 'b', []])
  expect(windows(page)).toHaveLength(0)
})

for (const mode of ['&persist', '']) {
  test(`any order of popping out, reloading and closing gives the same layout${mode && ', persistInstanceId'}`, async ({ page }) => {
    test.setTimeout(120_000)
    await page.goto(`/popout?layout=mixed${mode}&delay=50`)
    await ready(page)
    const before = await shape(page)
    const all = 'a,b,c,d,e,f,g'
    const open = new Map<string, Page>()
    // Fixed, so that a failure can be repeated.
    let seed = mode ? 7 : 11
    const random = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return Math.floor((seed / 2147483648) * n)
    }
    const steps: string[] = []
    for (let i = 0; i < 25; i++) {
      const id = all.split(',')[random(7)]
      const window = open.get(id)
      const step = !window ? 'pop' : ['close', 'reload', 'dock'][random(3)]
      if (random(6) === 0) {
        steps.push('reload main')
        await page.reload()
        await ready(page)
        if (!mode) open.clear()
      } else if (step === 'pop') {
        steps.push(`pop ${id}`)
        open.set(id, await pop(page, id))
      } else if (step === 'reload') {
        steps.push(`reload ${id}`)
        await window!.reload()
        await expect(window!.getByText(`Content of ${id}`)).toBeVisible()
      } else {
        steps.push(`${step} ${id}`)
        if (step === 'close') await close(window!)
        else await page.evaluate((nodeId) => popout.close(nodeId), id)
        open.delete(id)
      }
      await expect.poll(() => panels(page), { message: steps.join(', ') }).toBe(all)
      expect(windows(page), steps.join(', ')).toHaveLength(open.size)
    }
    for (const window of open.values()) await close(window)
    await expect.poll(() => shape(page), { message: steps.join(', ') }).toBe(before)
    await expect.poll(() => savedShape(page)).toBe(before)
  })
}

test('Delete on the tab does not lose the panel, and the window has no close or maximize button', async ({ page, baseURL }) => {
  // Also with a strict policy. It blocks the styles of this test page too, not only <style> of the package.
  await withHeader(baseURL!, { 'content-security-policy': "style-src 'self'" }, async (url) => {
    await page.goto(`${url}/popout?layout=split`)
    const before = await shape(page)
    const b = await pop(page, 'b')
    await expect(b).toHaveTitle('b')
    await expect(b.getByRole('button')).toHaveCount(0)
    await tab(b, 'b').focus()
    await b.keyboard.press('Delete')
    await b.keyboard.press('Backspace')
    await expect(b.getByText('Content of b')).toBeVisible()
    await close(b)
    await expect.poll(() => shape(page)).toBe(before)
    await expect(page.locator('[data-tab-panel=b] .dk-tab__close')).toHaveCount(1)
  })
})

test('a panel that cannot be closed is moved, not duplicated', async ({ page }) => {
  await page.goto('/popout?layout=locked')
  const before = await shape(page)
  const b = await pop(page, 'b')
  expect(await panels(page)).toBe('a,b')
  await close(b)
  await expect.poll(() => shape(page)).toBe(before)
  await expect(page.locator('[data-tab-panel=b] .dk-tab__close')).toHaveCount(0)
})

test('events of the app reach every other window once', async ({ page }) => {
  await page.goto('/popout')
  const a = await pop(page, 'a')
  const b = await pop(page, 'b')
  for (const window of [page, a, b]) {
    await window.evaluate(() => {
      const side = 'popout' in globalThis ? popout : child
      Object.assign(globalThis, { got: [] as unknown[] })
      side.onBroadcast((event: string, data: unknown) => (globalThis as any).got.push([event, data]))
    })
  }
  const got = (window: Page): Promise<unknown> => window.evaluate(() => (globalThis as any).got)
  await page.evaluate(() => popout.broadcast('from main', 1))
  await a.evaluate(() => child.broadcast('from a', 2))
  await expect.poll(() => got(b)).toEqual([['from main', 1], ['from a', 2]])
  await page.waitForTimeout(200)
  expect(await got(page)).toEqual([['from a', 2]])
  expect(await got(a)).toEqual([['from main', 1]])
  expect(await got(b)).toHaveLength(2)
})

test('works in an iframe on another site', async ({ page, baseURL }) => {
  await page.goto('/popout')
  await page.evaluate((url) => {
    const iframe = document.createElement('iframe')
    iframe.src = url
    iframe.style.cssText = 'width: 800px; height: 600px'
    document.body.replaceChildren(iframe)
  }, new URL('/popout?layout=split&persist', baseURL!.replace('127.0.0.1', 'localhost')).href)
  await expect.poll(() => page.frames().length).toBe(2)
  const frame = page.frames()[1]
  await frame.waitForFunction(() => 'popout' in window)
  const opened = page.waitForEvent('popup')
  await frame.evaluate(() => { popout.open('b') })
  const b = await opened
  await expect(b.getByText('Content of b')).toBeVisible()
  await expect(frame.getByText('Content of b')).toHaveCount(0)

  await frame.evaluate(() => { location.reload() })
  await page.waitForTimeout(4500)
  expect(b.isClosed()).toBe(false)
  await expect(frame.getByText('Content of b')).toHaveCount(0)
  await close(b)
  await expect(frame.getByText('Content of b')).toBeVisible()
})

test('works when a Cross-Origin-Opener-Policy header cuts the window off', async ({ page, baseURL }) => {
  await withHeader(baseURL!, { 'cross-origin-opener-policy': 'same-origin' }, async (url) => {
    await page.goto(`${url}/popout?layout=split`)
    const before = await shape(page)
    const opened = page.context().waitForEvent('page')
    await page.evaluate(() => { (window as any).win = popout.open('b') })
    const b = await opened
    await expect(b.getByText('Content of b')).toBeVisible()
    await expect.poll(() => page.evaluate(() => (window as any).win.closed)).toBe(true)
    // The main window looks for closed windows every second.
    await page.waitForTimeout(3000)
    expect(await panels(page)).toBe('a,b,c')

    const closed = b.waitForEvent('close')
    await b.locator('input').fill('typed in the window')
    await page.evaluate(() => popout.close('b'))
    await closed
    // Chrome drops the last message of a window that has a process of its own. Then the main
    // window only notices after a while that nobody answers.
    await expect.poll(() => shape(page), { timeout: 10_000 }).toBe(before)
    await expect(page.locator('[data-panel-id=b] input')).toHaveValue('typed in the window')
  })
})

test('loadLayout keeps the window of a panel that it contains and closes the others', async ({ page }) => {
  await page.goto('/popout?layout=split')
  const before = await shape(page)
  const saved = await page.evaluate(() => engine.getState().root)
  const b = await pop(page, 'b')
  await page.evaluate((root) => engine.dispatch({ type: 'loadLayout', config: { root } }), saved)
  await expect.poll(() => layout(page)).toBe('row({a*},{c*})')
  expect(await panels(page)).toBe('a,b,c')

  const closed = b.waitForEvent('close')
  await page.evaluate(() => engine.dispatch({
    type: 'loadLayout',
    config: { root: { type: 'stack', id: 's', children: [{ type: 'panel', id: 'x', panelType: 'text' }] } },
  }))
  await closed
  await page.waitForTimeout(500)
  expect(await layout(page)).toBe('{x*}')
  expect(before).toContain('b')
})

test('an address with the parameters of a window that no main window knows shows a notice', async ({ page }) => {
  await page.goto('/popout?dk-popout=gone&dk-node=b&timeout=300')
  await expect(page.getByText('no longer connected to its main window')).toBeVisible()
  await page.getByRole('link', { name: 'Open the full layout' }).click()
  await expect(page.getByText('Content of a')).toBeVisible()
})

test('a window opens where the last one of the same panel was', async ({ page }) => {
  await page.goto('/popout')
  const b = await pop(page, 'b')
  await b.evaluate(() => { window.resizeTo(500, 400) })
  await expect.poll(() => b.evaluate(() => window.outerWidth)).toBe(500)
  const size = await b.evaluate(() => [window.innerWidth, window.innerHeight])
  await close(b)
  await expect.poll(() => layout(page)).toBe('row({a*},{b*},{c*})')
  const again = await pop(page, 'b')
  expect(await again.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual(size)
})

test('a window takes over the theme, and follows when it is switched', async ({ page }) => {
  await page.goto('/popout')
  await ready(page)
  await page.evaluate(() => popout.renderer.getRootElement().classList.add('dk-theme-light'))
  const b = await pop(page, 'b')
  const classes = () => b.evaluate(() => document.querySelector('.dk-root')!.className)
  await expect.poll(classes).toContain('dk-theme-light')
  await page.evaluate(() => {
    const root = popout.renderer.getRootElement()
    root.classList.remove('dk-theme-light')
    root.style.setProperty('--dk-color-surface', 'rgb(1, 2, 3)')
  })
  await expect.poll(classes).not.toContain('dk-theme-light')
  await expect(b.locator('.dk-content').first()).toHaveCSS('background-color', 'rgb(1, 2, 3)')
})

test('a panel out of a floating window and one out of an area at the rim go back there', async ({ page }) => {
  await page.goto('/popout')
  await ready(page)
  await page.evaluate(() => {
    engine.dispatch({ type: 'floatNode', nodeId: 'b', bounds: { x: 50, y: 60, width: 300, height: 200 } })
    engine.dispatch({ type: 'moveToEdge', nodeId: 'c', edge: 'left' })
    engine.flush()
  })
  const b = await pop(page, 'b')
  const c = await pop(page, 'c')
  await expect.poll(() => panels(page)).toBe('a,b,c')
  // Each window shows only its own panel, and the saved layout is complete.
  expect(await b.evaluate(() => document.querySelectorAll('.dk-stack').length)).toBe(1)
  expect(await page.evaluate(() => { const { floating, edges, popouts } = popout.serialize(); return [floating.length, Object.keys(edges).join(), popouts.length] })).toEqual([1, 'left', 2])
  await close(b)
  await close(c)
  await expect.poll(() => page.evaluate(() => {
    const { floating, edges } = engine.getState()
    return [floating[0]?.x, floating[0]?.width, edges.left?.stack.children[0]?.id]
  })).toEqual([50, 300, 'c'])
})

test('a saved layout names its windows and opens them again', async ({ page }) => {
  await page.goto('/popout')
  await ready(page)
  const b = await pop(page, 'b')
  const saved = await page.evaluate(() => popout.serialize())
  await close(b)
  await expect.poll(() => layout(page)).toContain('b')
  const opened = page.waitForEvent('popup')
  expect(await page.evaluate((config) => { engine.dispatch({ type: 'loadLayout', config }); engine.flush(); return popout.restore(config) }, saved)).toEqual([])
  await expect((await opened).getByText('Content of b')).toBeVisible()
})

/** The panels of each window, the main one first. */
const where = async (page: Page): Promise<string> => {
  const show = (p: Page) => p.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-panel-id]')].map((el) => el.dataset.panelId!).sort().join('')).catch(() => '')
  return [await show(page), ...(await Promise.all(windows(page).map(show))).filter(Boolean).sort()].join(' | ')
}

test('panels move between windows, and a window closes with its last one', async ({ page }) => {
  await page.goto('/popout?layout=mixed')
  await ready(page)
  await pop(page, 'd')
  await pop(page, 'g')
  await expect.poll(() => where(page)).toBe('abcef | d | g')
  // From here into a window, keeping its state.
  await page.evaluate(() => { engine.dispatch({ type: 'setPanelState', nodeId: 'a', state: { text: 'kept' } }); popout.move('a', 'd') })
  await expect.poll(() => where(page)).toBe('bcef | ad | g')
  const other = windows(page).find((w) => w.url().includes('dk-node=d'))!
  await expect(other.locator('[data-panel-id="a"] input')).toHaveValue('kept')
  // From one window to another, asked for here and there.
  await page.evaluate(() => popout.move('a', 'g'))
  await expect.poll(() => where(page)).toBe('bcef | ag | d')
  await expect.poll(() => other.evaluate(() => child.windows().map((w: any) => w.nodeId + ':' + w.title).join())).toBe('null:,g:a')
  await other.evaluate(() => child.move('d', 'g'))
  await expect.poll(() => where(page)).toBe('bcef | adg')
  await expect.poll(() => windows(page).length).toBe(1)
  // What is saved is complete, with nothing twice.
  expect(await page.evaluate(() => JSON.stringify(popout.serialize().root).match(/"id":"[a-g]"/g)!.sort().join())).toBe([...'abcdefg'].map((c) => `"id":"${c}"`).join())
  // The panel the window was opened for leaves it, and gets a window of its own again.
  const last = windows(page)[0]
  await last.evaluate(() => child.move('g', null))
  await expect.poll(() => where(page)).toBe('bcefg | ad')
  await pop(page, 'g')
  await expect.poll(() => where(page)).toBe('bcef | ad | g')
  await close(last)
  await expect.poll(() => where(page)).toBe('abcdef | g')
  await close(windows(page)[0])
  await expect.poll(() => where(page)).toBe('abcdefg')
})

test('a panel sent to a window that closes at the same moment is not lost', async ({ page }) => {
  await page.goto('/popout')
  await ready(page)
  const window = await pop(page, 'b')
  await page.evaluate(() => { popout.move('a', 'b'); popout.close('b') })
  await expect.poll(() => window.isClosed()).toBe(true)
  await expect.poll(() => where(page)).toBe('abc')
})

test('moved panels stay in their windows when the main window reloads', async ({ page }) => {
  await page.goto('/popout?persist&layout=mixed')
  await ready(page)
  await pop(page, 'd')
  await page.evaluate(() => popout.move('a', 'd'))
  await expect.poll(() => where(page)).toBe('bcefg | ad')
  await windows(page)[0].evaluate(() => child.move('d', null))
  await expect.poll(() => where(page)).toBe('bcdefg | a')
  await page.reload()
  await ready(page)
  await expect.poll(() => where(page)).toBe('bcdefg | a')
  await close(windows(page)[0])
  await expect.poll(() => where(page)).toBe('abcdefg')
})

test('a rule that keeps a panel in the layout closes the window and says so', async ({ page }) => {
  await page.goto('/popout')
  await ready(page)
  await page.evaluate(() => engine.intercept((c: any) => c.type !== 'detachNode'))
  await page.evaluate(() => { popout.open('b') })
  await expect.poll(() => page.evaluate(() => (globalThis as any).popoutErrors)).toEqual([['b', 'refused']])
  await expect.poll(() => windows(page).length).toBe(0)
  await expect.poll(() => where(page)).toBe('abc')
})

test('a window gets all its panels again when it is reloaded', async ({ page }) => {
  await page.goto('/popout?layout=mixed')
  await ready(page)
  const window = await pop(page, 'd')
  await page.evaluate(() => popout.move('a', 'd'))
  await expect.poll(() => where(page)).toBe('bcefg | ad')
  await window.reload()
  await expect.poll(() => where(page)).toBe('bcefg | ad')
  await expect.poll(() => window.evaluate(() => child.windows().length)).toBe(1)
  await close(window)
  await expect.poll(() => where(page)).toBe('abcdefg')
})

test('a layout loaded after a panel has left its window contains every panel once', async ({ page }) => {
  await page.goto('/popout?layout=mixed')
  await ready(page)
  await page.evaluate(() => { (globalThis as any).saved = popout.serialize() })
  const window = await pop(page, 'stack-a', 'a')
  await window.evaluate(() => child.move('b', null))
  await expect.poll(() => where(page)).toBe('bdefg | ac')
  await page.evaluate(() => { engine.dispatch({ type: 'loadLayout', config: (globalThis as any).saved }) })
  await page.waitForTimeout(300)
  await expect.poll(() => where(page)).toBe('bdefg | ac')
})

test('a panel that the main window does not take stays in its own', async ({ page }) => {
  await page.goto('/popout')
  await ready(page)
  const window = await pop(page, 'b')
  await page.evaluate(() => { (globalThis as any).free = engine.intercept((c: any) => c.type !== 'insertNode') })
  await window.evaluate(() => child.move('b', null))
  await page.waitForTimeout(500)
  await expect.poll(() => where(page)).toBe('ac | b')
  await page.evaluate(() => (globalThis as any).free())
  await close(window)
  await expect.poll(() => where(page)).toBe('abc')
})
