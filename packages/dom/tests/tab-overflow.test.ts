import { expect, it } from 'vitest'
import { createDomRenderer } from '../src/renderer'
import { createLayoutEngine } from '@dockista/core'

it('tabs that do not fit can be scrolled, and none is left out', () => {
  const children = Array.from({ length: 15 }, (_, i) => ({ type: 'panel' as const, id: `c${i}`, panelType: 'x' }))
  const container = document.createElement('div')
  const renderer = createDomRenderer()
  renderer.mount(container, createLayoutEngine({ root: { type: 'stack', id: 's1', children } }))
  const strip = container.querySelector('.dk-tabs')!
  expect(strip.classList.contains('dk-tabs--scroll')).toBe(true)
  expect(strip.children).toHaveLength(15)
  renderer.unmount()
})
