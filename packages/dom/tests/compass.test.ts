import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig, LayoutEngine, StackNodeConfig } from '@dockista/core'
import { compass } from '../src/compass'
import type { CompassOptions } from '../src/compass'
import { createDragSystem } from '../src/drag-system'
import { dropRules } from '../src/drop-rules'
import type { Drop, FeatureContext, FeatureInstance } from '../src/feature'
import css from '../src/compass.css?raw'

const stack = (id: string, panels: string[], more: Partial<StackNodeConfig> = {}): StackNodeConfig => ({
  type: 'stack', id, children: panels.map((p) => ({ type: 'panel', id: p, panelType: 'x' })), ...more,
})
const row = (...children: StackNodeConfig[]): LayoutConfig => ({ root: { type: 'row', id: 'row', children } })

let root: HTMLElement
let engine: LayoutEngine
let feature: FeatureInstance
let context: FeatureContext
/** What lies under the pointer. */
let under: Element | null = null

const add = (parent: Element, className: string, x: number, y: number, width: number, height: number, id = ''): HTMLElement => {
  const el = document.createElement('div')
  el.className = className
  el.dataset.nodeId = id
  el.getBoundingClientRect = () => new DOMRect(x, y, width, height)
  parent.append(el)
  return el
}

/** Two stacks of 400 x 300 side by side, `s1` and `s2`, and what else the test adds. */
function start(config: LayoutConfig = row(stack('s1', ['a', 'c']), stack('s2', ['b'])), options?: CompassOptions): void {
  root = add(document.body, 'dk-root', 0, 0, 800, 300)
  const tree = add(root, 'dk-row', 0, 0, 800, 300, 'row')
  for (const [i, id] of ['s1', 's2'].entries()) add(add(tree, 'dk-stack', i * 400, 0, 400, 300, id), 'dk-content', i * 400, 32, 400, 268)
  engine = createLayoutEngine(config)
  context = {
    root, engine, renderTree() {}, removeLater() {}, requestClose() {}, text: (_key, fallback) => fallback,
    dropTargetAt: () => null, showPreview() {},
  } as Partial<FeatureContext> as FeatureContext
  feature = compass(options)(context)
  document.elementFromPoint = () => under
}
const el = (id: string) => [...root.querySelectorAll<HTMLElement>('.dk-stack')].find((s) => s.dataset.nodeId === id)!
const drag = (nodeId: string | null, target: Element | null, x = 200, y = 150, shiftKey = false) => {
  under = target
  return feature.drop!({ nodeId, x, y, event: new PointerEvent('pointermove', { shiftKey }) })
}
/** The fields that show, for example `left` of the cross and `rim-left`. */
const shown = () => [...root.querySelectorAll<HTMLElement>('.dk-compass:not([hidden]) > :not([hidden])')]
  .map((f) => (f.parentElement!.className.includes('rim') ? 'rim-' : '') + /field--(\w+)/.exec(f.className)![1])
const cross = () => shown().filter((name) => !name.startsWith('rim'))
const field = (name: string, kind = 'cross') => root.querySelector<HTMLElement>(`.dk-compass--${kind} > .dk-compass__field--${name}`)!
const RIM = ['rim-left', 'rim-right', 'rim-top', 'rim-bottom']
const ALL = ['left', 'right', 'top', 'bottom', 'middle']

afterEach(() => {
  feature.destroy()
  engine.destroy()
  document.body.replaceChildren()
  under = null
})

/** What the drag system does with the place a field stands for. */
const land = (drop: Drop, sourceId: string) => engine.dispatch({ type: 'moveNode', sourceId, ...drop.target! })

describe('compass', () => {
  it('shows a cross in the stack under the pointer and docks only on its fields', () => {
    start()
    expect(shown()).toEqual([])
    expect(drag('a', el('s2').firstElementChild, 600, 150)).toBeNull()
    expect(shown()).toEqual([...ALL, ...RIM])
    expect([...root.querySelectorAll('.dk-compass')].every((c) => c.getAttribute('aria-hidden') === 'true')).toBe(true)
    // The middle of the stack.
    expect([field('left').parentElement!.style.left, field('left').parentElement!.style.top]).toEqual(['600px', '150px'])

    const drop = drag('a', field('right'), 640, 150)!
    expect(drop.preview).toEqual({ x: 600, y: 0, width: 200, height: 300 })
    expect(root.querySelectorAll('.dk-compass__field--active')).toHaveLength(1)
    land(drop, 'a')
    expect(engine.getState().root).toMatchObject({ children: [{ id: 's1' }, { id: 's2' }, { children: [{ id: 'a' }] }] })
    land(drag('a', field('middle'), 600, 150)!, 'a')
    expect(engine.getState().root).toMatchObject({ children: [{ id: 's1' }, { id: 's2', children: [{ id: 'b' }, { id: 'a' }] }] })

    feature.dragEnd!()
    expect(shown()).toEqual([])
  })

  it('takes a field that comes up right below the pointer, and is gone outside the layout', () => {
    start()
    document.elementFromPoint = () => (field('middle').parentElement!.hidden ? el('s2') : field('middle'))
    expect(drag('a', null, 600, 150)).toMatchObject({ target: { targetId: 's2', position: 'tab' } })
    const move = (x: number) => document.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: 150 }))
    move(800)
    expect(cross()).toEqual(ALL)
    move(801)
    expect(shown()).toEqual([])
  })

  it('docks beside the whole layout with a third of the space', () => {
    start()
    drag('a', el('s1'))
    const drop = drag('a', field('right', 'rim'), 780, 150)!
    expect(drop.preview).toEqual({ x: 800 - 800 / 3, y: 0, width: 800 / 3, height: 300 })
    land(drop, 'a')
    const { root: tree } = engine.getState()
    if (tree?.type !== 'row') throw new Error('no row')
    expect(tree.children).toHaveLength(3)
    expect(tree.sizes[2] / tree.sizes.reduce((a, b) => a + b)).toBeCloseTo(1 / 3)
  })

  it('shows only what is allowed', () => {
    start({
      ...row(stack('s1', ['a'], { locked: true }), stack('s2', ['b'], { locked: 'no-drop' })),
      edges: { left: { stack: stack('e', ['x']) }, right: { stack: stack('f', ['y'], { locked: true }) } },
    })
    drag('b', el('s1'))
    expect(cross()).toEqual(['left', 'right', 'top', 'bottom'])
    drag('a', el('s2'))
    expect(cross()).toEqual([])
    drag('a', add(root, 'dk-stack', 0, 0, 100, 300, 'e'))
    expect(cross()).toEqual(['middle'])
    drag('a', add(root, 'dk-stack', 700, 0, 100, 300, 'f'))
    expect(cross()).toEqual([])
    // Its own stack, with nothing else in it.
    drag('a', el('s1'))
    expect(cross()).toEqual([])
    engine.dispatch({ type: 'maximize', nodeId: 's1' })
    drag('b', el('s1'))
    expect(shown()).toEqual(['left', 'right', 'top', 'bottom'])
  })

  it('leaves the tabs, the rim, an empty layout and Shift to the others', () => {
    start()
    const header = add(el('s2'), 'dk-header', 400, 0, 400, 32)
    expect(drag('a', header, 600, 20)).toBeUndefined()
    expect(cross()).toEqual(ALL)
    expect(drag('a', el('s1'), 10, 150)).toBeUndefined()
    expect(drag('a', el('s1'), 11, 150)).toBeNull()
    expect(drag('a', el('s1'), 200, 150, true)).toBeUndefined()
    engine.dispatch({ type: 'loadLayout', config: { root: null } })
    expect(drag(null, root)).toBeUndefined()
    feature.destroy()
    expect(root.querySelector('.dk-compass')).toBeNull()

    start(undefined, { float: false })
    expect(drag('a', el('s1'), 200, 150, true)).toBeNull()
  })

  it('takes a layout inside a panel for a part of this panel', () => {
    start()
    const inner = add(el('s2').firstElementChild!, 'dk-root', 400, 32, 400, 268)
    const header = add(add(inner, 'dk-stack', 400, 32, 400, 268, 's1'), 'dk-header', 400, 32, 400, 32)
    expect(drag('c', header, 600, 40)).toBeNull()
    land(drag('c', field('left'), 560, 150)!, 'c')
    expect(engine.getState().root).toMatchObject({ children: [{ id: 's1' }, { children: [{ id: 'c' }] }, { id: 's2' }] })
  })

  it('docks where the arrow points from right to left, too', () => {
    start()
    root.dir = 'rtl'
    drag('a', el('s2'), 600, 150)
    const drop = drag('a', field('left'), 560, 150)!
    expect(drop.preview).toMatchObject({ x: 400, width: 200 })
    land(drop, 'a')
    // What comes later in the row is further to the left.
    expect(engine.getState().root).toMatchObject({ children: [{ id: 's1' }, { id: 's2' }, { children: [{ id: 'a' }] }] })
    expect(css).toMatch(/\.dk-compass \{[^}]*direction: ltr/)
  })

  it('works inside a shadow root', () => {
    start()
    const shadow = document.createElement('div')
    document.body.append(shadow)
    const scope = shadow.attachShadow({ mode: 'open' })
    scope.append(root)
    document.elementFromPoint = () => shadow
    Object.assign(scope, { elementFromPoint: () => under })
    drag('a', el('s2'), 600, 150)
    expect(cross()).toEqual(ALL)
  })

  it('follows the rules of the application in the drag system', () => {
    start()
    const rules = dropRules({ resolveDrop: (target) => (target.position === 'left' ? null : undefined) })(context)
    const system = createDragSystem(root, engine, () => {}, () => {}, { drop: feature.drop, adjustDrop: rules.adjustDrop })
    const tab = add(root, 'dk-tab', 0, 0, 0, 0)
    system.attach(tab, 'a')
    const dispatch = vi.spyOn(engine, 'dispatch')
    const dropOn = (name: string): void => {
      const pointer = (target: EventTarget, type: string, x: number) =>
        target.dispatchEvent(new PointerEvent(type, { bubbles: true, buttons: 1, clientX: x, clientY: 150 }))
      drag('a', el('s2'), 600, 150)
      pointer(tab, 'pointerdown', 100)
      under = field(name)
      pointer(document, 'pointermove', 600)
      pointer(document, 'pointerup', 600)
    }
    dropOn('left')
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'moveNode' }))
    dropOn('top')
    expect(dispatch).toHaveBeenCalledWith({ type: 'moveNode', sourceId: 'a', targetId: 's2', position: 'top' })
    system.destroy()
  })
})
