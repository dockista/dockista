import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatShortcut, isTyping, matchesShortcut, neighbour } from '../src/keys'
import type { Box, Direction } from '../src/keys'

const platform = (name: string) => vi.spyOn(navigator, 'platform', 'get').mockReturnValue(name)

/** A keydown as browsers send it. `mods` holds c, a, s, m for the modifiers and g for AltGraph. */
function press(key: string, code = '', mods = ''): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    code,
    ctrlKey: mods.includes('c'),
    altKey: mods.includes('a'),
    shiftKey: mods.includes('s'),
    metaKey: mods.includes('m'),
  })
  // happy-dom reports AltGraph for every Alt, browsers do not
  event.getModifierState = (name) => name === 'AltGraph' && mods.includes('g')
  return event
}

beforeEach(() => void platform('Win32'))
afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe('matchesShortcut', () => {
  it('wants exactly the named modifiers', () => {
    expect(matchesShortcut(press('z', 'KeyZ', 'c'), 'Ctrl+Z')).toBe(true)
    for (const mods of ['', 'cs', 'ca', 'cm', 'm']) {
      expect(matchesShortcut(press('z', 'KeyZ', mods), 'Ctrl+Z')).toBe(false)
    }
    expect(matchesShortcut(press('F6', 'F6'), 'F6')).toBe(true)
    expect(matchesShortcut(press('F6', 'F6', 's'), 'F6')).toBe(false)
    expect(matchesShortcut(press('F6', 'F6', 's'), 'Shift+F6')).toBe(true)
    expect(matchesShortcut(press('ArrowRight', 'ArrowRight', 'ca'), 'Ctrl+Alt+ArrowRight')).toBe(
      true,
    )
    expect(matchesShortcut(press('ArrowLeft', 'ArrowLeft', 'ca'), 'Ctrl+Alt+ArrowRight')).toBe(
      false,
    )
  })

  it('ignores the case of key and shortcut', () => {
    expect(matchesShortcut(press('Z', 'KeyZ', 'cs'), 'ctrl+shift+z')).toBe(true)
    expect(matchesShortcut(press('Z', 'KeyZ', 'c'), 'CTRL+z')).toBe(true)
  })

  it('reads Mod as Meta on Apple and as Ctrl elsewhere', () => {
    expect(matchesShortcut(press('z', 'KeyZ', 'c'), 'Mod+Z')).toBe(true)
    expect(matchesShortcut(press('z', 'KeyZ', 'm'), 'Mod+Z')).toBe(false)
    platform('MacIntel')
    expect(matchesShortcut(press('z', 'KeyZ', 'c'), 'Mod+Z')).toBe(false)
    expect(matchesShortcut(press('z', 'KeyZ', 'm'), 'Mod+Z')).toBe(true)
  })

  it('takes the Latin letter that the layout types, not the position of the key', () => {
    // QWERTZ: the key that types z sits at KeyY
    expect(matchesShortcut(press('z', 'KeyY', 'c'), 'Mod+Z')).toBe(true)
    expect(matchesShortcut(press('y', 'KeyZ', 'c'), 'Mod+Z')).toBe(false)
    // AZERTY types a comma at KeyM, Turkish a dotless i at KeyI: both have the real letter elsewhere
    expect(matchesShortcut(press(',', 'KeyM', 'c'), 'Mod+M')).toBe(false)
    expect(matchesShortcut(press('ı', 'KeyI', 'c'), 'Mod+I')).toBe(false)
  })

  it('takes the position on layouts without Latin letters', () => {
    expect(matchesShortcut(press('я', 'KeyZ', 'c'), 'Mod+Z')).toBe(true)
    expect(matchesShortcut(press('Ζ', 'KeyZ', 'cs'), 'Mod+Shift+Z')).toBe(true) // Greek capital zeta
    // Thai has a combining mark there, Arabic a key that types two characters
    expect(matchesShortcut(press('\u0e31', 'KeyY', 'c'), 'Mod+Y')).toBe(true)
    expect(matchesShortcut(press('\u0644\u0627', 'KeyB', 'c'), 'Mod+B')).toBe(true)
    expect(matchesShortcut(press('я', 'KeyZ', 'c'), 'Mod+Y')).toBe(false)
  })

  it('takes the position where such a layout types a sign with Shift', () => {
    expect(matchesShortcut(press('~', 'KeyZ', 'cs'), 'Mod+Shift+Z')).toBe(true) // Arabic
    expect(matchesShortcut(press('(', 'KeyZ', 'cs'), 'Mod+Shift+Z')).toBe(true) // Thai
    // Dvorak has these signs at a letter, and the letter elsewhere
    expect(matchesShortcut(press(':', 'KeyZ', 'cs'), 'Mod+Shift+Z')).toBe(false)
    expect(matchesShortcut(press("'", 'KeyQ', 'c'), 'Mod+Q')).toBe(false)
  })

  it('finds digits where they need Shift or where Shift turns them into a sign', () => {
    expect(matchesShortcut(press('&', 'Digit1', 'c'), 'Ctrl+1')).toBe(true) // AZERTY
    expect(matchesShortcut(press('ě', 'Digit2', 'c'), 'Ctrl+2')).toBe(true) // Czech
    expect(matchesShortcut(press('!', 'Digit1', 'cs'), 'Ctrl+Shift+1')).toBe(true)
    expect(matchesShortcut(press('Dead', 'Digit6', 'cs'), 'Ctrl+Shift+6')).toBe(true) // US-Intl.
    expect(matchesShortcut(press('1', 'Numpad1', 'c'), 'Ctrl+1')).toBe(true)
    expect(matchesShortcut(press('Process', 'Digit1', 'c'), 'Ctrl+1')).toBe(false)
  })

  it('never takes a character typed with AltGr for a shortcut', () => {
    expect(matchesShortcut(press('z', 'KeyZ', 'ca'), 'Ctrl+Alt+Z')).toBe(true)
    expect(matchesShortcut(press('z', 'KeyZ', 'cag'), 'Ctrl+Alt+Z')).toBe(false)
    expect(matchesShortcut(press('{', 'Digit7', 'cag'), 'Ctrl+Alt+7')).toBe(false)
    expect(matchesShortcut(press('{', 'Digit7', 'g'), '7')).toBe(false)
    expect(matchesShortcut(press('ArrowUp', 'ArrowUp', 'cag'), 'Ctrl+Alt+ArrowUp')).toBe(true)
  })

  it('finds a sign that the layout types with AltGr', () => {
    // German: Linux keeps Ctrl, and browsers drop the Ctrl+Alt that Windows adds
    expect(matchesShortcut(press(']', 'Digit9', 'cg'), 'Ctrl+]')).toBe(true)
    expect(matchesShortcut(press('[', 'Digit8', 'g'), '[')).toBe(true)
    expect(matchesShortcut(press('[', 'Digit8', 'cag'), 'Ctrl+Alt+[')).toBe(false)
  })

  it('knows that Option changes the character on Apple, and is no AltGr there', () => {
    platform('MacIntel')
    // Firefox on macOS sets AltGraph for Option
    expect(matchesShortcut(press('å', 'KeyA', 'amg'), 'Mod+Alt+A')).toBe(true)
    expect(matchesShortcut(press('Dead', 'KeyE', 'am'), 'Mod+Alt+E')).toBe(true)
    expect(matchesShortcut(press('¡', 'Digit1', 'a'), 'Alt+1')).toBe(true)
    expect(matchesShortcut(press('z', 'KeyY', 'ca'), 'Ctrl+Alt+Y')).toBe(false)
  })

  it('accepts plus and space as keys', () => {
    expect(matchesShortcut(press('+', 'BracketRight', 'c'), 'Ctrl++')).toBe(true)
    expect(matchesShortcut(press('+', 'BracketRight'), '+')).toBe(true)
    expect(matchesShortcut(press(' ', 'Space', 'c'), 'Ctrl+Space')).toBe(true)
  })

  it('never matches a broken shortcut or an event without a key', () => {
    // A misspelled modifier must not leave the bare key behind
    expect(matchesShortcut(press('z', 'KeyZ'), 'Strg+Z')).toBe(false)
    expect(matchesShortcut(press('z', 'KeyZ'), '')).toBe(false)
    expect(matchesShortcut(press('Control', 'ControlLeft', 'c'), 'Ctrl+')).toBe(false)
    // Browsers send a keydown without a key when they fill in a form
    const autofill = Object.assign(press(''), { key: undefined }) as unknown as KeyboardEvent
    expect(matchesShortcut(autofill, 'F6')).toBe(false)
    expect(matchesShortcut(autofill, '')).toBe(false)
  })
})

describe('formatShortcut', () => {
  it('writes names with plus signs, modifiers in the usual order', () => {
    expect(formatShortcut('Mod+z')).toBe('Ctrl+Z')
    expect(formatShortcut('shift+alt+mod+ArrowRight')).toBe('Ctrl+Alt+Shift+→')
    expect(formatShortcut('Shift+F6')).toBe('Shift+F6')
    expect(formatShortcut('mod+enter')).toBe('Ctrl+Enter')
    expect(formatShortcut('Ctrl++')).toBe('Ctrl++')
  })

  it('writes symbols on Apple', () => {
    platform('MacIntel')
    expect(formatShortcut('Mod+Z')).toBe('⌘Z')
    expect(formatShortcut('Mod+Shift+Alt+Ctrl+ArrowUp')).toBe('⌃⌥⇧⌘↑')
    expect(formatShortcut('Ctrl+Space')).toBe('⌃Space')
  })
})

describe('isTyping', () => {
  /** What a listener on the document sees for a key pressed in this element. */
  function typingIn(target: EventTarget, init: KeyboardEventInit = {}): boolean | null {
    let result: boolean | null = null
    const listener = (event: KeyboardEvent) => void (result = isTyping(event))
    document.addEventListener('keydown', listener, { once: true })
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'a', bubbles: true, composed: true, ...init }),
    )
    return result
  }

  function add(tag: string, attributes: Record<string, string> = {}, to: Node = document.body) {
    const el = document.createElement(tag)
    for (const name in attributes) el.setAttribute(name, attributes[name])
    return to.appendChild(el)
  }

  it('is true in fields that take text', () => {
    expect(typingIn(add('input'))).toBe(true)
    expect(typingIn(add('input', { type: 'number' }))).toBe(true)
    expect(typingIn(add('textarea'))).toBe(true)
    expect(typingIn(add('select'))).toBe(true)
    expect(typingIn(add('div', { contenteditable: 'true' }))).toBe(true)
  })

  it('is false elsewhere', () => {
    expect(typingIn(add('input', { type: 'checkbox' }))).toBe(false)
    expect(typingIn(add('input', { type: 'button' }))).toBe(false)
    expect(typingIn(add('button'))).toBe(false)
    expect(typingIn(add('div'))).toBe(false)
    expect(typingIn(document)).toBe(false)
  })

  it('looks into an open shadow root', () => {
    const root = add('div').attachShadow({ mode: 'open' })
    expect(typingIn(add('input', {}, root))).toBe(true)
  })

  it('is true while an input method composes, also for the last key in Safari', () => {
    expect(typingIn(add('div'), { isComposing: true })).toBe(true)
    expect(typingIn(add('div'), { keyCode: 229 })).toBe(true)
  })
})

describe('neighbour', () => {
  type Entry = { id: string; box: Box }
  const at = (id: string, left: number, top: number, right: number, bottom: number): Entry => ({
    id,
    box: { left, top, right, bottom },
  })
  /** Goes one step from the entry. All entries are candidates, the start too. */
  const go = (entries: Entry[], from: string, direction: Direction) =>
    neighbour(entries.find((entry) => entry.id === from)!.box, entries, direction)?.id ?? null

  it('walks a 3x2 grid with unequal rows', () => {
    const grid = [
      at('a', 0, 0, 100, 60),
      at('b', 104, 0, 200, 60),
      at('c', 204, 0, 300, 60),
      at('d', 0, 64, 40, 300),
      at('e', 44, 64, 180, 300),
      at('f', 184, 64, 300, 300),
    ]
    expect(go(grid, 'a', 'right')).toBe('b')
    expect(go(grid, 'c', 'left')).toBe('b')
    expect(go(grid, 'a', 'down')).toBe('e')
    expect(go(grid, 'c', 'down')).toBe('f')
    expect(go(grid, 'e', 'up')).toBe('b')
    expect(go(grid, 'd', 'up')).toBe('a')
    expect(go(grid, 'f', 'right')).toBe(null)
    expect(go(grid, 'a', 'up')).toBe(null)
    expect(go(grid, 'd', 'left')).toBe(null)
  })

  it('does not take a wide box below for one at the side', () => {
    const boxes = [at('a', 0, 0, 100, 100), at('b', 100, 0, 200, 100), at('wide', 0, 99, 600, 200)]
    expect(go(boxes, 'b', 'right')).toBe(null)
    expect(go(boxes, 'a', 'right')).toBe('b')
    // Equal edge, equal overlap: b is nearer to the middle
    expect(go(boxes, 'wide', 'up')).toBe('b')
  })

  it('goes from a full-height column to the larger of two stacked groups, else to the first', () => {
    // The upper group starts a fraction of a pixel earlier: still the same edge
    const unequal = [
      at('column', 0, 0, 100, 300),
      at('top', 104, 0, 300, 100),
      at('bottom', 104.3, 104, 300, 300),
    ]
    expect(go(unequal, 'column', 'right')).toBe('bottom')
    expect(go(unequal, 'top', 'left')).toBe('column')
    expect(go(unequal, 'bottom', 'left')).toBe('column')
    expect(go(unequal, 'top', 'down')).toBe('bottom')

    const equal = [
      at('column', 0, 0, 100, 300),
      at('top', 100, 0, 300, 150),
      at('bottom', 100, 150, 300, 300),
    ]
    expect(go(equal, 'column', 'right')).toBe('top')
  })

  it('never returns the start itself, however uneven the sizes', () => {
    const boxes = [at('a', 0, 0, 876.5115836086272, 200), at('b', 880.5115836086272, 0, 1600, 200)]
    expect(go(boxes, 'b', 'left')).toBe('a')
    expect(go([boxes[1]], 'b', 'left')).toBe(null)
  })

  it('compares the centres of floating boxes that overlap', () => {
    const cascade = [
      at('one', 0, 0, 300, 200),
      at('three', 200, 40, 500, 240),
      at('two', 100, 20, 400, 220),
    ]
    expect(go(cascade, 'one', 'right')).toBe('two')
    expect(go(cascade, 'two', 'right')).toBe('three')
    expect(go(cascade, 'three', 'left')).toBe('two')
    expect(go(cascade, 'one', 'left')).toBe(null)
  })

  it('does not skip a box that overlaps for one that lies behind it', () => {
    const row = [at('a', 0, 0, 300, 200), at('b', 200, 0, 500, 200), at('c', 450, 0, 750, 200)]
    expect(go(row, 'a', 'right')).toBe('b')
    expect(go(row, 'c', 'left')).toBe('b')
    // The centre of the small box is further down than to the right, but it is beside the tall one
    const tall = [at('a', 0, 0, 100, 600), at('b', 95, 500, 195, 600), at('c', 250, 0, 400, 600)]
    expect(go(tall, 'a', 'right')).toBe('b')
    // A floating box across the edge between two docked groups
    const docked = [at('a', 0, 0, 500, 800), at('c', 504, 0, 999, 800), at('b', 400, 300, 700, 500)]
    expect(go(docked, 'a', 'right')).toBe('b')
    expect(go(docked, 'b', 'right')).toBe('c')
  })

  it('prefers a real neighbour to an overlapping box that is rather below or inside', () => {
    const boxes = [
      at('a', 0, 0, 100, 100),
      at('below', 1, 80, 101, 180),
      at('inside', 60, 40, 90, 60),
      at('beside', 190, 0, 280, 100),
    ]
    expect(go(boxes, 'a', 'right')).toBe('beside')
    expect(go(boxes, 'a', 'down')).toBe('below')
    expect(go(boxes, 'inside', 'left')).toBe('a')
  })

  it('takes the nearest box if none is straight ahead', () => {
    const boxes = [
      at('a', 0, 0, 100, 100),
      at('far', 110, 400, 200, 500),
      at('near', 150, 120, 250, 220),
    ]
    expect(go(boxes, 'a', 'right')).toBe('near')
    // However far away: a box straight ahead wins
    expect(go([...boxes, at('ahead', 900, 50, 950, 90)], 'a', 'right')).toBe('ahead')
  })
})
