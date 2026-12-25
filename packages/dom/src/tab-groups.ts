import type { LayoutEngine, PanelNode, StackNode, TabGroup } from '@dockista/core'
import { stacksOf } from '@dockista/core/internal'
import { setAttr } from './accessibility'
import type { FeatureContext, RendererFeature } from './feature'
import { isRtl } from './geometry'
import { openMenu } from './menu'
import type { MenuEntry } from './menu'

/** The names `TabGroup.color` can have besides any CSS colour. Each stands for the CSS variable
 * `--dk-group-<name>`, which a theme may change. */
export const GROUP_COLORS = ['blue', 'red', 'orange', 'green', 'cyan', 'purple', 'pink', 'grey'] as const

export interface TabGroupsOptions {
  /** The menu of a group. Gets the usual entries and returns the ones to show. An empty list
   * shows nothing, not even the menu of the browser. */
  menu?: (group: TabGroup, stack: StackNode, entries: readonly MenuEntry[]) => readonly MenuEntry[]
  /** Draws what is in the button of a group, instead of its title. Called with the same element
   * whenever the tabs are drawn. The button keeps the title as its accessible name. */
  render?: (group: TabGroup, el: HTMLElement) => void
}

type Text = FeatureContext['text']

const isColorName = (color: string | undefined): boolean => (GROUP_COLORS as readonly (string | undefined)[]).includes(color)

const colorLabel = (name: string, text: Text): string => text(`color.${name}`, name[0].toUpperCase() + name.slice(1))

/** Without a title a group is told apart by its colour, so that is what its name says. */
function nameOf({ title, color }: TabGroup, text: Text): string {
  return title || text('tabGroup', 'Tab group') + (isColorName(color) ? ` ${colorLabel(color!, text)}` : '')
}

/** Hands the colour to the stylesheet. One that is not valid counts as none. */
function paint(el: HTMLElement, color = ''): void {
  const isValid = typeof CSS === 'undefined' || !CSS.supports || CSS.supports('color', color)
  const value = isColorName(color) ? `var(--dk-group-${color})` : isValid ? color : ''
  if (el.style.getPropertyValue('--dk-tab-group-color') !== value) el.style.setProperty('--dk-tab-group-color', value)
}

function find(engine: LayoutEngine, id: string): { stack: StackNode; group: TabGroup } | undefined {
  for (const stack of stacksOf(engine.getState())) {
    const group = stack.groups?.find((g) => g.id === id)
    if (group) return { stack, group }
  }
}

/** Changes a group. null dissolves it, its tabs stay. */
function change(engine: LayoutEngine, id: string, patch: Partial<TabGroup> | null): void {
  const stack = find(engine, id)?.stack
  if (!stack) return
  const groups = stack.groups!.flatMap((g) => (g.id !== id ? g : patch ? { ...g, ...patch } : []))
  engine.dispatch({ type: 'updateStack', nodeId: stack.id, patch: { groups } })
}

/** Entries for the menu of a tab, to put its panel into a tab group or to take it out. */
export function tabGroupItems(
  panel: PanelNode, stack: StackNode, { engine, text }: Pick<FeatureContext, 'engine' | 'text'>,
): MenuEntry[] {
  const disabled = engine.getState().settings.locked
  const groups = stack.groups ?? []
  const put = (group: Partial<TabGroup>) => () => engine.dispatch({ type: 'groupPanels', panelIds: [panel.id], group })
  const items: MenuEntry[] = [{
    label: text('newGroup', 'Add to new group'),
    disabled,
    run: put({ color: GROUP_COLORS.find((name) => groups.every((g) => g.color !== name)) ?? GROUP_COLORS[0] }),
  }]
  for (const group of groups) {
    if (group.id === panel.groupId) continue
    items.push({
      label: text('addToGroup', 'Add to {group}').replace('{group}', () => nameOf(group, text)),
      disabled,
      icon: () => {
        const dot = document.createElement('span')
        dot.className = 'dk-group-dot'
        paint(dot, group.color)
        return dot
      },
      run: put({ id: group.id }),
    })
  }
  if (panel.groupId) {
    items.push({
      label: text('leaveGroup', 'Remove from group'),
      disabled,
      run: () => engine.dispatch({ type: 'updatePanel', nodeId: panel.id, patch: { groupId: undefined } }),
    })
  }
  return items
}

/** Tab groups: a button in front of the tabs of each group folds them, and has a menu for the
 * name and the colour. */
export function tabGroups(options: TabGroupsOptions = {}): RendererFeature {
  return ({ root, engine, requestClose, text }) => {
    const doc = root.ownerDocument
    // By group id. The drag system holds on to the element, also when the group moves.
    const chips = new Map<string, HTMLElement>()
    let wasDragged = false

    function createChip(id: string): HTMLElement {
      const chip = doc.createElement('button')
      chip.type = 'button'
      chip.className = 'dk-tab-group'
      chip.dataset.tabGroup = id
      const content = doc.createElement('span')
      if (!options.render) content.className = 'dk-tab-group__title'
      chip.append(content)
      chip.addEventListener('pointerdown', () => { wasDragged = false })
      chip.addEventListener('click', (e) => {
        // A drag ends with a click, too. One from the keyboard has no detail.
        if (!wasDragged || !e.detail) fold(id)
      })
      chip.addEventListener('contextmenu', (e) => {
        e.preventDefault()
        showMenu(chip, id, e)
      })
      return chip
    }

    const fold = (id: string): void => change(engine, id, { collapsed: !find(engine, id)?.group.collapsed })

    function showMenu(chip: HTMLElement, id: string, e: MouseEvent): void {
      const found = find(engine, id)
      if (!found) return
      const { stack, group } = found
      const { locked } = engine.getState().settings

      const input = doc.createElement('input')
      input.className = 'dk-tab__input dk-group-title'
      input.value = group.title
      input.setAttribute('aria-label', text('rename', 'Rename'))
      const oldTitle = input.value
      input.addEventListener('keydown', (key) => {
        if (key.key === 'Enter' && !key.isComposing) menu.close()
      })
      // However the menu closes, a new title is saved, except with Escape. The menu keeps that
      // key to itself, only the window sees it earlier.
      const onEscape = (key: KeyboardEvent): void => {
        if (key.key === 'Escape' && !key.isComposing) input.value = oldTitle
      }

      const colors = doc.createElement('div')
      colors.className = 'dk-group-colors'
      colors.setAttribute('role', 'group')
      colors.setAttribute('aria-label', text('color', 'Color'))
      const swatches = GROUP_COLORS.map((color) => {
        const swatch = doc.createElement('button')
        swatch.type = 'button'
        swatch.className = 'dk-group-dot'
        swatch.title = colorLabel(color, text)
        swatch.setAttribute('role', 'menuitemradio')
        swatch.setAttribute('aria-checked', String(color === group.color))
        swatch.setAttribute('aria-label', swatch.title)
        paint(swatch, color)
        swatch.addEventListener('click', () => {
          menu.close()
          change(engine, id, { color })
        })
        return swatch
      })
      colors.append(...swatches)
      // Up and down are up to the menu.
      colors.addEventListener('keydown', (key) => {
        const by = { ArrowRight: 1, ArrowLeft: -1 }[key.key]
        if (!by) return
        key.preventDefault()
        const at = swatches.indexOf(key.target as HTMLButtonElement) + (isRtl(colors) ? -by : by)
        swatches.at(at % swatches.length)!.focus()
      })

      const closing = stack.children.filter((c) => c.groupId === id && c.closable !== false).map((c) => c.id)
      const entries: MenuEntry[] = [
        ...(locked ? [] : [{ element: input }, { element: colors }, 'separator' as const]),
        { label: group.collapsed ? text('expand', 'Expand') : text('collapse', 'Collapse'), run: () => fold(id) },
        { label: text('ungroup', 'Ungroup'), disabled: locked, run: () => change(engine, id, null) },
        {
          label: text('closeGroup', 'Close group'),
          disabled: locked || stack.closable === false || closing.length === 0,
          run: () => requestClose(closing),
        },
      ]
      const menu = openMenu(options.menu?.(group, stack, entries) ?? entries, {
        label: nameOf(group, text),
        // From the keyboard the event has no useful position.
        at: e.button === 2 || e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : chip,
        container: root,
        onClose() {
          doc.defaultView!.removeEventListener('keydown', onEscape, true)
          if (input.value !== oldTitle) change(engine, id, { title: input.value.trim() })
        },
      })
      // The app may have left it out.
      if (input.isConnected) doc.defaultView!.addEventListener('keydown', onEscape, true)
    }

    function drawChip(group: TabGroup, tab: HTMLElement): HTMLElement {
      const chip = chips.get(group.id) ?? createChip(group.id)
      chips.set(group.id, chip)
      const before = tab.previousElementSibling
      // What came between them moves instead of the chip, which would lose the focus.
      if (before && before !== chip && before.previousElementSibling === chip) chip.before(before)
      else if (before !== chip) tab.before(chip)
      paint(chip, group.color)
      const name = nameOf(group, text)
      setAttr(chip, 'title', name) // a long title is cut off
      setAttr(chip, 'aria-label', name)
      setAttr(chip, 'aria-expanded', String(!group.collapsed))
      const content = chip.firstElementChild as HTMLElement
      if (options.render) options.render(group, content)
      else if (content.textContent !== group.title) content.textContent = group.title
      return chip
    }

    function markTab(tab: HTMLElement, group?: TabGroup): void {
      tab.classList.toggle('dk-tab--grouped', group !== undefined)
      paint(tab, group?.color)
    }

    // A tablist may contain nothing but tabs, and the buttons of the groups have to lie between
    // them. So the strip becomes a toolbar, and the tablist an empty element in it that owns
    // the tabs with aria-owns. Screen readers then find the buttons next to the tabs, and count
    // only the tabs.
    function setRoles(strip: HTMLElement, tabs: readonly HTMLElement[]): void {
      let list = strip.querySelector(':scope > .dk-tablist')
      if (tabs.length === 0) {
        if (list) strip.setAttribute('role', 'tablist')
        return list?.remove()
      }
      if (!list) {
        list = doc.createElement('span')
        list.className = 'dk-tablist'
        list.setAttribute('role', 'tablist')
        list.setAttribute('aria-label', strip.getAttribute('aria-label') ?? '')
        strip.prepend(list)
        strip.setAttribute('role', 'toolbar')
      }
      setAttr(list, 'aria-orientation', strip.getAttribute('aria-orientation') ?? 'horizontal')
      setAttr(list, 'aria-owns', tabs.map((tab) => tab.id).join(' '))
    }

    return {
      update(state) {
        if (chips.size === 0) return
        const ids = new Set(stacksOf(state).flatMap((s) => s.groups ?? []).map((g) => g.id))
        for (const id of chips.keys()) if (!ids.has(id)) chips.delete(id)
      },
      tabs(stack, strip, tabs) {
        // The sections of an accordion lie below each other, with the panels between them.
        const groups = new Map((stack.mode === 'accordion' ? [] : stack.groups ?? []).map((g) => [g.id, g]))
        setRoles(strip, groups.size > 0 ? tabs : [])
        for (const chip of strip.querySelectorAll<HTMLElement>(':scope > .dk-tab-group')) {
          if (!groups.has(chip.dataset.tabGroup!)) chip.remove()
        }
        let chip: HTMLElement | undefined
        tabs.forEach((tab, i) => {
          const { groupId } = stack.children[i]
          const group = groups.get(groupId ?? '')
          if (group && stack.children[i - 1]?.groupId !== groupId) chip = drawChip(group, tab)
          markTab(tab, group)
          // The open tab stays: it is in a folded group only if there is no other to show, and
          // without it nothing would name the panel.
          const hidden = stack.children[i].hidden === true || (group?.collapsed === true && i !== stack.activeIndex)
          if (tab.hidden === hidden) return
          if (hidden && (root.getRootNode() as Document | ShadowRoot).activeElement === tab) chip?.focus({ preventScroll: true })
          tab.hidden = hidden
        })
      },
      dragEnd() {
        wasDragged = true
      },
      destroy() {
        for (const chip of chips.values()) {
          const strip = chip.parentElement
          chip.remove()
          if (!strip) continue
          setRoles(strip, [])
          for (const tab of strip.querySelectorAll<HTMLElement>(':scope > .dk-tab--grouped')) {
            markTab(tab)
            const panel = engine.findNode(tab.dataset.tabPanel!)
            tab.hidden = panel?.type === 'panel' && panel.hidden === true
          }
        }
        chips.clear()
      },
    }
  }
}
