export type Direction = 'left' | 'right' | 'up' | 'down'

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

type Shortcut = { modifiers: string[]; key: string; label: string }

// In the order in which both Windows and macOS write them.
const MODIFIERS = [
  ['ctrl', 'Ctrl', '⌃'],
  ['alt', 'Alt', '⌥'],
  ['shift', 'Shift', '⇧'],
  ['meta', 'Meta', '⌘'],
] as const

const ARROWS: Record<string, string> = {
  arrowleft: '←',
  arrowright: '→',
  arrowup: '↑',
  arrowdown: '↓',
}

const NOT_TEXT = /^(button|checkbox|color|file|image|radio|range|reset|submit)$/

const SLACK = 2 // Edges of docked groups may overlap by rounding.
const parsed = new Map<string, Shortcut>()
const isApple = () => /Mac|iP/.test(navigator.platform)

function parse(shortcut: string): Shortcut {
  const known = parsed.get(shortcut)
  if (known) return known
  // A plus at the end is a key itself: 'Ctrl++'
  const modifiers = shortcut.toLowerCase().split(/\+(?=.)/)
  const name = modifiers.pop()!
  const label =
    ARROWS[name] ?? shortcut.slice(-name.length).replace(/^./, (first) => first.toUpperCase())
  // With a misspelled modifier nothing may match, least of all the bare key.
  const valid = modifiers.every((modifier) => /^(ctrl|alt|shift|meta|mod)$/.test(modifier))
  const result = { modifiers, key: !valid ? '' : name === 'space' ? ' ' : name, label }
  parsed.set(shortcut, result)
  return result
}

const wants = ({ modifiers }: Shortcut, name: string) =>
  modifiers.includes(name) || (modifiers.includes('mod') && name === (isApple() ? 'meta' : 'ctrl'))

/** Whether the event is this shortcut, e.g. 'Ctrl+Alt+ArrowRight', 'F6' or 'Mod+Z'. Mod is Meta
 * on Apple and Ctrl elsewhere. Other modifiers than the named ones must not be held. */
export function matchesShortcut(event: KeyboardEvent, shortcut: string): boolean {
  const wanted = parse(shortcut)
  const { key } = wanted
  const apple = isApple()
  // Browsers send a keydown without a key when they fill in a form.
  if (!event.key) return false
  if (MODIFIERS.some(([name]) => event[`${name}Key`] !== wants(wanted, name))) return false
  const typed = event.key.toLowerCase()
  // AltGr types characters, but Windows reports it as Ctrl+Alt. On macOS Option may set it, too.
  if (key.length === 1 && !apple && event.getModifierState('AltGraph')) {
    return typed === key && !event.altKey
  }
  if (typed === key) return true
  const [, kind, position] = /^(Key|Digit)(.)$/.exec(event.code) ?? []
  if (position?.toLowerCase() !== key || /^[a-z0-9]$/.test(typed)) return false
  // Option turns every key into another character, or a dead one.
  if (apple && event.altKey) return true
  // Many layouts type digits only with Shift, or not at all.
  if (kind === 'Digit') return typed.length === 1 || typed === 'dead'
  // Letters go by position where the key types another script or, with Shift on Arabic and Thai,
  // a sign. Not the signs that Latin layouts have at a letter: on AZERTY the key at KeyM is a
  // comma, and M is elsewhere. The price: W on Hebrew and Q on Greek layouts are not found.
  return /^[^\w'",.;:<>?\p{Script=Latin}]+$/u.test(typed)
}

/** The shortcut as menus show it: '⌘Z' on Apple, 'Ctrl+Z' elsewhere. */
export function formatShortcut(shortcut: string): string {
  const wanted = parse(shortcut)
  const held = MODIFIERS.filter(([name]) => wants(wanted, name))
  return held.map(([, name, symbol]) => (isApple() ? symbol : `${name}+`)).join('') + wanted.label
}

/** Whether the key goes into a text field or an input method, so that shortcuts without a
 * modifier have to leave it alone. */
export function isTyping(event: KeyboardEvent): boolean {
  // The path also reaches into a shadow root. No instanceof: other windows have other classes.
  const target = event.composedPath()[0] as HTMLInputElement
  return (
    event.isComposing ||
    // Safari ends the composition before the keydown that did it; only the old code tells.
    event.keyCode === 229 ||
    !!target?.isContentEditable ||
    (/^(input|textarea|select)$/.test(target?.localName) && !NOT_TEXT.test(target.type))
  )
}

/** The box as seen in the direction: near edge, far edge, and its extent across. */
function turn({ left, top, right, bottom }: Box, direction: Direction): number[] {
  if (direction === 'right') return [left, right, top, bottom]
  if (direction === 'left') return [-right, -left, top, bottom]
  return direction === 'down' ? [top, bottom, left, right] : [-bottom, -top, left, right]
}

/** What a person calls "the group to the right" of `from`, or null. `from` itself may be among
 * the candidates. If two are equally good, the first one wins. */
export function neighbour<T extends { box: Box }>(
  from: Box,
  candidates: readonly T[],
  direction: Direction,
): T | null {
  const [near, far, low, high] = turn(from, direction)
  let best: T | null = null
  let bestRank = [Infinity]
  for (const candidate of candidates) {
    const [start, end, first, last] = turn(candidate.box, direction)
    const gap = start - far
    const overlap = Math.min(high, last) - Math.max(low, first)
    const ahead = overlap > SLACK
    // In this order it is exactly 0 for `from` itself, also with fractional sizes.
    const along = (start - near + end - far) / 2
    const across = Math.abs(first + last - low - high) / 2
    const centres = Math.hypot(along, across)
    const covers = gap < -SLACK // Floating boxes may. Then the centres tell where it is.
    if (along <= 0 || (covers && !ahead)) continue
    // Such a box comes first if it sticks out on this side, and in proportion to the sizes more
    // so than across. Else it is only better than nothing.
    const sticksOut =
      end - far > SLACK &&
      along * (last - first + high - low) >= across * (end - start + far - near)
    const tier = covers ? (sticksOut ? 0 : 2) : ahead ? 1 : 2
    const distance = covers ? centres : Math.hypot(Math.max(0, gap), ahead ? 0 : overlap)
    // Whole pixels, or the noise of fractional sizes would decide between equal edges.
    const rank = [tier, distance, -overlap, centres].map(Math.round)
    const at = rank.findIndex((value, i) => value !== bestRank[i])
    if (rank[at] < bestRank[at]) {
      best = candidate
      bestRank = rank
    }
  }
  return best
}
