import type { DropPosition, LayoutState, PanelNode, StackNode } from '@dockista/core'
import { edgeOf, findIn, parentIn, stacksOf } from '@dockista/core/internal'
import type { FeatureContext, FeatureInstance, RendererFeature } from './feature'
import { isTyping, matchesShortcut, neighbour } from './keys'
import type { Box, Direction } from './keys'

export type KeyAction =
  | 'nextTab' | 'prevTab' | 'nextGroup' | 'prevGroup'
  | 'groupLeft' | 'groupRight' | 'groupUp' | 'groupDown'
  | 'move' | 'float' | 'maximize' | 'pin'

/** Not among them on purpose: Ctrl+Tab and Ctrl+PageDown, which browsers keep for themselves,
 * and anything with brackets, which many keyboards only type with AltGr. */
export const DEFAULT_KEYMAP: Readonly<Record<KeyAction, string | null>> = {
  nextTab: 'Ctrl+Alt+PageDown',
  prevTab: 'Ctrl+Alt+PageUp',
  nextGroup: 'F6',
  prevGroup: 'Shift+F6',
  groupLeft: 'Ctrl+Alt+ArrowLeft',
  groupRight: 'Ctrl+Alt+ArrowRight',
  groupUp: 'Ctrl+Alt+ArrowUp',
  groupDown: 'Ctrl+Alt+ArrowDown',
  move: 'Ctrl+F7',
  float: 'Ctrl+Shift+F7',
  maximize: 'Ctrl+F10',
  pin: null,
}

export interface KeyboardOptions {
  /** Changes single shortcuts. null switches one off. */
  keymap?: Partial<Record<KeyAction, string | null>>
}

/** Shortcuts for tabs and groups, and docking without a mouse. */
export function keyboard(options: KeyboardOptions = {}): RendererFeature {
  return (context) => createKeyboard(context, { ...DEFAULT_KEYMAP, ...options.keymap })
}

/** A panel on its way to another place. */
interface Move {
  panel: PanelNode
  stack: StackNode
  /** null while the group is still being chosen. */
  position: DropPosition | null
  /** Beside the whole layout instead of beside the group. */
  outer: boolean
}

const ARROWS: Record<string, Direction> = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
}
const SIDE = { left: 'left', right: 'right', up: 'top', down: 'bottom' } as const
const OPPOSITE: Record<string, DropPosition> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }

function createKeyboard(context: FeatureContext, keymap: Record<KeyAction, string | null>): FeatureInstance {
  const { root, engine, text } = context
  const doc = root.ownerDocument
  const scope = root.getRootNode() as Document | ShadowRoot
  const actions = Object.keys(keymap) as KeyAction[]
  let move: Move | null = null

  const preview = doc.createElement('div')
  preview.className = 'dk-drop-indicator'
  // Shows what to press, and says it. It is there from the start, because screen readers often
  // miss a region that appears together with its text.
  const hint = doc.createElement('div')
  hint.className = 'dk-move-hint'
  hint.setAttribute('role', 'status')
  root.append(preview, hint)

  const elementOf = (stackId: string): HTMLElement | null =>
    [...root.querySelectorAll<HTMLElement>('.dk-stack')].find((el) => el.dataset.nodeId === stackId) ?? null

  /** What can be reached now: a maximized stack covers the main layout, not the windows. */
  function reachable(state: LayoutState): StackNode[] {
    const stacks = stacksOf(state).filter((s) => !s.hidden)
    const { maximizedNodeId } = state
    if (!maximizedNodeId) return stacks
    const windows = new Set(state.floating.flatMap((g) => stacksOf({ ...state, root: g.root, floating: [], edges: {} })))
    return stacks.filter((s) => s.id === maximizedNodeId || windows.has(s))
  }

  /** The stack that has the focus, or had it last. */
  function currentStack(state: LayoutState): StackNode | undefined {
    const el = scope.activeElement?.closest<HTMLElement>('.dk-stack')
    const focused = state.focusedNodeId === null ? null : parentIn(state, state.focusedNodeId)
    const node = (el?.dataset.nodeId && findIn(state, el.dataset.nodeId)) || focused || reachable(state)[0]
    return node?.type === 'stack' ? node : undefined
  }

  function focusTab(panelId: string): void {
    // Drawn first, because the tab may be in a new place.
    engine.dispatch({ type: 'focusPanel', nodeId: panelId })
    engine.flush()
    const isIts = (el: HTMLElement): boolean => (el.dataset.tabPanel ?? el.dataset.panelId) === panelId
    // Without a header the panel itself is the only thing left to focus.
    ;[...root.querySelectorAll<HTMLElement>('.dk-tab, .dk-content')].find(isIts)?.focus()
  }

  function focusStack(stack: StackNode | null | undefined): void {
    const panel = stack?.children[stack.activeIndex]
    if (panel) focusTab(panel.id)
  }

  function stepTab(stack: StackNode, by: number): void {
    const folded = new Set(stack.groups?.filter((g) => g.collapsed).map((g) => g.id))
    const open = stack.children[stack.activeIndex]
    const tabs = stack.children.filter((c) => c === open || !folded.has(c.groupId ?? ''))
    const next = tabs[(tabs.indexOf(open) + by + tabs.length) % tabs.length]
    if (!next || next === open) return
    engine.dispatch({ type: 'setActivePanel', stackId: stack.id, panelId: next.id })
    focusTab(next.id)
  }

  function boxOf(stackId: string): Box {
    return elementOf(stackId)?.getBoundingClientRect() ?? new DOMRect()
  }

  function beside(stack: StackNode, direction: Direction, among: readonly StackNode[]): StackNode | undefined {
    const candidates = among.filter((s) => s.id !== stack.id).map((s) => ({ stack: s, box: boxOf(s.id) }))
    return neighbour(boxOf(stack.id), candidates, direction)?.stack
  }

  function run(action: KeyAction): void {
    const state = engine.getState()
    const stack = currentStack(state)
    if (!stack) return
    const panel = stack.children[stack.activeIndex]
    const all = reachable(state)
    const step = (by: number): void => {
      focusStack(all[(all.findIndex((s) => s.id === stack.id) + by + all.length) % all.length])
    }
    switch (action) {
      case 'nextTab': return stepTab(stack, 1)
      case 'prevTab': return stepTab(stack, -1)
      case 'nextGroup': return step(1)
      case 'prevGroup': return step(-1)
      case 'groupLeft': return focusStack(beside(stack, 'left', all))
      case 'groupRight': return focusStack(beside(stack, 'right', all))
      case 'groupUp': return focusStack(beside(stack, 'up', all))
      case 'groupDown': return focusStack(beside(stack, 'down', all))
      case 'maximize':
        engine.dispatch(state.maximizedNodeId ? { type: 'restore' } : { type: 'maximize', nodeId: stack.id })
        return focusStack(stack)
    }
    if (!panel || state.settings.locked) return
    if (action === 'pin') {
      engine.dispatch({ type: 'updatePanel', nodeId: panel.id, patch: { pinned: !panel.pinned } })
    } else if (action === 'float') {
      engine.dispatch({ type: 'floatNode', nodeId: panel.id })
    } else if (panel.movable !== false) {
      return show({ panel, stack, position: null, outer: false })
    }
    focusTab(panel.id)
  }

  // ---- moving a panel

  const targets = (state: LayoutState): StackNode[] =>
    reachable(state).filter((s) => s.locked !== 'no-drop' || s.id === move?.stack.id)

  function show(next: Move | null): void {
    move = next
    preview.classList.toggle('dk-drop-indicator--visible', next !== null)
    if (!next) {
      hint.textContent = ''
      return
    }
    const { panel, stack, position, outer } = next
    const fill = (template: string): string => template
      .replace('{panel}', panel.title)
      .replace('{group}', stack.children[stack.activeIndex]?.title ?? '')
      .replace('{side}', text(`side.${position}`, position ?? ''))
    hint.textContent = fill(
      position === null
        ? text('move.group', 'Move {panel} to the group of {group}. Arrow keys: other group. Enter: choose. Escape: cancel.')
        : outer
          ? text('move.outer', '{panel}: {side} of the whole layout. Enter: dock. Escape: back.')
          : position === 'tab'
            ? text('move.tab', '{panel}: as a tab next to {group}. Arrow keys: beside it. Shift and arrow keys: side of the layout. Enter: dock. Escape: back.')
            : text('move.side', '{panel}: {side} of {group}. Enter: dock. Escape: back.'),
    )

    const origin = root.getBoundingClientRect()
    const { left, top, right, bottom } = outer ? origin : boxOf(stack.id)
    // Beside the layout it gets a third, beside a group half of it.
    const share = outer ? 1 / 3 : 1 / 2
    const width = (right - left) * (position === 'left' || position === 'right' ? share : 1)
    const height = (bottom - top) * (position === 'top' || position === 'bottom' ? share : 1)
    preview.style.left = `${(position === 'right' ? right - width : left) - origin.left}px`
    preview.style.top = `${(position === 'bottom' ? bottom - height : top) - origin.top}px`
    preview.style.width = `${width}px`
    preview.style.height = `${height}px`
  }

  function onMoveKey(current: Move, e: KeyboardEvent): void {
    const { stack, position, outer } = current
    const state = engine.getState()
    const direction = ARROWS[e.key]
    if (e.key === 'Escape') show(position === null ? null : { ...current, position: null, outer: false })
    else if (e.key === 'Enter') {
      if (position !== null) drop(current, position)
      // The middle of a locked group takes nothing, and some take nothing at all.
      else if (stack.locked !== 'no-drop') show({ ...current, position: stack.locked ? 'right' : 'tab' })
    } else if (!direction) return
    else if (position === null) {
      const next = beside(stack, direction, targets(state))
      if (next) show({ ...current, stack: next })
    } else {
      const side = SIDE[direction]
      if (e.shiftKey) show({ ...current, position: side, outer: state.root !== null })
      else if (edgeOf(state, stack.id)) return
      // Back to the middle, unless nothing may be dropped there.
      else if (!outer && OPPOSITE[position] === side && !stack.locked) show({ ...current, position: 'tab' })
      else show({ ...current, position: side, outer: false })
    }
  }

  function drop({ panel, stack, outer }: Move, position: DropPosition): void {
    show(null)
    const { root: main } = engine.getState()
    const target = outer && main ? main.id : stack.id
    // As a tab where it already is: nothing to do.
    if (position !== 'tab' || !stack.children.some((c) => c.id === panel.id)) {
      engine.dispatch({ type: 'moveNode', sourceId: panel.id, targetId: target, position })
    }
    focusTab(panel.id)
  }

  // Until the move is done all keys belong to it, before any panel sees them.
  function onKeyFirst(e: KeyboardEvent): void {
    if (!move) return
    e.preventDefault()
    e.stopPropagation()
    onMoveKey(move, e)
  }

  // The panels come first here: what one of them handles is not a shortcut of the layout.
  function onKey(e: KeyboardEvent): void {
    // A layout inside a panel has its own keys.
    if (e.defaultPrevented || (e.target as Element).closest('.dk-root') !== root) return
    if (e.key.length === 1 && isTyping(e)) return
    const action = actions.find((a) => keymap[a] && matchesShortcut(e, keymap[a]))
    if (!action) return
    e.preventDefault()
    run(action)
  }
  const cancel = (): void => { if (move) show(null) }

  root.addEventListener('keydown', onKeyFirst, true)
  root.addEventListener('keydown', onKey)
  root.addEventListener('pointerdown', cancel, true)

  return {
    update(state) {
      if (!move) return
      // The layout changed under it, for example because the app closed a panel.
      const stack = findIn(state, move.stack.id)
      if (findIn(state, move.panel.id) && stack?.type === 'stack') show({ ...move, stack })
      else show(null)
    },
    destroy() {
      root.removeEventListener('keydown', onKeyFirst, true)
      root.removeEventListener('keydown', onKey)
      root.removeEventListener('pointerdown', cancel, true)
      preview.remove()
      hint.remove()
    },
  }
}
