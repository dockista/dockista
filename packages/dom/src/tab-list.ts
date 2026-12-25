import { createRecency } from '@dockista/core'
import type { LayoutEngine, PanelNode, Recency } from '@dockista/core'
import { edgeOf, findIn, parentIn } from '@dockista/core/internal'
import type { FeatureContext, RendererFeature } from './feature'
import { ICONS } from './icons'
import { isTyping, matchesShortcut } from './keys'
import { openMenu } from './menu'
import type { MenuOptions } from './menu'

export interface TabListOptions {
  /** From this many entries on the list has a search field. Default 8. */
  search?: number
  /** The button is in every header, also where all tabs fit. */
  all?: boolean
  /** Opens a list of all panels of the layout, for example 'Mod+E'. */
  shortcut?: string
  /** Tabs that do not fit continue in a new row, up to this many. With tabs at the side these are
   * columns. */
  rows?: number
}

interface List extends Omit<MenuOptions, 'container'> {
  /** Without a title the panels are listed as they are. */
  sections: readonly { title?: string; panels: readonly PanelNode[] }[]
  /** Id of the panel that is open now. */
  current: string | null
  /** The entry Enter opens if nothing else is chosen. */
  start: number
  hint?: (panel: PanelNode) => string
  search?: number
}

const SEARCH_FROM = 8
const WIDTH = 280 // As in tab-list.css.

// Kept as long as the engine, so that the order survives when the layout is mounted again.
const recencies = new WeakMap<LayoutEngine, Recency>()
function recencyOf(engine: LayoutEngine): Recency {
  const known = recencies.get(engine) ?? createRecency(engine)
  recencies.set(engine, known)
  return known
}

const nameOf = (panel: PanelNode): string => panel.title || panel.panelType
/** Without accents and capitals. */
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** A button for the tabs that do not fit into a header. It lists all tabs of the stack. */
export function tabList({ search, all = false, shortcut, rows }: TabListOptions = {}): RendererFeature {
  return (context) => {
    const { root, engine, text } = context
    const headers = new Map<string, HTMLElement>()
    let opened: { close(): void } | null = null
    recencyOf(context.appEngine) // Starts to watch.

    const buttonIn = (header: HTMLElement) => header.querySelector<HTMLElement>(':scope > .dk-controls > .dk-control--tabs')

    function toggle(stackId: string): void {
      if (opened) return opened.close()
      const stack = engine.findNode(stackId)
      const button = buttonIn(headers.get(stackId)!)
      if (stack?.type !== 'stack' || !button) return
      const { activeIndex, groups = [] } = stack
      const current = stack.children[activeIndex]
      // What the app has hidden is not offered.
      const children = stack.children.filter((c) => !c.hidden)
      const others = children.filter((c) => !c.pinned && !c.groupId)
      const sections = [
        { title: text('pinned', 'Pinned'), panels: children.filter((c) => c.pinned) },
        ...groups.map((g) => ({ title: g.title || text('tabGroup', 'Tab group'), panels: children.filter((c) => c.groupId === g.id) })),
        { title: others.length < children.length ? text('otherTabs', 'Other tabs') : undefined, panels: others },
      ]
      opened = openList(context, {
        label: text('tabs', 'Tabs'),
        at: button,
        sections,
        current: current.id,
        start: sections.flatMap((s) => s.panels).indexOf(current),
        search,
        onClose() {
          opened = null
          button.setAttribute('aria-expanded', 'false')
        },
      })
      button.setAttribute('aria-expanded', 'true')
    }

    /** Only reads, and returns what is to be written. */
    function measure(header: HTMLElement): () => void {
      const strip = header.querySelector<HTMLElement>(':scope > .dk-tabs')!
      const button = buttonIn(header)
      // Rows that are too many continue below, a single one to the side. With tabs at the side it
      // is the other way round.
      const [view, content, start, size, scroll] = (strip.getAttribute('aria-orientation') === 'vertical') !== !!rows
        ? ['clientHeight', 'scrollHeight', 'offsetTop', 'offsetHeight', 'scrollTop'] as const
        : ['clientWidth', 'scrollWidth', 'offsetLeft', 'offsetWidth', 'scrollLeft'] as const
      const isClipped = strip[content] > strip[view] + 1
      // The renderer scrolls a single row to the open tab, but not to its row.
      const tab = rows ? strip.querySelector<HTMLElement>('[aria-selected="true"]') : null
      const at = tab ? tab[start] - strip[start] : 0
      const from = strip[scroll]
      const to = tab ? Math.max(Math.min(from, at), at + tab[size] - strip[view]) : from
      return () => {
        // Keeps its place while it is not needed. Otherwise the tabs would get narrower with it,
        // and whether they fit would depend on it.
        if (button) button.style.visibility = all || isClipped ? '' : 'hidden'
        if (to !== from) strip[scroll] = to
      }
    }

    const observer = typeof ResizeObserver === 'function'
      ? new ResizeObserver((entries) => {
          // First all reading, then all writing, or the browser would do the layout once per header.
          for (const write of entries.map((e) => measure(e.target as HTMLElement))) write()
        })
      : null

    function onKey(e: KeyboardEvent): void {
      // A layout inside a panel has its own keys.
      if (e.defaultPrevented || (e.target as Element).closest('.dk-root') !== root || !matchesShortcut(e, shortcut!)) return
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && isTyping(e)) return
      e.preventDefault()
      openPanelList(context, search)
    }
    // The search also opens from the rest of the page, but not out of a text field there. With
    // several layouts the first one takes it.
    function onPageKey(e: KeyboardEvent): void {
      if (e.defaultPrevented || (e.target as Element).closest?.('.dk-root') || !matchesShortcut(e, shortcut!) || isTyping(e)) return
      e.preventDefault()
      openPanelList(context, search)
    }
    if (shortcut) {
      root.addEventListener('keydown', onKey)
      root.ownerDocument.addEventListener('keydown', onPageKey)
    }

    return {
      update(state) {
        for (const [id, header] of headers) {
          // Not isConnected: the whole layout may be off the page and come back.
          if (findIn(state, id)) continue
          observer?.unobserve(header)
          headers.delete(id)
        }
      },
      controls: ({ id, children }) => children.length === 0 ? [] : [{
        name: 'tabs',
        label: text('moreTabs', 'More tabs'),
        icon: ICONS.dropdown,
        run: () => toggle(id),
      }],
      tabs({ id }, strip) {
        const header = strip.parentElement!
        const button = buttonIn(header)
        if (button && !button.hasAttribute('aria-haspopup')) {
          button.setAttribute('aria-haspopup', 'dialog')
          button.setAttribute('aria-expanded', 'false')
          if (observer && !all) button.style.visibility = 'hidden'
        }
        if (rows) {
          header.classList.add('dk-header--rows')
          strip.classList.add('dk-tabs--rows')
          strip.style.setProperty('--dk-tab-rows', `${rows}`)
        }
        const old = headers.get(id)
        if (old) observer?.unobserve(old)
        headers.set(id, header)
        // Reports the header even if its size is the same, once the browser has done the layout for
        // this frame. The header and not the strip, because that is what contains both.
        observer?.observe(header)
      },
      destroy() {
        opened?.close()
        observer?.disconnect()
        root.removeEventListener('keydown', onKey)
        root.ownerDocument.removeEventListener('keydown', onPageKey)
      },
    }
  }
}

/** A list of all panels to jump to, those used last first. It starts at the second one, so that
 * Enter goes back to where the user was before. `search`: see `TabListOptions`. */
export function openPanelList(context: FeatureContext, search?: number): void {
  const { root, engine, text } = context
  engine.flush() // The order is that of the last flush.
  const state = engine.getState()
  const stackOf = (id: string) => {
    const parent = parentIn(state, id)
    return parent?.type === 'stack' ? parent : undefined
  }
  const panels = recencyOf(context.appEngine).list()
    // The app does not show these.
    .map((id) => findIn(state, id) as PanelNode)
    .filter((panel) => !panel.hidden && !stackOf(panel.id)?.hidden)
  const { left, top, width } = root.getBoundingClientRect()
  openList(context, {
    label: text('panels', 'Panels'),
    at: { x: left + (width - WIDTH) / 2, y: top },
    sections: [{ panels }],
    current: state.focusedNodeId,
    start: Math.min(1, panels.length - 1),
    hint(panel) {
      const others = stackOf(panel.id)?.children.filter((c) => c.id !== panel.id && !c.hidden) ?? []
      return others.length ? text('withTabs', 'with {tabs}').replace('{tabs}', () => others.map(nameOf).join(', ')) : ''
    },
    search,
  })
}

/** The focus stays in the search field, or on the list if there is none. Which entry is chosen is
 * said by aria-activedescendant. */
function openList(context: FeatureContext, list: List): { close(): void } {
  const { root, engine, text } = context
  const { sections, search = SEARCH_FROM } = list
  const listId = `dk-list-${engine.instanceId}`
  const doc = root.ownerDocument
  function make(name: string, role?: string, content = ''): HTMLElement {
    const el = doc.createElement('div')
    el.className = `dk-list${name}`
    if (role) el.setAttribute('role', role)
    el.textContent = content
    return el
  }

  const box = make('')
  const options = make('__options', 'listbox')
  options.id = listId
  options.setAttribute('aria-label', list.label)
  const input = sections.reduce((sum, s) => sum + s.panels.length, 0) < search ? null : doc.createElement('input')
  const status = make('__status', 'status')
  const holder = input ?? options
  let found: { id: string; el: HTMLElement }[] = []
  let chosen = 0

  function choose(index: number): void {
    found[chosen]?.el.setAttribute('aria-selected', 'false')
    chosen = index
    const el = found[index]?.el
    if (!el) return holder.removeAttribute('aria-activedescendant')
    el.setAttribute('aria-selected', 'true')
    holder.setAttribute('aria-activedescendant', el.id)
    // The page stays where it is, because the list is always inside the window.
    el.scrollIntoView({ block: 'nearest' })
  }

  function addOption(panel: PanelNode): HTMLElement {
    const el = make('__item', 'option')
    el.id = `${listId}-${found.length}`
    el.setAttribute('aria-selected', 'false')
    if (panel.id === list.current) el.setAttribute('aria-current', 'true')
    el.append(make('__label', undefined, nameOf(panel)))
    const hint = list.hint?.(panel)
    // The space keeps the two apart when they are read out.
    if (hint) el.append(' ', make('__hint', undefined, hint))
    el.addEventListener('click', () => open(panel.id))
    found.push({ id: panel.id, el })
    return el
  }

  function fill(): void {
    const words = plain(input?.value ?? '').split(/\s+/)
    found = []
    options.replaceChildren(...sections.flatMap(({ title, panels }) => {
      const items = panels.filter((p) => words.every((word) => plain(nameOf(p)).includes(word))).map(addOption)
      if (!title || !items.length) return items
      const group = make('__group', 'group')
      group.setAttribute('aria-label', title)
      const heading = make('__title', undefined, title)
      heading.setAttribute('aria-hidden', 'true')
      group.append(heading, ...items)
      return group
    }))
  }

  function open(id: string): void {
    menu.close()
    show(context, id)
  }

  if (input) {
    input.className = 'dk-list__search'
    input.autocomplete = 'off'
    input.spellcheck = false
    input.placeholder = text('search', 'Search')
    input.setAttribute('role', 'combobox')
    input.setAttribute('aria-label', input.placeholder)
    input.setAttribute('aria-controls', listId)
    input.setAttribute('aria-expanded', 'true')
    input.setAttribute('aria-autocomplete', 'list')
    input.addEventListener('input', () => {
      fill()
      choose(0)
      status.textContent = text('results', 'Results: {count}').replace('{count}', `${found.length}`)
    })
    box.append(input)
  } else {
    options.tabIndex = 0
  }
  box.append(options, status)

  // A press on an entry must not take the focus out of the search field.
  options.addEventListener('mousedown', (e) => e.preventDefault())
  box.addEventListener('keydown', (e) => {
    // The Enter that ends the input of an input method. Safari only tells it by the old code.
    if (e.isComposing || e.keyCode === 229) return
    const { key } = e
    const last = found.length - 1
    if (key === 'ArrowDown') choose(chosen < last ? chosen + 1 : 0)
    else if (key === 'ArrowUp') choose(chosen > 0 ? chosen - 1 : last)
    // In the search field these are for the text.
    else if (!input && key === 'Home') choose(0)
    else if (!input && key === 'End') choose(last)
    else if (key === 'Enter' || (!input && key === ' ')) {
      // Not the Enter that opened the list and is still held.
      if (!e.repeat && found[chosen]) open(found[chosen].id)
    } else return
    e.preventDefault()
    e.stopPropagation()
  })

  fill()
  const menu = openMenu([{ element: box }], { ...list, container: root })
  // It is only the frame here. A menu could contain nothing but menu items.
  box.parentElement!.setAttribute('role', 'dialog')
  choose(list.start)
  return menu
}

/** Opens the panel, wherever it is, and gives its tab the focus. */
function show({ root, engine, panel }: FeatureContext, id: string): void {
  panel(id).activate()
  engine.dispatch({ type: 'bringToFront', nodeId: id })
  engine.flush()
  const el = [...root.querySelectorAll<HTMLElement>('.dk-tab, .dk-content')]
    // Without a header the panel itself is the only thing left to focus.
    .find((tab) => (tab.dataset.tabPanel ?? tab.dataset.panelId) === id && tab.closest('.dk-root') === root)
  if (!el) return
  if (el.closest('.dk-covered')) {
    engine.dispatch({ type: 'restore' })
    engine.flush()
  }
  const state = engine.getState()
  const edge = edgeOf(state, parentIn(state, id)?.id ?? '')
  // The same as for the user: a click opens the area, or only shows the panel if it hides again.
  if (edge && state.edges[edge]!.collapsed) el.click()
  el.focus()
}
