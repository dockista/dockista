import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { smartGuides } from '../src/smart-guides'
import type { SmartGuidesOptions } from '../src/smart-guides'

let root: HTMLElement
let layer: HTMLElement
const at = (left: number, top: number, width: number, height: number) => () => ({ left, top, width, height }) as DOMRect
beforeEach(() => {
  root = document.createElement('div')
  layer = document.createElement('div')
  layer.getBoundingClientRect = at(100, 100, 1000, 600)
  const splitter = document.createElement('div')
  splitter.className = 'dk-splitter'
  splitter.getBoundingClientRect = at(500, 100, 4, 600)
  root.append(splitter, layer)
  document.body.append(root)
})
afterEach(() => root.remove())

const begin = (options?: SmartGuidesOptions) => smartGuides(options)({
  group: {} as never, layer, area: { width: 1000, height: 600 }, others: [{ x: 700, y: 300, width: 200, height: 100 }], otherGroups: [],
})
const rect = (x: number, y: number) => ({ x, y, width: 120, height: 80 })
const event = (key?: string) => ({ getModifierState: (k: string) => k === key }) as PointerEvent
const shown = () => [...layer.querySelectorAll<HTMLElement>('.dk-guide')].filter((g) => !g.hidden).map((g) => g.className.slice(-1))

describe('smart guides', () => {
  it('snap to another window, draw the line, and remove it at the end', () => {
    const drag = begin()
    expect(drag.move(rect(705, 150), event())).toEqual(rect(700, 150))
    expect(shown()).toEqual(['x'])
    const line = layer.querySelector<HTMLElement>('.dk-guide--x')!
    expect([line.style.left, line.style.top, line.style.height]).toEqual(['700px', '150px', '250px'])
    drag.move(rect(400, 150), event())
    expect(shown()).toEqual([])
    drag.end!()
    expect(layer.childElementCount).toBe(0)
  })

  it('let go while the key is held', () => {
    const drag = begin()
    expect(drag.move(rect(705, 150), event('Alt'))).toEqual(rect(705, 150))
    expect(begin({ suspendKey: null }).move(rect(705, 150), event('Alt'))).toEqual(rect(700, 150))
  })

  it('can align with splitters and work without lines', () => {
    expect(begin().move(rect(396, 150), event())).toEqual(rect(396, 150))
    const drag = begin({ splitters: true, lines: false })
    expect(drag.move(rect(396, 150), event()).x).toBe(400)
    expect(shown()).toEqual([])
  })
})
