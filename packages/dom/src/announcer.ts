import type { LayoutEngine, LayoutNode, LayoutState, PanelNode, StackNode } from '@dockista/core'
import type { RendererFeature } from './feature'

/** A function that returns '' silences its event. `title` can stand for several panels, for
 * example 'A, B, C +2'. The parts of one message are joined with '. '. */
export interface AnnouncerMessages {
  opened(title: string): string
  closed(title: string): string
  /** `to` is the title of the tab that was open in the target stack, or '' for a new place. */
  moved(title: string, to: string): string
  maximized(title: string): string
  restored(): string
}

export const DEFAULT_ANNOUNCEMENTS: AnnouncerMessages = {
  opened: (title) => `Opened ${title}`,
  closed: (title) => `Closed ${title}`,
  moved: (title, to) => (to ? `Moved ${title} to ${to}` : `Moved ${title}`),
  maximized: (title) => `Maximized ${title}`,
  restored: () => 'Restored',
}

export interface AnnouncerOptions {
  messages?: Partial<AnnouncerMessages>
  /** Own live region of the app instead of the built-in one. */
  announce?: (message: string, politeness: 'polite' | 'assertive') => void
}

export interface Announcer {
  say(message: string, politeness?: 'polite' | 'assertive'): void
  destroy(): void
}

// `path` starts with 0 (the main layout), 'edge left' (a floating group may have the id 'left')
// or the id of the floating group. Then come the ids down to the panel, with the index of each
// child between.
interface Place { panel: PanelNode; stack?: StackNode; path: readonly (string | number)[] }

/** Tells screen readers what changed in the layout: opened, closed, moved, maximized. */
export function announcer(options: AnnouncerOptions = {}): RendererFeature {
  return ({ root, engine }) => {
    const { destroy } = createAnnouncer(root, engine, options)
    return { update() {}, destroy }
  }
}

/** The same for use without the renderer. Speaks once per flush. */
export function createAnnouncer(
  root: HTMLElement, engine: LayoutEngine, options: AnnouncerOptions = {},
): Announcer {
  // Created up front: a region that appears together with its text is often not read.
  const regions = (options.announce ? [] : ['status', 'alert']).map((role) => addRegion(root, role))
  const text = <K extends keyof AnnouncerMessages>(key: K): AnnouncerMessages[K] =>
    options.messages?.[key] ?? DEFAULT_ANNOUNCEMENTS[key]
  let last = engine.getState()

  function say(message: string, politeness: 'polite' | 'assertive' = 'polite'): void {
    if (!message) return
    const region = regions[politeness === 'polite' ? 0 : 1]
    // The same text again would be no change, and only changes are read.
    if (region) region.textContent = region.textContent === message ? `${message}\u00a0` : message
    else guard('announce callback', () => options.announce?.(message, politeness))
  }

  const unsubscribe = engine.subscribe((state, commands) => {
    const previous = last
    last = state
    if (commands.some((c) => c.type === 'loadLayout')) return
    const before = placesIn(previous)
    const after = placesIn(state)
    const opened = [...after.values()].filter((p) => !before.has(p.panel.id))
    const closed: Place[] = []
    const moved = new Map<string, Place[]>()
    for (const [id, place] of before) {
      const { stack, path } = place
      const now = after.get(id)
      // A detached panel is still open somewhere else, for example in another window.
      if (!now && !commands.some((c) => c.type === 'detachNode' && path.includes(c.nodeId))) {
        closed.push(place)
        continue
      }
      // A tab among its neighbours, or a stack that keeps its id: only the command can tell
      // which one moved and which ones made room.
      const taken = commands.some((c) => {
        const source = c.type === 'moveNode' ? c.sourceId : c.type === 'moveToEdge' && c.nodeId
        return source && (path.includes(source) || now?.panel.groupId === source)
      })
      const to = now?.stack?.id
      // A lone panel without a stack gets one when it has a neighbour. That is no move.
      const otherStack = stack && to && stack.id !== to
      if (path[0] !== now?.path[0] || otherStack || (taken && String(path) !== String(now.path))) {
        const target = to === stack?.id ? '' : openTab(before, to)
        moved.set(target, [...(moved.get(target) ?? []), now ?? place])
      }
    }

    const parts: (string | undefined)[] = []
    const add = (part: () => string): void => { parts.push(guard('announcer message', part)) }
    if (closed.length) add(() => text('closed')(titles(closed)))
    if (opened.length) add(() => text('opened')(titles(opened)))
    for (const [to, places] of moved) add(() => text('moved')(titles(places), to))
    const id = state.maximizedNodeId
    if (id !== previous.maximizedNodeId) {
      add(() => (id === null ? text('restored')() : text('maximized')(openTab(after, id))))
    }
    say(parts.filter(Boolean).join('. '))
  })

  return {
    say,
    destroy() {
      unsubscribe()
      for (const region of regions) region.remove()
    },
  }
}

function addRegion(root: HTMLElement, role: string): HTMLElement {
  const el = root.ownerDocument.createElement('div')
  el.setAttribute('role', role)
  Object.assign(el.style, {
    position: 'absolute', top: '0', left: '0', width: '1px', height: '1px',
    overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap',
  })
  root.append(el)
  return el
}

function placesIn({ root, floating, edges }: LayoutState): Map<string, Place> {
  const places = new Map<string, Place>()
  const visit = (node: LayoutNode, parents: Place['path'], stack?: StackNode): void => {
    const path = [...parents, node.id]
    const inside = node.type === 'stack' ? node : undefined
    if (node.type === 'panel') places.set(node.id, { panel: node, stack, path })
    else node.children.forEach((child, i) => visit(child, [...path, i], inside))
  }
  if (root) visit(root, [0])
  for (const [name, area] of Object.entries(edges)) if (area) visit(area.stack, [`edge ${name}`])
  for (const group of floating) visit(group.root, [group.id])
  return places
}

function openTab(places: Map<string, Place>, stackId?: string): string {
  const stack = [...places.values()].find((p) => p.stack?.id === stackId)?.stack
  return stack ? titleOf(stack.children[stack.activeIndex]) : ''
}

const titleOf = (panel: PanelNode): string => panel.title || panel.panelType

function titles(places: Place[]): string {
  const more = places.length > 3 ? ` +${places.length - 3}` : ''
  return places.slice(0, 3).map((p) => titleOf(p.panel)).join(', ') + more
}

function guard<T>(name: string, callback: () => T): T | undefined {
  try {
    return callback()
  } catch (err) {
    console.error(`[dockista] ${name} threw:`, err)
  }
}
