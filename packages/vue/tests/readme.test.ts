import { afterEach, expect, it } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import type { App as VueApp } from 'vue'
import App from 'readme:App.vue'
import Symbol from 'readme:Symbol.vue'
import { Dockista } from '../src'

let app: VueApp

async function mount(root: Parameters<typeof createApp>[0]): Promise<HTMLElement> {
  const host = document.createElement('div')
  app = createApp(root)
  app.mount(host)
  await nextTick()
  return host
}
afterEach(() => app.unmount())

it('the quick start shows its panels', async () => {
  const host = await mount(App)
  expect(host.textContent).toContain('Chart for BTC')
  expect(host.textContent).toContain('No open orders')
  expect((host.firstElementChild as HTMLElement).style.height).toBe('100vh')
})

it('the example panel changes its state', async () => {
  const root = { type: 'panel', panelType: 'symbol', title: 'Symbol', panelState: { symbol: 'BTC' } } as const
  const host = await mount({ render: () => h(Dockista, { defaultLayout: { root }, panels: { symbol: Symbol } }) })
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'BTC')!
  button.click()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(button.textContent).toBe('ETH')
})
