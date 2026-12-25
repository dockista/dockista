import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutEngine, LayoutNodeConfig } from '@dockista/core'
import { createDragSystem } from '../src/drag-system'
import type { DragHooks, DragSystem } from '../src/drag-system'
import type { Drop } from '../src/feature'

const panel = (id: string) => ({ type: 'panel' as const, id, panelType: 'x', title: id.toUpperCase(), panelState: { from: id } })
const row = (...stacks: [string, string[]][]): LayoutNodeConfig => ({
  type: 'row', id: 'row',
  children: stacks.map(([id, panels]) => ({ type: 'stack' as const, id, children: panels.map(panel) })),
})

const systems: DragSystem[] = []
const place = (el: HTMLElement, x: number, y: number, width: number, height: number): void => {
  el.getBoundingClientRect = () => new DOMRect(x, y, width, height)
}

/** A layout without the renderer: one element per stack, 400 x 300 each, side by side. */
function layout(root: LayoutNodeConfig | null, hooks: DragHooks = {}, left = 0) {
  const engine: LayoutEngine = createLayoutEngine({ root })
  const el = document.createElement('div')
  el.className = 'dk-root'
  const tree = document.createElement('div')
  tree.className = 'dk-row'
  tree.dataset.nodeId = 'row'
  const stacks = root?.type === 'row' ? root.children : []
  stacks.forEach((stack, i) => {
    const s = document.createElement('div')
    s.className = 'dk-stack'
    s.dataset.nodeId = stack.id
    place(s, left + i * 400, 0, 400, 300)
    tree.append(s)
  })
  el.append(tree)
  place(tree, left, 0, 800, 300)
  place(el, left, 0, 800, 300)
  document.body.append(el)
  const ended = vi.fn()
  const errors = vi.fn()
  const system = createDragSystem(el, engine, ended, errors, hooks)
  systems.push(system)
  const tab = document.createElement('div')
  tab.tabIndex = -1
  el.append(tab)
  return { engine, el, system, tab, ended, errors }
}

const pointer = (target: EventTarget, type: string, x: number, y: number, more: PointerEventInit = {}) => {
  const event = new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerId: 1, ...more })
  target.dispatchEvent(event)
  return event
}
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
const indicator = (el: HTMLElement) => {
  const box = el.querySelector<HTMLElement>('.dk-drop-indicator--visible')
  return box && [box.style.left, box.style.top, box.style.width, box.style.height].map(parseFloat)
}
const order = (engine: LayoutEngine) => {
  const { root } = engine.getState()
  return root && 'children' in root ? root.children.map((c) => (c.type === 'stack' ? c.children.map((p) => p.id).join() : c.type)) : root
}

beforeEach(() => { systems.length = 0 })
afterEach(() => {
  vi.useRealTimers()
  for (const system of systems) system.destroy()
  document.body.replaceChildren()
})

describe('hooks', () => {
  it('canDrag is asked once, and a no ends the drag before anything shows', () => {
    const canDrag = vi.fn(() => false)
    const { system, tab, el, engine, ended } = layout(row(['s1', ['a']], ['s2', ['b']]), { canDrag })
    system.attach(tab, 'a')
    pointer(tab, 'pointerdown', 10, 10)
    pointer(document, 'pointermove', 12, 10)
    expect(canDrag).not.toHaveBeenCalled()
    pointer(document, 'pointermove', 30, 10)
    pointer(document, 'pointermove', 600, 150)
    pointer(document, 'pointerup', 600, 150)
    expect(canDrag).toHaveBeenCalledTimes(1)
    expect(canDrag).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'a', x: 30, y: 10 }))
    expect(el.querySelector('.dk-drag-proxy')).toBeNull()
    expect(ended).not.toHaveBeenCalled()
    expect(order(engine)).toEqual(['a', 'b'])
  })

  it('adjustDrop changes where it lands, for the indicator and for the drop', async () => {
    const { system, tab, el, engine } = layout(row(['s1', ['a', 'c']], ['s2', ['b']]), {
      // A panel stands for its stack.
      adjustDrop: (target) => (target.targetId === 's2' ? { targetId: 'b', position: 'bottom' } : target),
    })
    system.attach(tab, 'a')
    pointer(tab, 'pointerdown', 10, 10)
    pointer(document, 'pointermove', 600, 150)
    await frame()
    expect(indicator(el)).toEqual([400, 150, 400, 150])
    pointer(document, 'pointerup', 600, 150)
    const { root } = engine.getState()
    expect(root).toMatchObject({ children: [{ id: 's1' }, { type: 'column', children: [{ id: 's2' }, { children: [{ id: 'a' }] }] }] })
  })

  it('adjustDrop with null forbids the drop, also one into a usual place that a feature asks for', async () => {
    const wanted: Drop = { target: { targetId: 's2', position: 'tab' }, preview: { x: 1, y: 2, width: 3, height: 4 } }
    const drop = vi.fn((): Drop | undefined => undefined)
    const adjustDrop = vi.fn((): null => null)
    const { system, tab, el, engine } = layout(row(['s1', ['a', 'c']], ['s2', ['b']]), { drop, adjustDrop })
    system.attach(tab, 'a')
    for (const answer of [undefined, wanted]) {
      drop.mockReturnValue(answer)
      pointer(tab, 'pointerdown', 10, 10)
      pointer(document, 'pointermove', 600, 150)
      await frame()
      expect(indicator(el)).toBeNull()
      pointer(document, 'pointerup', 600, 150)
      expect(order(engine)).toEqual(['a,c', 'b'])
    }
    expect(adjustDrop).toHaveBeenCalledWith(wanted.target, expect.anything())
  })

  it('drags a tab group by its chip', () => {
    const { system, tab, engine } = layout(row(['s1', ['a', 'b', 'c']], ['s2', ['d']]))
    engine.dispatch({ type: 'groupPanels', panelIds: ['a', 'b'], group: { id: 'g', title: 'G' } })
    system.attach(tab, 'g')
    pointer(tab, 'pointerdown', 10, 10)
    pointer(document, 'pointermove', 600, 150)
    pointer(document, 'pointerup', 600, 150)
    expect(order(engine)).toEqual(['c', 'd,a,b'])
  })
})

it('a locked layout offers no place, neither for a file nor for a new panel', () => {
  const { system, engine, el } = layout(row(['s1', ['a']], ['s2', ['b']]))
  expect(system.targetAt(600, 150)).toMatchObject({ targetId: 's2' })
  engine.dispatch({ type: 'setSettings', settings: { locked: true } })
  expect(system.targetAt(600, 150)).toBeNull()
  const source = document.createElement('button')
  el.append(source)
  system.attachSource(source, { panelType: 'x' })
  pointer(source, 'pointerdown', 10, 10)
  pointer(document, 'pointermove', 600, 150)
  pointer(document, 'pointerup', 600, 150)
  expect(order(engine)).toEqual(['a', 'b'])
})

it('the gap around the cards of spaced.css counts as the rim of the layout', () => {
  const { system, el } = layout(row(['s1', ['a']], ['s2', ['b']]))
  place(el, -8, -8, 816, 316)
  expect(system.targetAt(-6, 150)).toMatchObject({ targetId: 'row', position: 'left' })
})

describe('touch', () => {
  it('a tab that is picked up but not moved yet counts as a drag, so nobody rebuilds under the finger', async () => {
    vi.useFakeTimers()
    const { system, tab, ended } = layout(row(['s1', ['a', 'c']], ['s2', ['b']]))
    system.attach(tab, 'a')
    pointer(tab, 'pointerdown', 10, 10, { pointerType: 'touch', isPrimary: true })
    vi.advanceTimersByTime(300)
    expect(system.isDragging()).toBe(true)
    pointer(document, 'pointerup', 10, 10, { pointerType: 'touch', isPrimary: true })
    expect(system.isDragging()).toBe(false)
    expect(ended).toHaveBeenCalledOnce()
    vi.useRealTimers()
  })

  const touch = { pointerType: 'touch', isPrimary: true }
  const start = () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const made = layout(row(['s1', ['a', 'c']], ['s2', ['b']]))
    made.engine.dispatch({ type: 'focusPanel', nodeId: 'c' })
    made.system.attach(made.tab, 'a')
    return { ...made, proxy: () => made.el.querySelector('.dk-drag-proxy'), focused: () => made.engine.getState().focusedNodeId }
  }
  const touchMove = (el: HTMLElement) => {
    const event = new Event('touchmove', { bubbles: true, cancelable: true })
    el.dispatchEvent(event)
    return event.defaultPrevented
  }

  it('a finger that moves right away scrolls and neither drags nor selects', () => {
    const { tab, proxy, focused, engine } = start()
    pointer(tab, 'pointerdown', 10, 10, touch)
    expect(touchMove(tab)).toBe(false)
    pointer(document, 'pointermove', 40, 10, touch)
    vi.advanceTimersByTime(1000)
    pointer(document, 'pointermove', 600, 150, touch)
    pointer(document, 'pointerup', 600, 150, touch)
    expect(proxy()).toBeNull()
    expect(focused()).toBe('c')
    expect(order(engine)).toEqual(['a,c', 'b'])
  })

  it('a finger that rests picks the tab up, keeps the browser from scrolling and drops it', () => {
    const { tab, proxy, focused, engine } = start()
    pointer(tab, 'pointerdown', 10, 10, touch)
    pointer(document, 'pointermove', 16, 10, touch) // trembling
    vi.advanceTimersByTime(249)
    expect(proxy()).toBeNull()
    vi.advanceTimersByTime(1)
    expect(proxy()).not.toBeNull()
    expect(focused()).toBe('a')
    expect(touchMove(tab)).toBe(true)
    pointer(document, 'pointermove', 600, 150, touch)
    pointer(document, 'pointerup', 600, 150, touch)
    expect(order(engine)).toEqual(['c', 'b,a'])
  })

  it('lifting the finger without a movement drops nothing, whatever is below it', () => {
    const { tab, engine, el, system, ended } = start()
    system.destroy()
    const run = vi.fn()
    const other = createDragSystem(el, engine, ended, () => {}, { drop: () => ({ preview: new DOMRect(), run }) })
    systems.push(other)
    other.attach(tab, 'a')
    pointer(tab, 'pointerdown', 10, 5, touch)
    vi.advanceTimersByTime(300)
    pointer(document, 'pointerup', 10, 5, touch)
    expect(run).not.toHaveBeenCalled()
    // The label was there, so what waited for the end of a drag may go on.
    expect(ended).toHaveBeenCalledOnce()
  })

  it('a second finger and Escape cancel, and the second finger starts nothing itself', () => {
    const { tab, proxy, engine } = start()
    for (const cancel of [
      () => pointer(tab, 'pointerdown', 20, 10, { ...touch, isPrimary: false, pointerId: 2 }),
      () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
    ]) {
      pointer(tab, 'pointerdown', 10, 10, touch)
      vi.advanceTimersByTime(300)
      pointer(document, 'pointermove', 600, 150, touch)
      expect(proxy()).not.toBeNull()
      cancel()
      vi.advanceTimersByTime(300)
      expect(proxy()).toBeNull()
      pointer(document, 'pointerup', 600, 150, touch)
      expect(order(engine)).toEqual(['a,c', 'b'])
    }
  })

  it('keeps the context menu away only during a drag, and leaves a long press to a menu of the page', () => {
    const { tab, proxy } = start()
    const press = () => pointer(tab, 'contextmenu', 10, 10).defaultPrevented
    const onMenu = vi.fn((e: Event) => e.preventDefault())
    expect(press()).toBe(false)

    pointer(tab, 'pointerdown', 10, 10, touch)
    vi.advanceTimersByTime(300)
    expect(press()).toBe(true)
    expect(proxy()).not.toBeNull()

    tab.addEventListener('contextmenu', onMenu)
    pointer(document, 'pointermove', 600, 150, touch)
    expect(press()).toBe(true)
    expect(onMenu).not.toHaveBeenCalled()
    pointer(document, 'pointercancel', 600, 150, touch)

    pointer(tab, 'pointerdown', 10, 10, touch)
    vi.advanceTimersByTime(300)
    press()
    expect(onMenu).toHaveBeenCalledTimes(1)
    expect(proxy()).toBeNull()
  })
})

describe('two layouts of a group', () => {
  it('moves a panel over, with a preview there, as one step in each layout', async () => {
    const from = layout(row(['s1', ['a', 'c']], ['s2', ['b']]), { group: 'g' })
    const to = layout(row(['t1', ['a']], ['t2', ['z']]), { group: 'g' }, 1000)
    const heard = [vi.fn(), vi.fn()]
    from.engine.subscribe(heard[0])
    to.engine.subscribe(heard[1])
    from.system.attach(from.tab, 'a')
    pointer(from.tab, 'pointerdown', 10, 10)
    pointer(document, 'pointermove', 1600, 150)
    await frame()
    expect(indicator(from.el)).toBeNull()
    expect(indicator(to.el)).toEqual([400, 0, 400, 300])
    pointer(document, 'pointerup', 1600, 150)
    expect(indicator(to.el)).toBeNull()
    expect(to.ended).toHaveBeenCalled()
    expect(order(from.engine)).toEqual(['c', 'b'])
    const [, moved] = (to.engine.findNode('t2') as unknown as { children: { id: string; title: string; panelState: unknown }[] }).children
    // The id is taken there.
    expect(moved.id).not.toBe('a')
    expect(moved).toMatchObject({ title: 'A', panelState: { from: 'a' } })
    from.engine.flush()
    to.engine.flush()
    expect(heard.map((h) => h.mock.calls[0][1].length)).toEqual([1, 1])
  })

  it('leaves a panel where it is if the other layout refuses it or is not in the group', () => {
    const from = layout(row(['s1', ['a', 'c']], ['s2', ['b']]), { group: 'g' })
    const strict = layout(row(['t1', ['y']], ['t2', ['z']]), { group: 'g' }, 1000)
    const stranger = layout(row(['u1', ['y']], ['u2', ['z']]), { group: 'h' }, 2000)
    strict.engine.intercept((command) => command.type !== 'insertNode')
    from.system.attach(from.tab, 'a')
    for (const [x, { engine }] of [[1600, strict], [2600, stranger]] as const) {
      pointer(from.tab, 'pointerdown', 10, 10)
      pointer(document, 'pointermove', x, 150)
      pointer(document, 'pointerup', x, 150)
      expect(order(from.engine)).toEqual(['a,c', 'b'])
      expect(order(engine)).toEqual(['y', 'z'])
    }
  })

  it('rolls back when the panel may not leave', () => {
    const from = layout(row(['s1', ['a', 'c']], ['s2', ['b']]), { group: 'g' })
    const to = layout(row(['t1', ['y']], ['t2', ['z']]), { group: 'g' }, 1000)
    from.engine.intercept((command) => command.type !== 'detachNode')
    from.system.attach(from.tab, 'a')
    pointer(from.tab, 'pointerdown', 10, 10)
    pointer(document, 'pointermove', 1600, 150)
    pointer(document, 'pointerup', 1600, 150)
    expect(order(from.engine)).toEqual(['a,c', 'b'])
    expect(order(to.engine)).toEqual(['y', 'z'])
    expect(from.errors).toHaveBeenCalled()
  })
})
