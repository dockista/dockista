export interface MenuItem {
  label: string
  /** Called after the menu has closed and given the focus back. */
  run: () => void
  disabled?: boolean
  /** Set it, to true or false, for an entry that can be on or off. */
  checked?: boolean
  icon?: () => Element
  /** Shown only. Handling the keys is up to the app. */
  shortcut?: string
}

/** Controls in an `element` are reached with the arrow keys and keep all other keys except
 * Tab and Escape. */
export type MenuEntry = MenuItem | 'separator' | { element: HTMLElement }

export interface MenuOptions {
  /** Accessible name. */
  label: string
  /** Viewport point, or an element to open below. A press on that element does not close
   * the menu, so that a button can do so itself instead of opening it again. */
  at: { x: number; y: number } | Element
  /** The menu is appended here so that it inherits the theme variables. */
  container: HTMLElement
  onClose?: () => void
}

const CONTROLS = ':is(a[href], button, input, select, textarea, [tabindex]):not(:disabled)'
const TYPEAHEAD_MS = 500
// Closes the menu that is open in a container, for a second one that is opened from code.
const closers = new WeakMap<HTMLElement, () => void>()

export function openMenu(entries: readonly MenuEntry[], options: MenuOptions): { close(): void } {
  const { at, container } = options
  const doc = container.ownerDocument
  const root = container.getRootNode() as Document | ShadowRoot
  const menu = doc.createElement('div')
  // The items and what typing finds them by.
  const items = new Map<HTMLElement, string>()

  function add(parent: Element, className: string, content: string | Element = ''): HTMLElement {
    const el = doc.createElement('div')
    el.className = className
    el.append(content)
    parent.append(el)
    return el
  }

  function addItem(item: MenuItem): void {
    const el = add(menu, 'dk-menu__item')
    items.set(el, item.label.toLowerCase())
    el.tabIndex = -1
    el.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemcheckbox')
    if (item.checked !== undefined) el.setAttribute('aria-checked', String(item.checked))
    if (item.disabled) el.setAttribute('aria-disabled', 'true')
    const icon = guard('icon', () => item.icon?.())
    if (icon) add(el, 'dk-menu__icon', icon).setAttribute('aria-hidden', 'true')
    add(el, 'dk-menu__label', item.label)
    if (item.shortcut) add(el, 'dk-menu__shortcut', item.shortcut)
    el.addEventListener('click', () => {
      if (item.disabled) return
      close()
      guard('run', () => item.run())
    })
  }

  let separate = false
  for (const entry of entries) {
    if (entry === 'separator') {
      separate = menu.hasChildNodes()
      continue
    }
    if (separate) add(menu, 'dk-menu__separator').setAttribute('role', 'separator')
    separate = false
    if ('element' in entry) menu.append(entry.element)
    else addItem(entry)
  }
  if (!menu.hasChildNodes()) return { close() {} }
  closers.get(container)?.()

  const focused = (): Element | null => root.activeElement ?? doc.activeElement
  let before = focused() as HTMLElement | null
  // Of a web component only the host is known out here, which cannot take the focus back.
  while (before?.shadowRoot?.activeElement) {
    before = before.shadowRoot.activeElement as HTMLElement
  }
  const open = new AbortController()
  const capture = { capture: true, signal: open.signal }

  function close(): void {
    if (open.signal.aborted) return
    open.abort()
    closers.delete(container)
    const now = focused()
    // Something else may have taken the focus while the menu was open.
    if (before?.isConnected && (now === doc.body || menu.contains(now))) {
      before.focus({ preventScroll: true })
    }
    menu.remove()
    guard('onClose', () => options.onClose?.())
  }

  // A hidden control cannot take the focus, so the arrow keys would never get past it.
  const findStops = (): HTMLElement[] =>
    [...menu.querySelectorAll<HTMLElement>(CONTROLS)].filter((el) => el.getClientRects().length)

  let typed = ''
  let typedAt = 0
  function search(from: HTMLElement, key: string): HTMLElement | undefined {
    if (Date.now() - typedAt > TYPEAHEAD_MS) typed = ''
    typedAt = Date.now()
    const all = [...items.keys()]
    // Without a match for all letters the last one starts a new search.
    for (const text of [typed + key, key]) {
      typed = text
      // More letters may still mean the current item, a single one means the next.
      const start = Math.max(0, all.indexOf(from) + (text.length > 1 ? 0 : 1))
      const hit = [...all.slice(start), ...all].find((el) => items.get(el)!.startsWith(text))
      if (hit) return hit
    }
  }

  function onKey(e: KeyboardEvent): void {
    // The input method needs these keys, to choose a character or to cancel.
    if (e.isComposing) return
    const from = e.target as HTMLElement
    const stops = findStops()
    const index = stops.indexOf(from)
    let next: HTMLElement | undefined
    if (e.key === 'Tab') close()
    else if (e.key === 'ArrowDown') next = stops[(index + 1) % stops.length]
    else if (e.key === 'ArrowUp') next = stops.at(index > 0 ? index - 1 : -1)
    else if (from !== menu && !items.has(from)) return
    else if (e.key === 'Home') next = stops[0]
    else if (e.key === 'End') next = stops.at(-1)
    else {
      const letter = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey
      if (letter) next = search(from, e.key.toLowerCase())
      // Space counts as a letter while it leads to an item, as in "close all".
      if (!next && (e.key === 'Enter' || e.key === ' ')) {
        // Not the Enter that opened the menu and is still held.
        if (!e.repeat) from.click()
      } else if (!letter) return
    }
    consume(e)
    next?.focus()
  }

  function onEscape(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || e.isComposing) return
    consume(e)
    close()
  }

  function onPress(e: PointerEvent): void {
    const path = e.composedPath()
    // The path leaves out what is in a closed shadow tree, a hit test from in there does not.
    const isIn = (el: Element): boolean =>
      path.includes(el) || el.contains(root.elementFromPoint(e.clientX, e.clientY))
    if (!isIn(menu) && !('contains' in at && isIn(at))) close()
  }

  menu.className = 'dk-menu'
  menu.tabIndex = -1
  menu.setAttribute('role', 'menu')
  menu.setAttribute('aria-label', options.label)
  // The popover is for the top layer only. With "auto" the browser closes it when the button
  // is released, and on macOS, Linux and touch that is the very press that opened the menu.
  menu.setAttribute('popover', 'manual')
  menu.addEventListener('keydown', onKey)
  menu.addEventListener('contextmenu', consume)
  doc.addEventListener('keydown', onEscape, capture)
  doc.addEventListener('pointerdown', onPress, capture)
  // A press in an iframe stays in there, but it takes the focus from the window.
  doc.defaultView?.addEventListener('blur', close, { signal: open.signal })
  container.append(menu)
  closers.set(container, close)
  menu.showPopover?.()

  const anchor = 'getBoundingClientRect' in at
    ? at.getBoundingClientRect()
    : { left: at.x, right: at.x, top: at.y, bottom: at.y }
  const { width, height } = menu.getBoundingClientRect()
  // The window without the scrollbars of the page, which would cover the menu.
  const { clientWidth, clientHeight } = doc.scrollingElement ?? doc.documentElement
  menu.style.left = place(anchor.left, anchor.right, width, clientWidth)
  menu.style.top = place(anchor.bottom, anchor.top, height, clientHeight)

  const enabled = [...items.keys()].find((el) => !el.hasAttribute('aria-disabled'))
  const first = enabled ?? findStops()[0] ?? menu
  first.focus()
  return { close }
}

/** From `after` on if there is room, else up to `before`, else as near as the window allows. */
function place(after: number, before: number, size: number, max: number): string {
  const start = after + size > max && before >= size ? before - size : after
  return `${Math.max(0, Math.min(start, max - size))}px`
}

function consume(e: Event): void {
  e.preventDefault()
  e.stopPropagation()
}

function guard<T>(name: string, callback: () => T): T | undefined {
  try {
    return callback()
  } catch (err) {
    console.error(`[dockista] menu ${name} threw:`, err)
  }
}
