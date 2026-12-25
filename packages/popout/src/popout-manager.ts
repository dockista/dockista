import type {
  LayoutConfig, LayoutEngine, LayoutNode, LayoutNodeConfig, LayoutState, SerializeOptions,
} from '@dockista/core'
import { serialize, tryDeserialize } from '@dockista/core'
import { generateId, stacksOf } from '@dockista/core/internal'
import { createPopoutChannel } from './channel'
import type { WindowBounds, WindowTarget } from './channel'
import { POPOUT_PARAM, NODE_PARAM, activeTitles } from './child-window'
import { detach, dock, locate, panelIds, scratchTree } from './location'
import type { Location } from './location'
import { createUserEvents } from './user-events'

export interface PopoutWindow {
  /** The id of the panel or other node that was popped out. */
  nodeId: string
  /** Where the window is, as last reported by it. */
  bounds?: WindowBounds
}

/** A layout with a note of what was in a window of its own. Each of those is also at its place
 * in the layout, so it can be loaded like any other. */
export interface SavedLayout extends LayoutConfig {
  popouts?: PopoutWindow[]
}

export interface PopoutManager {
  popout(nodeId: string): Window | null
  popin(nodeId: string): void
  list(): PopoutWindow[]
  windows(): WindowTarget[]
  move(panelId: string, target: string | null): void
  serialize(options?: SerializeOptions): SavedLayout
  restore(saved: SavedLayout): string[]
  /** broadcast an app-defined event to every window sharing this
   * channel (parent<->child), over the same BroadcastChannel already used for
   * popout/popin/ready. `data` is passed through untouched (must be structured-
   * cloneable, per BroadcastChannel's postMessage). */
  emitUserBroadcast(event: string, data?: unknown): void
  /** subscribe to user broadcasts from other windows on this channel.
   * Returns an unsubscribe. A throwing callback is isolated (console.warn'd) so it
   * never breaks delivery to other callbacks or the manager itself. */
  onUserBroadcast(cb: (event: string, data?: unknown) => void): () => void
  destroy(): void
}

/** 'blocked': the browser did not open a window. 'timeout': the page in it did not call
 * initPopoutChild within `readyTimeoutMs`, and the window was closed. 'closed': the user closed it
 * before it was ready. 'refused': an interceptor of the engine kept the node in the layout. */
export type PopoutError = 'blocked' | 'timeout' | 'closed' | 'refused'

export interface PopoutManagerOptions {
  /** The page to load in the new window. Default: the page the main window shows at that
   * moment. */
  popoutUrl?: string | ((nodeId: string) => string)
  /** The third argument of `window.open`. With a string, a node that is popped out again gets
   * the position and size its window had before; a function decides that itself. */
  windowFeatures?: string | ((node: LayoutNode) => string)
  /** Opens the window, instead of `window.open`. For desktop shells with windows of their own. */
  openWindow?: (url: string, features: string, nodeId: string) => Window | null
  /** What happens to a node when the browser blocks its window: 'float' makes it a floating
   * group, which needs the `floating()` feature. By default it stays where it is. */
  whenBlocked?: 'float'
  /** The element whose theme the windows take over: its classes and `--dk-` variables. */
  themeOf?: () => HTMLElement | null
  /** How long to wait for the child's `ready` handshake before rolling back (ms). */
  readyTimeoutMs?: number
  /** Called when a pop-out did not work and the node stays in the layout, see PopoutError. */
  onPopoutError?: (nodeId: string, reason: PopoutError) => void
  /** Called whenever a window has taken over a node, given it back, or changed what it holds.
   * `windows()` says what is open then. */
  onChange?: () => void
  /** Asked for the current state of each panel that is popped out, as in core's `serialize`. */
  collectState?: SerializeOptions['collectState']
  /**
   * Keep the popped-out windows open when the main window is reloaded, and take them over
   * again afterwards. What is needed for that is stored in sessionStorage: under a default
   * key with `true`, or under the given one. With several layouts on one page, each needs a
   * key of its own. Default: off, a reload docks everything and closes the windows.
   */
  persistInstanceId?: boolean | string
  /** How often to poll open child windows for `.closed` (ms). */
  closedCheckIntervalMs?: number
  /**
   * Grace period after the watcher observes a child window `.closed` before it
   * falls back to restoring the last known content (ms). Gives a delayed
   * real `popin` (the child's actual final state, sent from its `pagehide`
   * handler but not guaranteed to be delivered before `.closed` flips) a chance
   * to arrive and win instead.
   */
  closedGraceMs?: number
  /** How long destroy() waits for an in-flight popin before closing the channel (ms). */
  destroyDrainMs?: number
}

const DEFAULT_READY_TIMEOUT_MS = 10_000
const DEFAULT_CLOSED_CHECK_INTERVAL_MS = 1000
const DEFAULT_CLOSED_GRACE_MS = 300
const DEFAULT_DESTROY_DRAIN_MS = 50
const DEFAULT_INSTANCE_ID_STORAGE_KEY = 'dockista:popout-instance-id'
// After a reload: how long the windows from before have to answer.
const REJOIN_TIMEOUT_MS = 3000
// A window that can only be reached by message may be busy. Longer than closedGraceMs, because
// nothing but the missing answer says that it is gone.
const PING_TIMEOUT_MS = 5000

/** One popped-out node. */
interface Child {
  /** What names the window in its address. Not the node, which may leave it for another. */
  key: string
  /** Something in it. The node it was opened for, as long as that is there. */
  nodeId: string
  /** Panels sent to the window that it has not confirmed. */
  incoming: LayoutConfig[]
  /**
   * 'opening': the window loads, the node is still in the layout.
   * 'open': the window has the node, the layout does not.
   * 'docked': the node is back. The window may be only reloading and then gets it again.
   */
  status: 'opening' | 'open' | 'docked'
  /** Null if the window can only be reached by message. */
  win: Window | null
  /** The page load in the window that has the node, see PopoutMessage. */
  from?: string
  /** The last known content, and where it belongs. */
  config: LayoutConfig
  location: Location
  /** False if nothing says that the node belongs to the current layout: the window comes from
   * before a reload, and the layout the app has loaded since does not contain the node. */
  known: boolean
  /** 'opening': gives up. 'open': docks the node, because there is no sign of the window. */
  timer?: ReturnType<typeof setTimeout>
  bounds?: WindowBounds
  /** The theme and the other windows it was told last. */
  theme?: string
  targets?: string
}

interface StoredState {
  id: string
  /** True while a page uses the id. A copy of sessionStorage with it is from a duplicated tab
   * or a crash. */
  inUse: boolean
  children: Pick<Child, 'key' | 'nodeId' | 'from' | 'config' | 'location' | 'bounds'>[]
}

// sessionStorage can be missing, blocked or full. Then a reload is like one without
// persistInstanceId.
function readStored(key: string): StoredState | null {
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) ?? 'null') as StoredState | null
    if (typeof stored?.id !== 'string' || !Array.isArray(stored.children)) return null
    return { ...stored, children: stored.children.filter((c) => typeof c?.key === 'string' && c.config && Array.isArray(c.location?.levels)) }
  } catch {
    return null
  }
}

function writeStored(key: string, state: StoredState): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(state))
  } catch {
    try {
      // Better no windows than those of an earlier moment.
      sessionStorage.setItem(key, JSON.stringify({ ...state, children: [] }))
    } catch { /* not available */ }
  }
}

const holds = (node: LayoutNodeConfig | null | undefined, id: string): boolean =>
  !!node && (node.id === id || (node.type !== 'panel' && (node.children as LayoutNodeConfig[]).some((c) => holds(c, id))))

function isUsable(config: unknown): config is LayoutConfig {
  const result = tryDeserialize(config as LayoutConfig)
  return 'state' in result && result.state.root !== null
}

export function createPopoutManager(
  engine: LayoutEngine,
  options: PopoutManagerOptions = {},
): PopoutManager {
  const {
    popoutUrl = () => window.location.href,
    windowFeatures = 'width=800,height=600,menubar=no,toolbar=no',
    readyTimeoutMs = DEFAULT_READY_TIMEOUT_MS,
    onPopoutError,
    onChange,
    openWindow = (url, features) => window.open(url, '_blank', features),
    whenBlocked,
    themeOf = () => null,
    collectState,
    closedCheckIntervalMs = DEFAULT_CLOSED_CHECK_INTERVAL_MS,
    closedGraceMs = DEFAULT_CLOSED_GRACE_MS,
    destroyDrainMs = DEFAULT_DESTROY_DRAIN_MS,
    persistInstanceId,
  } = options

  const storageKey = persistInstanceId === true ? DEFAULT_INSTANCE_ID_STORAGE_KEY : persistInstanceId || null
  const stored = storageKey ? readStored(storageKey) : null
  // The id is part of the channel name and of the URL of every window. The windows of a tab
  // that has been duplicated belong to the original, so the copy must not answer to its id.
  const isSuccessor = stored !== null && !stored.inUse
  const channelInstanceId = isSuccessor ? stored.id : engine.instanceId

  const channel = createPopoutChannel(channelInstanceId)
  const userEvents = createUserEvents(channel)
  // By childId, which names the pop-out on the channel.
  const children = new Map<string, Child>()
  const childIdOf = (key: string): string => `${channelInstanceId}-${key}`
  /** The window a node was opened in, or is in now. */
  function windowOf(nodeId: string): [string, Child] | undefined {
    const all = [...children]
    return all.find(([, child]) => child.nodeId === nodeId)
      ?? all.find(([, child]) => child.status === 'open' && panelIds(child.config.root).includes(nodeId))
  }
  // Where the window of a node was when it was last seen.
  const lastBounds = new Map<string, WindowBounds>()
  // Page loads that had to hand over their content, see PopoutMessage.
  const retired = new Set<string | undefined>()
  let destroyed = false

  function openChildren(): [string, Child][] {
    return [...children].filter(([, child]) => child.status === 'open')
  }

  /** The layout with everything that is popped out back in its place. */
  function fullState(): LayoutState {
    const tree = scratchTree(engine.getState())
    for (const [, child] of openChildren()) dock(tree, child.location, child.config)
    return tree.getState()
  }

  function store(inUse: boolean, list = openChildren()): void {
    if (!storageKey) return
    writeStored(storageKey, {
      id: channelInstanceId,
      inUse,
      children: list.map(([, { key, nodeId, from, config, location, bounds }]) => ({ key, nodeId, from, config, location, bounds })),
    })
  }

  /** Stores what is open, and tells everybody who wants to know. */
  function changed(): void {
    store(true)
    for (const [childId, child] of openChildren()) {
      const targets = windows().filter((w) => w.nodeId !== child.nodeId)
      const text = JSON.stringify(targets)
      if (child.targets === text) continue
      child.targets = text
      channel.send({ type: 'windows', instanceId: childId, windows: targets }, reachable(child))
    }
    try {
      onChange?.()
    } catch (err) {
      console.warn('[dockista] onChange callback threw', err)
    }
  }

  function windows(): WindowTarget[] {
    return [
      { nodeId: null, title: '' },
      ...openChildren().map(([, { nodeId, config }]) => {
        const result = tryDeserialize(config)
        return { nodeId, title: 'state' in result && result.state.root ? activeTitles(result.state.root).join(', ') : '' }
      }),
    ]
  }

  /** `config` with everything that is on its way to the window. */
  function withIncoming(child: Child, config: LayoutConfig): LayoutConfig {
    return child.incoming.reduce((all, { root }) => {
      const result = tryDeserialize(all)
      if (!root || !('state' in result)) return all
      const tree = scratchTree(result.state)
      tree.dispatch({ type: 'insertNode', node: root, targetId: stacksOf(result.state)[0]?.id ?? '', position: 'tab' })
      return serialize(tree.getState())
    }, config)
  }

  /** Takes over what the window has reported. */
  function receive(child: Child, config: LayoutConfig): void {
    const present = new Set(panelIds(config.root))
    child.incoming = child.incoming.filter(({ root }) => !panelIds(root).every((id) => present.has(id)))
    child.config = withIncoming(child, config)
  }

  /** Puts panels into the open window `target`. */
  function bring(config: LayoutConfig, target: string | null): void {
    const [childId, child] = openChildren().find(([, c]) => c.nodeId === target) ?? []
    if (childId && child) sendPanel(childId, child, config)
  }

  function sendPanel(childId: string, child: Child, config: LayoutConfig, isAll = false): void {
    child.incoming.push(config)
    if (!isAll) child.config = withIncoming({ ...child, incoming: [config] }, child.config)
    channel.send({ type: 'insert', instanceId: childId, to: child.from, config }, reachable(child))
  }

  /** The direct way to the window. `closed` is also true for a living window that has been cut
   * off by a Cross-Origin-Opener-Policy header; the channel still reaches that. */
  function reachable(child: Child): Window | null {
    return child.win && !child.win.closed ? child.win : null
  }

  function closeWindow(childId: string, child: Child): void {
    const win = reachable(child)
    if (win) win.close()
    else channel.send({ type: 'close', instanceId: childId })
  }

  // The windows look like the main one, also after the theme was switched there.
  let themeWatcher: MutationObserver | null = null
  function sendTheme(childId: string, child: Child): void {
    const el = themeOf()
    if (!el) return
    if (!themeWatcher) {
      themeWatcher = new MutationObserver(() => { for (const [id, open] of openChildren()) sendTheme(id, open) })
      themeWatcher.observe(el, { attributes: true, attributeFilter: ['class', 'style'] })
    }
    const variables = Array.from(el.style).filter((name) => name.startsWith('--dk-')).map((name) => [name, el.style.getPropertyValue(name)] as const)
    // The state of the main layout is not part of its theme.
    const classes = [...el.classList].filter((name) => !name.startsWith('dk-root'))
    const theme = { classes, variables }
    const text = JSON.stringify(theme)
    if (child.theme === text) return
    child.theme = text
    channel.send({ type: 'theme', instanceId: childId, theme }, reachable(child))
  }

  function release(childId: string, child: Child): void {
    channel.send({ type: 'release', instanceId: childId, to: child.from }, reachable(child))
  }

  function clearTimer(child: Child): void {
    clearTimeout(child.timer)
    child.timer = undefined
  }

  function dockInEngine(child: Child, config: LayoutConfig): void {
    try {
      dock(engine, child.location, config)
    } catch (err) {
      console.warn('[dockista] could not restore popped-in component', err)
    }
  }

  function putBack(childId: string, child: Child, config: unknown = child.config): void {
    // If a loadLayout is still waiting for its frame, it decides whether the node belongs here.
    engine.flush()
    if (children.get(childId) !== child) return
    clearTimer(child)
    child.status = 'docked'
    // An empty or unreadable answer must not cost the node.
    if (config !== child.config && isUsable(config)) receive(child, config)
    child.incoming = []
    dockInEngine(child, child.config)
    if (child.win?.closed) children.delete(childId)
    if (!destroyed) changed()
  }

  /** Docks the node after `ms`, unless its window gives a sign of life before. */
  function suspect(childId: string, child: Child, ms: number): void {
    channel.send({ type: 'ping', instanceId: childId })
    child.timer ??= setTimeout(() => putBack(childId, child), ms)
  }

  /** Takes the content of a window out of the layout. False if a rule of the app keeps a part of
   * it there. Then everything stays. */
  function extract(child: Child, ids: readonly string[]): boolean {
    const node = engine.findNode(child.nodeId)
    // The node the window was opened for may have panels again that are not in the window.
    const whole = node !== undefined && panelIds(node).every((id) => ids.includes(id))
    const first = whole ? child.nodeId : ids[0]
    child.location = locate(fullState(), first)
    // Not a removeNode: the node lives on, so `closable: false` must not keep it here.
    detach(engine, child.location, first)
    for (const nodeId of ids) if (engine.findNode(nodeId)) engine.dispatch({ type: 'detachNode', nodeId })
    if (![first, ...ids].some((id) => engine.findNode(id))) return true
    dockInEngine(child, child.config)
    return false
  }

  /** The window has to go, because its content stays in the layout. */
  function refuse(childId: string, child: Child): void {
    clearTimer(child)
    release(childId, child)
    children.delete(childId)
    onPopoutError?.(child.nodeId, 'refused')
  }

  /** Takes panels out of the layout that are already in a window. Returns whether the window
   * can stay, or undefined if there were none. */
  function takeOut(childId: string, child: Child): boolean | undefined {
    const present = panelIds(child.config.root).filter((id) => engine.findNode(id))
    if (present.length === 0) return undefined
    child.known = true
    const isOut = extract(child, present)
    if (!isOut) refuse(childId, child)
    return isOut
  }

  /** What a window had, as far as it is in the layout, with the panels as they are there. */
  function currentContent(node: LayoutNodeConfig): LayoutNodeConfig | null {
    if (node.type === 'panel') {
      const now = node.id === undefined ? undefined : engine.findNode(node.id)
      if (now?.type !== 'panel') return null
      const root: LayoutNode = { id: generateId(), type: 'stack', children: [now], activeIndex: 0 }
      const config = serialize({ ...engine.getState(), root, floating: [], edges: {} }, { collectState }).root
      return config?.type === 'stack' ? { ...config.children[0], groupId: node.groupId } : null
    }
    const kept = (node.children as LayoutNodeConfig[]).map(currentContent)
    const children = kept.filter((child) => child !== null)
    if (children.length === 0) return null
    if (node.type === 'stack') return { ...node, children, activeIndex: Math.min(node.activeIndex ?? 0, children.length - 1) } as LayoutNodeConfig
    const only = <T>(list: T[] | undefined): T[] | undefined => list?.filter((_, i) => kept[i])
    return { ...node, children, sizes: only(node.sizes), minSizes: only(node.minSizes), maxSizes: only(node.maxSizes) }
  }

  function onReady(childId: string, child: Child, from: string | undefined, source: Window | null): void {
    engine.flush()
    if (children.get(childId) !== child) return
    // Sent before the page got to know that.
    if (from && retired.has(from)) return
    clearTimer(child)
    if (child.status === 'open') {
      // The window was duplicated, or reloaded without a goodbye. Only one page can have the
      // content. The last one gets it.
      if (child.from !== from) {
        release(childId, child)
        retired.add(child.from)
        // The window of the other page. It closes now, which says nothing about this one.
        child.win = null
      }
    } else {
      const node = engine.findNode(child.nodeId)
      // Other panels may have come to it since it was opened. After a reload it gets all again.
      const again = child.status === 'docked' && child.config.root ? currentContent(child.config.root) : null
      const isSame = !again || (node && panelIds(again).sort().join() === panelIds(node).sort().join())
      child.from = from
      child.win = source ?? child.win
      if (!node && !again) {
        // Closed while the window was loading.
        release(childId, child)
        children.delete(childId)
        return
      }
      // A single panel is wrapped in a stack so that the window shows it with its tab.
      if (isSame && node) {
        const root: LayoutNode =
          node.type === 'panel' ? { id: generateId(), type: 'stack', children: [node], activeIndex: 0 } : node
        child.config = serialize({ ...engine.getState(), root, floating: [], edges: {} }, { collectState })
      } else {
        child.config = { ...child.config, root: again }
        if (!holds(again, child.nodeId)) child.nodeId = panelIds(again)[0]
      }
      // Only now that the window has shown that it works.
      if (!extract(child, panelIds(child.config.root))) return refuse(childId, child)
      child.known = true
      child.status = 'open'
    }
    // The page is a new one and has not been told anything.
    child.targets = undefined
    child.theme = undefined
    child.from = from
    child.win = source ?? child.win
    channel.send({ type: 'popout', instanceId: childId, to: from, config: child.config }, reachable(child))
    sendTheme(childId, child)
    changed()
  }

  const unsubMessages = channel.onMessage((msg, source = null) => {
    if (msg.type !== 'ready' && msg.type !== 'state' && msg.type !== 'popin' && msg.type !== 'move') return
    const childId = msg.instanceId
    const child = children.get(childId)
    if (msg.type === 'ready') {
      if (child && !destroyed) onReady(childId, child, msg.from, source)
      return
    }
    if (child?.status !== 'open' || child.from !== msg.from) {
      // It was given up on but had only been busy. The node is somewhere else by now.
      if (msg.type === 'state') channel.send({ type: 'release', instanceId: childId, to: msg.from }, source)
      return
    }
    if (msg.type === 'move') {
      const { config, rest, target } = msg
      if (!isUsable(config)) return
      const moved = panelIds(config.root)
      child.incoming = child.incoming.filter(({ root }) => !panelIds(root).some((id) => moved.includes(id)))
      const goesHome = target === null || !openChildren().some(([, c]) => c.nodeId === target)
      if (goesHome) {
        dockInEngine(child, config)
        if (moved.some((id) => !engine.findNode(id))) {
          // A rule of the app keeps it out, so it goes back to where it came from.
          child.config = isUsable(rest) ? rest : config
          sendPanel(childId, child, config, !isUsable(rest))
          return changed()
        }
      }
      if (isUsable(rest)) {
        receive(child, rest)
        // The window is named after something that is in it.
        if (!holds(child.config.root, child.nodeId)) child.nodeId = panelIds(child.config.root)[0]
      } else if (child.incoming.length > 0) {
        child.config = withIncoming({ ...child, incoming: child.incoming.slice(1) }, child.incoming[0])
        child.nodeId = panelIds(child.config.root)[0]
      } else {
        clearTimer(child)
        children.delete(childId)
        release(childId, child)
      }
      if (!goesHome) bring(config, target)
      changed()
      return
    }
    if (msg.bounds) {
      child.bounds = msg.bounds
      lastBounds.set(child.nodeId, msg.bounds)
    }
    if (msg.type === 'popin') {
      putBack(childId, child, msg.config)
      return
    }
    if (msg.config !== undefined && isUsable(msg.config)) {
      receive(child, msg.config)
      changed()
    }
    // A window that answers although it is `closed` can only be reached by message.
    child.win = source ?? reachable(child)
    if (child.timer) {
      clearTimer(child)
      channel.send({ type: 'joined', instanceId: childId }, source)
    }
  })

  // loadLayout replaces the whole layout, and what is popped out is a part of it. A node that is
  // in the new layout too stays in its window. Any other window closes: docked later, its node
  // would end up in a layout it has nothing to do with.
  const unsubEngine = engine.subscribe((_state, commands) => {
    if (!commands.some((command) => command.type === 'loadLayout')) return
    for (const [childId, child] of openChildren()) {
      const isOut = takeOut(childId, child)
      if (isOut !== undefined || !child.known) continue
      clearTimer(child)
      release(childId, child)
      children.delete(childId)
    }
    store(true)
  })

  // a hard-closed child (crash, force-quit, an OS/embedded-browser close that
  // skips pagehide) never sends its popin. Poll for `.closed` and recover its node
  // from the last known content so it doesn't just vanish.
  //
  // `.closed` can flip true before the child's pagehide-triggered `popin` (its REAL final
  // state) is actually delivered, and it is true for a window that is alive but cut off. So
  // ask, and leave some time for either answer.
  const closedWatcher = setInterval(() => {
    for (const [childId, child] of children) {
      if (child.status === 'open' && !reachable(child)) {
        suspect(childId, child, child.win ? closedGraceMs : PING_TIMEOUT_MS)
      } else if (child.status === 'docked' && child.win?.closed) {
        children.delete(childId)
      }
    }
  }, closedCheckIntervalMs)

  /** Takes over the windows a page before this one has left open. */
  function rejoin(list: StoredState['children']): void {
    for (const entry of list) {
      const child: Child = { ...entry, status: 'open', win: null, known: false, incoming: [] }
      const childId = childIdOf(child.key)
      children.set(childId, child)
      if (child.bounds) lastBounds.set(child.nodeId, child.bounds)
      if (takeOut(childId, child) === false) continue
      suspect(childId, child, REJOIN_TIMEOUT_MS)
    }
  }

  function onPageHide(event?: PageTransitionEvent): void {
    for (const [childId, child] of children) {
      if (child.status !== 'opening') continue
      // Nobody will answer it. Its node is still in the layout.
      clearTimer(child)
      child.win?.close()
      children.delete(childId)
    }
    const open = openChildren()
    for (const [childId, child] of open) {
      if (storageKey) {
        channel.send({ type: 'leaving', instanceId: childId }, reachable(child))
      } else {
        release(childId, child)
        reachable(child)?.close()
      }
    }
    // An app that saves its layout on every change must save a complete one, now. This may be
    // the end of the tab. After a reload, rejoin() takes the nodes out again.
    for (const [childId, child] of open) putBack(childId, child)
    engine.flush()
    store(false, open)
    // Otherwise the page is only frozen, and pageshow may bring it back.
    if (!event?.persisted) teardown()
  }

  function onPageShow(event: PageTransitionEvent): void {
    if (!event.persisted || !storageKey) return
    const left = readStored(storageKey)
    if (left?.id === channelInstanceId) rejoin(left.children)
    store(true)
  }

  function teardown(): void {
    destroyed = true
    window.removeEventListener('pagehide', onPageHide)
    window.removeEventListener('pageshow', onPageShow)
    clearInterval(closedWatcher)
    themeWatcher?.disconnect()
    unsubEngine()
    // Closing the windows makes each of them send its popin. Keep the channel alive for a
    // short drain window: closing it immediately would lose that.
    const asked = openChildren().filter(([, child]) => !child.win?.closed)
    for (const [childId, child] of children) {
      clearTimer(child)
      if (child.status !== 'docked') closeWindow(childId, child)
    }
    setTimeout(() => {
      // No answer in time: the last known content has to do.
      for (const [childId, child] of asked) {
        if (child.status === 'open') putBack(childId, child)
      }
      children.clear()
      unsubMessages()
      userEvents.stop()
      channel.close()
    }, destroyDrainMs)
  }

  if (stored) {
    if (isSuccessor) rejoin(stored.children)
    // Here the nodes were never in a window of their own, whatever the copied layout says.
    else for (const entry of stored.children) dockInEngine({ ...entry, status: 'docked', win: null, known: false, incoming: [] }, entry.config)
  }
  store(true)
  window.addEventListener('pagehide', onPageHide)
  window.addEventListener('pageshow', onPageShow)

  return {
    popout(nodeId: string): Window | null {
      const [oldId, existing] = windowOf(nodeId) ?? []
      // The name may still belong to a window that the node has left.
      let key = nodeId
      for (let n = 2; oldId !== childIdOf(key) && children.has(childIdOf(key)); n++) key = `${nodeId}~${n}`
      const childId = childIdOf(key)
      if (existing && existing.status !== 'docked') {
        const win = reachable(existing)
        if (win) {
          win.focus()
          return win
        }
        // Closed a moment ago, or open but cut off from this window. In the second case it has
        // the node, and there is nothing here to return.
        if (existing.status === 'open' && !existing.win) return null
        if (existing.status === 'open') putBack(oldId!, existing)
        clearTimer(existing)
      }
      if (oldId && oldId !== childId) children.delete(oldId)

      const node = engine.findNode(nodeId)
      if (!node || destroyed) return null

      // Build the child URL with the URL API so an existing query string or
      // hash on popoutUrl is preserved instead of being clobbered by concatenation.
      const url = new URL(typeof popoutUrl === 'function' ? popoutUrl(nodeId) : popoutUrl, window.location.href)
      url.searchParams.set(POPOUT_PARAM, channelInstanceId)
      url.searchParams.set(NODE_PARAM, key)

      const bounds = lastBounds.get(nodeId)
      const features = typeof windowFeatures === 'function'
        ? windowFeatures(node)
        : windowFeatures + (bounds ? Object.entries(bounds).map(([key, value]) => `,${key}=${value}`).join('') : '')

      const childWindow = openWindow(url.toString(), features, nodeId)
      if (!childWindow) {
        console.warn('[dockista] popup blocked by browser')
        onPopoutError?.(nodeId, 'blocked')
        if (whenBlocked === 'float') engine.dispatch({ type: 'floatNode', nodeId })
        return null
      }

      // The node stays in the layout until the window reports that it is ready. Its content and
      // its place are read then, so a change until then is not lost.
      const child: Child = {
        key, nodeId, status: 'opening', win: childWindow, config: {}, location: { levels: [] }, known: true, incoming: [],
      }
      child.timer = setTimeout(() => {
        children.delete(childId)
        // The user did not want to wait. Not noticed earlier, because a window that is only cut
        // off by a header looks closed, too.
        if (childWindow.closed) return onPopoutError?.(nodeId, 'closed')
        childWindow.close()
        console.warn(`[dockista] pop-out of ${nodeId} given up: the window did not call initPopoutChild within ${readyTimeoutMs} ms`)
        onPopoutError?.(nodeId, 'timeout')
      }, readyTimeoutMs)
      children.set(childId, child)
      return childWindow
    },

    // only trigger the child window to close. The CHILD owns the authoritative
    // final state — its pagehide handler serializes and sends the real `popin`
    // message, which the onMessage handler above restores.
    popin(id: string): void {
      const [childId, child] = windowOf(id) ?? [id, children.get(id)]
      if (child && child.status !== 'docked') closeWindow(childId, child)
    },

    windows,

    move(panelId, target) {
      const node = engine.findNode(panelId)
      if (node?.type === 'panel') {
        const child = openChildren().find(([, c]) => c.nodeId === target)?.[1]
        if (!child) return
        const root: LayoutNode = { id: generateId(), type: 'stack', children: [{ ...node, groupId: undefined }], activeIndex: 0 }
        const config = serialize({ ...engine.getState(), root, floating: [], edges: {} }, { collectState })
        detach(engine, locate(fullState(), panelId), panelId)
        if (engine.findNode(panelId)) return
        bring(config, target)
        changed()
        return
      }
      const [childId, child] = openChildren().find(([, c]) => panelIds(c.config.root).includes(panelId)) ?? []
      if (!childId || !child || child.nodeId === target) return
      channel.send({ type: 'take', instanceId: childId, to: child.from, nodeId: panelId, target }, reachable(child))
    },

    list: () => openChildren().map(([, { nodeId, bounds }]) => ({ nodeId, bounds })),

    serialize(serializeOptions) {
      const collect = serializeOptions?.collectState ?? collectState
      const popouts = this.list()
      const config = serialize(fullState(), {
        // The app cannot know the live state of a panel that is not in this window.
        collectState: (node) => (collect && engine.findNode(node.id) ? collect(node) : node.panelState),
      })
      return popouts.length > 0 ? { ...config, popouts } : config
    },

    restore({ popouts = [] }) {
      return popouts.flatMap(({ nodeId, bounds }) => {
        if (typeof nodeId !== 'string' || !engine.findNode(nodeId)) return []
        if (bounds && Object.values(bounds).every(Number.isFinite)) lastBounds.set(nodeId, bounds)
        return this.popout(nodeId) ? [] : [nodeId]
      })
    },

    emitUserBroadcast: userEvents.broadcast,
    onUserBroadcast: userEvents.onBroadcast,

    destroy(): void {
      if (destroyed) return
      store(false)
      teardown()
      setTimeout(() => store(false), destroyDrainMs)
    },
  }
}
