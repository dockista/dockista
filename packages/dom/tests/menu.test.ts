import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { openMenu, type MenuEntry, type MenuOptions } from '../src/menu'
import css from '../src/menu.css?raw'

let container: HTMLElement
let opener: HTMLButtonElement

const menuEl = (): HTMLElement | null => container.querySelector('[role="menu"]')
const itemEls = (): HTMLElement[] => [...container.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
const focusedText = (): string | null | undefined => document.activeElement?.textContent
const item = (label: string, extra: object = {}) => ({ label, run: () => {}, ...extra })

function open(entries: readonly MenuEntry[], options: Partial<MenuOptions> = {}) {
  return openMenu(entries, { label: 'Tab', at: { x: 10, y: 20 }, container, ...options })
}

/** Presses a key where the focus is. Returns the event, to see who handled it. */
function press(key: string, init: KeyboardEventInit = {}, target: Element = document.activeElement!) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}

function pointerDown(target: Element): void {
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }))
}

beforeEach(() => {
  opener = document.createElement('button')
  container = document.createElement('div')
  document.body.replaceChildren(opener, container)
  opener.focus()
})

afterEach(() => {
  // Closes what a test left open, so that its document listeners cannot reach the next one.
  press('Escape', {}, document.body)
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('entries', () => {
  it('exposes names, roles and states', () => {
    open([
      item('Close', { shortcut: 'Del' }),
      item('Float', { disabled: true }),
      item('Pinned', { checked: true }),
      item('Locked', { checked: false }),
    ])

    expect(menuEl()!.getAttribute('aria-label')).toBe('Tab')
    expect(itemEls().map((el) => el.getAttribute('role'))).toEqual([
      'menuitem', 'menuitem', 'menuitemcheckbox', 'menuitemcheckbox',
    ])
    expect(itemEls().map((el) => el.getAttribute('aria-checked'))).toEqual([null, null, 'true', 'false'])
    expect(itemEls().map((el) => el.getAttribute('aria-disabled'))).toEqual([null, 'true', null, null])
    expect(itemEls()[0].textContent).toContain('Del')
  })

  it('drops leading, trailing and doubled separators', () => {
    const element = document.createElement('p')
    open(['separator', item('A'), 'separator', 'separator', { element }, 'separator', item('B'), 'separator'])

    const kinds = [...menuEl()!.children].map((el) => el.getAttribute('role') ?? el.localName)
    expect(kinds).toEqual(['menuitem', 'separator', 'p', 'separator', 'menuitem'])
  })

  it.each([{ entries: [] }, { entries: ['separator', 'separator'] as const }])(
    'opens nothing for $entries',
    ({ entries }) => {
      const onClose = vi.fn()
      const menu = open(entries, { onClose })

      expect(menuEl()).toBeNull()
      expect(document.activeElement).toBe(opener)
      menu.close()
      expect(onClose).not.toHaveBeenCalled()
    },
  )
})

describe('keyboard', () => {
  it('starts at the first enabled item, wraps, and passes through disabled ones', () => {
    open([item('A', { disabled: true }), item('B'), 'separator', item('C')])
    expect(focusedText()).toBe('B')

    press('ArrowDown')
    expect(focusedText()).toBe('C')
    press('ArrowDown')
    expect(focusedText()).toBe('A')
    press('ArrowUp')
    expect(focusedText()).toBe('C')
    press('Home')
    expect(focusedText()).toBe('A')
    press('End')
    expect(focusedText()).toBe('C')
  })

  it('still takes the focus when every item is disabled', () => {
    open([item('A', { disabled: true }), item('B', { disabled: true })])
    expect(focusedText()).toBe('A')
  })

  it.each(['Enter', ' '])('runs the item on %j, after closing and giving the focus back', (key) => {
    const seen: unknown[] = []
    const run = () => seen.push(menuEl(), document.activeElement)
    open([item('A', { run })], { onClose: () => seen.push('closed') })

    expect(press(key).defaultPrevented).toBe(true)
    expect(seen).toEqual(['closed', null, opener])
  })

  it('ignores the repeat of an Enter that is still held from opening the menu', () => {
    const run = vi.fn()
    open([item('A', { run })])

    press('Enter', { repeat: true })
    expect(run).not.toHaveBeenCalled()
    expect(menuEl()).not.toBeNull()
  })

  it.each(['Escape', 'Tab'])('closes on %s and gives the focus back', (key) => {
    open([item('A')])
    press(key)
    expect(menuEl()).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('keeps its keys away from the container, but lets shortcuts through', () => {
    const outer = vi.fn()
    container.addEventListener('keydown', outer)
    open([item('A'), item('B')])

    press('ArrowDown')
    press('b')
    press('Escape')
    expect(outer).not.toHaveBeenCalled()

    open([item('A')])
    expect(press('z', { ctrlKey: true }).defaultPrevented).toBe(false)
    expect(outer).toHaveBeenCalledTimes(1)
  })
})

describe('typeahead', () => {
  const labels = ['Close', 'Close others', 'Copy', 'Float']

  it('collects letters until there is a pause', () => {
    vi.useFakeTimers()
    open(labels.map((label) => item(label)))

    press('c')
    press('o')
    expect(focusedText()).toBe('Copy')

    vi.advanceTimersByTime(600)
    press('F')
    expect(focusedText()).toBe('Float')

    vi.advanceTimersByTime(600)
    press('x')
    expect(focusedText()).toBe('Float')
  })

  it('goes on to the next match when the same letter is repeated', () => {
    open(labels.map((label) => item(label)))
    const seen = ['c', 'c', 'c', 'c'].map((key) => (press(key), focusedText()))
    expect(seen).toEqual(['Close others', 'Copy', 'Close', 'Close others'])
  })

  it('takes a space for a letter only where a label goes on with one', () => {
    const run = vi.fn()
    open(labels.map((label) => item(label, { run: () => run(label) })))

    for (const key of 'close o') press(key)
    expect(run).not.toHaveBeenCalled()
    expect(focusedText()).toBe('Close others')

    press(' ')
    expect(run.mock.calls).toEqual([['Close others']])
  })
})

describe('pointer', () => {
  it('runs the clicked item', () => {
    const run = vi.fn()
    open([item('A'), item('B', { run })])
    itemEls()[1].click()
    expect(run).toHaveBeenCalledTimes(1)
    expect(menuEl()).toBeNull()
  })

  it('does nothing for a disabled item and stays open', () => {
    const run = vi.fn()
    open([item('A', { disabled: true, run })])
    itemEls()[0].click()
    press('Enter')
    press(' ')
    expect(run).not.toHaveBeenCalled()
    expect(menuEl()).not.toBeNull()
  })

  it('closes on a press outside, but not inside', () => {
    open([item('A')])
    pointerDown(itemEls()[0])
    expect(menuEl()).not.toBeNull()
    pointerDown(document.body)
    expect(menuEl()).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('leaves a press on its opener alone, so that a button can toggle its menu', () => {
    const menu = open([item('A')], { at: opener })
    pointerDown(opener)
    expect(menuEl()).not.toBeNull()
    menu.close()
    expect(menuEl()).toBeNull()
  })

  it('suppresses the browser menu on itself', () => {
    const outer = vi.fn()
    container.addEventListener('contextmenu', outer)
    open([item('A')])
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    itemEls()[0].dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(outer).not.toHaveBeenCalled()
  })
})

describe('closing', () => {
  it('happens once and leaves no listener behind', () => {
    const onClose = vi.fn()
    const menu = open([item('A')], { onClose })
    menu.close()
    menu.close()
    pointerDown(document.body)
    expect(press('Escape').defaultPrevented).toBe(false)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps the focus where run() put it', () => {
    const input = document.createElement('input')
    document.body.append(input)
    open([item('Rename', { run: () => input.focus() })])
    press('Enter')
    expect(document.activeElement).toBe(input)
  })

  it('does not take the focus back from something that got it meanwhile', () => {
    const input = document.createElement('input')
    document.body.append(input)
    const menu = open([item('A')])
    input.focus()
    menu.close()
    expect(document.activeElement).toBe(input)
  })

  it('gives the focus back to a control inside a web component', () => {
    const host = document.createElement('div')
    const input = document.createElement('input')
    host.attachShadow({ mode: 'open' }).append(input)
    document.body.append(host)
    input.focus()
    const focus = vi.spyOn(input, 'focus')
    open([item('A')]).close()
    expect(focus).toHaveBeenCalledTimes(1)
  })

  it('copes with an opener that is gone', () => {
    const focus = vi.spyOn(opener, 'focus')
    const menu = open([item('A')])
    opener.remove()
    menu.close()
    expect(focus).not.toHaveBeenCalled()
    expect(menuEl()).toBeNull()
  })

  it('survives callbacks that throw', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fail = () => { throw new Error('app') }
    open([item('A', { icon: fail, run: fail })], { onClose: fail })

    itemEls()[0].click()
    expect(menuEl()).toBeNull()
    expect(document.activeElement).toBe(opener)
    expect(error).toHaveBeenCalledTimes(3)
    expect(error.mock.calls.every(([text]) => text.startsWith('[dockista]'))).toBe(true)
  })
})

describe('own elements', () => {
  it('are reached with the arrows and keep all their other keys', () => {
    const element = document.createElement('label')
    const input = document.createElement('input')
    const off = document.createElement('button')
    off.disabled = true
    element.append(input, off)
    open([item('A'), { element }, item('B')])

    press('ArrowDown')
    expect(document.activeElement).toBe(input)
    for (const key of ['b', ' ', 'Home', 'End', 'Enter']) {
      expect(press(key).defaultPrevented).toBe(false)
    }
    expect(document.activeElement).toBe(input)
    press('ArrowDown')
    expect(focusedText()).toBe('B')
    press('ArrowUp')
    press('Escape')
    expect(menuEl()).toBeNull()
  })

  it('leaves every key to an input method that is composing', () => {
    const element = document.createElement('input')
    open([item('A'), { element }, item('B')])
    element.focus()
    for (const key of ['ArrowDown', 'Tab', 'Escape']) {
      expect(press(key, { isComposing: true }).defaultPrevented).toBe(false)
    }
    expect(document.activeElement).toBe(element)
  })

  it('do not block the arrows with a hidden control', () => {
    const element = document.createElement('input')
    element.getClientRects = () => [] as unknown as DOMRectList
    open([{ element }, item('A', { disabled: true }), item('B', { disabled: true })])
    expect(focusedText()).toBe('A')
    press('ArrowUp')
    expect(focusedText()).toBe('B')
    press('ArrowDown')
    expect(focusedText()).toBe('A')
  })
})

describe('placement', () => {
  const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect

  /** Opens a menu of the given size in a window with room for 1000 x 750 between its scrollbars
   * and returns where it is. */
  function placed(at: MenuOptions['at'], width: number, height: number): [number, number] {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1000)
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(750)
    vi.spyOn(HTMLDivElement.prototype, 'getBoundingClientRect').mockReturnValue(rect(0, 0, width, height))
    open([item('A')], { at })
    const { left, top } = menuEl()!.style
    return [parseFloat(left), parseFloat(top)]
  }

  it.each([
    ['at the point', { x: 100, y: 200 }, 200, 300, [100, 200]],
    ['flipped at the right and bottom edge', { x: 990, y: 700 }, 200, 300, [790, 400]],
    ['moved in when neither side has room', { x: 100, y: 250 }, 980, 600, [20, 150]],
    ['at the start when larger than the window', { x: 100, y: 200 }, 2000, 2000, [0, 0]],
    ['inside for a point outside', { x: -5, y: -5 }, 200, 300, [0, 0]],
  ])('is %s', (_name, at, width, height, expected) => {
    expect(placed(at, width, height)).toEqual(expected)
  })

  it('is below an element, or above it, with the edges in line', () => {
    const at = vi.spyOn(opener, 'getBoundingClientRect')
    at.mockReturnValue(rect(50, 0, 40, 30))
    expect(placed(opener, 200, 300)).toEqual([50, 30])
    press('Escape')
    at.mockReturnValue(rect(950, 710, 40, 30))
    expect(placed(opener, 200, 300)).toEqual([790, 410])
  })
})

describe('where it lives', () => {
  it('uses the top layer, but no light dismiss that the opening press could trigger', () => {
    const showPopover = vi.fn(function (this: HTMLElement) {
      expect(this.isConnected).toBe(true)
    })
    Object.assign(HTMLElement.prototype, { showPopover })
    try {
      open([item('A')])
      expect(showPopover).toHaveBeenCalledTimes(1)
      // With "auto" the browser closes the menu on the release of a press that opened it.
      expect(menuEl()!.getAttribute('popover')).toBe('manual')
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).showPopover
    }
  })

  /** Opens a menu in a shadow root. happy-dom has no hit test there, so the pressed one is given. */
  function openInShadow(mode: ShadowRootMode, parent: ParentNode = document.body) {
    const host = document.createElement('div')
    parent.append(host)
    const root = host.attachShadow({ mode })
    const inner = document.createElement('div')
    const button = document.createElement('button')
    root.append(button, inner)
    button.focus()
    open([item('A'), item('B')], { container: inner })
    const pressAt = (hit: Element | null, target = hit!) => {
      root.elementFromPoint = () => hit
      pointerDown(target)
    }
    return { host, root, inner, button, pressAt }
  }

  it.each(['open', 'closed'] as const)('works in an %s shadow root', (mode) => {
    const { root, inner, button, pressAt } = openInShadow(mode)
    expect(root.activeElement!.textContent).toBe('A')
    press('ArrowDown', {}, root.activeElement!)
    expect(root.activeElement!.textContent).toBe('B')
    pressAt(root.activeElement!)
    expect(inner.childElementCount).toBe(1)
    pressAt(button)
    expect(inner.childElementCount).toBe(0)
    expect(root.activeElement).toBe(button)
  })

  it.each(['open', 'closed'] as const)('closes on a press on the bare host of an %s shadow root', (mode) => {
    const { host, inner, pressAt } = openInShadow(mode)
    pressAt(null, host)
    expect(inner.childElementCount).toBe(0)
  })

  it('stays open on a press inside when a closed shadow root hides it from the document', () => {
    const outer = document.createElement('div')
    document.body.append(outer)
    const { root, inner, pressAt } = openInShadow('open', outer.attachShadow({ mode: 'closed' }))
    // What the document gets to see. happy-dom does not hide closed trees by itself.
    vi.spyOn(Event.prototype, 'composedPath').mockReturnValue([outer, document.body, document])
    pressAt(root.activeElement!)
    expect(inner.childElementCount).toBe(1)
  })

  it('closes when a press in an iframe takes the focus from the window', () => {
    const menu = open([item('A')])
    window.dispatchEvent(new Event('blur'))
    expect(document.querySelector('.dk-menu')).toBeNull()
    menu.close()
  })

  it('works in another window', () => {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const other = frame.contentDocument!
    other.body.append(other.createElement('div'))
    const inner = other.body.firstElementChild as HTMLElement

    open([item('A')], { container: inner })
    expect(other.activeElement!.textContent).toBe('A')
    expect(inner.firstElementChild!.ownerDocument).toBe(other)
    pointerDown(document.body)
    expect(inner.childElementCount).toBe(1)
    pointerDown(other.body)
    expect(inner.childElementCount).toBe(0)
  })
})

it('closes the menu that is already open in the same container, and gives the focus back in the end', () => {
  const onClose = vi.fn()
  opener.focus()
  open([item('One')], { onClose })
  const second = open([item('Two')])
  expect(onClose).toHaveBeenCalledOnce()
  expect(itemEls().map((el) => el.textContent)).toEqual(['Two'])
  second.close()
  expect(document.activeElement).toBe(opener)
})
