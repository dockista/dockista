import type { LayoutConfig, LayoutEngine, LayoutNode, LayoutNodeConfig, LayoutState, PanelNodeConfig, SerializeOptions } from '@dockista/core'
import { createLayoutEngine, serialize } from '@dockista/core'
import { generateId, stacksOf } from '@dockista/core/internal'
import { createDomRenderer } from '@dockista/dom'
import type { DomRenderer, DomRendererOptions, PanelFactory } from '@dockista/dom'
import { createPopoutChannel } from './channel'
import type { PopoutMessage, PopoutTheme, WindowBounds, WindowTarget } from './channel'
import { panelIds, scratchTree } from './location'
import { createUserEvents } from './user-events'

export interface PopoutChildOptions {
  container: HTMLElement
  /** Registered against the child's own renderer, exactly as in the parent window: one
   * factory per panelType. Pass the same map both places and the panels render
   * identically in a popped-out window. */
  panels?: Record<string, PanelFactory>
  /** Options for this window's renderer. Usually the same as in the main window. */
  renderer?: Omit<DomRendererOptions, 'onPopout'>
  /** Asked for the current state of each panel before it goes back to the main window, as in
   * core's `serialize`. Not needed for state that is set with `setPanelState`. */
  collectState?: SerializeOptions['collectState']
  /** How long to wait for the main window (ms): for the content after loading, and for the main
   * window to come back when it is reloaded. Default: 15000. */
  parentTimeoutMs?: number
  /** Called when that time is over. The panel has been removed from this window by then. The
   * main window has it, or has saved it with its layout. Default: the window closes. If the
   * browser does not allow that, it shows a short notice with a link to the app. */
  onOrphaned?: () => void
}

/** The popped-out window's half of pop-out support. */
export interface PopoutChild {
  /** This window's own layout. Empty until the main window has sent the content. */
  engine: LayoutEngine
  renderer: DomRenderer
  /** Send an app-defined event to all other windows of this layout. */
  broadcast(event: string, data?: unknown): void
  /** Receive events from the other windows. Returns an unsubscribe. */
  onBroadcast(cb: (event: string, data?: unknown) => void): () => void
  /** The other windows a panel of this one can move to, the main window first. */
  windows(): WindowTarget[]
  /** Moves a panel to another window, or with null to the main one. This window closes with its
   * last panel. */
  move(panelId: string, target: string | null): void
  /** Close this window, which docks its content back into the main window. */
  close(): void
}

// URL query params that mark this page load as a popped-out child. The parent
// (popout-manager) writes these; the child reads them, so both sides must agree — but
// they are an internal wire detail, not public API.
export const POPOUT_PARAM = 'dk-popout'
export const NODE_PARAM = 'dk-node'

const DEFAULT_PARENT_TIMEOUT_MS = 15_000
const RETRY_MS = 500
// How long changes are collected before the main window gets them.
const SYNC_MS = 500

// A single stack fills the whole window, so there is nothing to maximize. As a constructed
// stylesheet, because a strict Content-Security-Policy blocks a <style> element.
const CHROME_CSS = '.dk-root > .dk-stack .dk-controls > button:first-child { display: none; }'

/**
 * The child-window half of popout support. Call this unconditionally at startup and
 * branch on the result: it returns null immediately when the page was not opened as a
 * popout child, so the same entry point serves both the parent page and its popped-out
 * windows without the caller needing to know the URL protocol.
 *
 * @returns an object when this page IS a popout child and has been taken over, else null.
 */
export function initPopoutChild(options: PopoutChildOptions): PopoutChild | null {
  const params = new URLSearchParams(window.location.search)
  const parentInstanceId = params.get(POPOUT_PARAM)
  const nodeId = params.get(NODE_PARAM)

  if (!parentInstanceId || !nodeId) return null

  const { container, panels = {}, parentTimeoutMs = DEFAULT_PARENT_TIMEOUT_MS } = options
  const instanceId = `${parentInstanceId}-${nodeId}`
  const from = generateId()
  const channel = createPopoutChannel(parentInstanceId)
  const userEvents = createUserEvents(channel)
  const engine = createLayoutEngine()
  const renderer = createDomRenderer(options.renderer)
  for (const [panelType, factory] of Object.entries(panels)) renderer.registerPanel(panelType, factory)

  // 'joining': no content yet. 'joined': shows it. 'over': must not touch it any more.
  let status: 'joining' | 'joined' | 'over' = 'joining'
  let retryTimer: ReturnType<typeof setInterval> | undefined
  let syncTimer: ReturnType<typeof setTimeout> | undefined
  // The `closable` of every node as the main window sent it.
  let closable = new Map<string | undefined, boolean | undefined>()

  // Directly to the main window if possible, see createPopoutChannel. Read every time: it
  // changes when the main window goes away.
  function send(message: PopoutMessage): void {
    const opener = window.opener as Window | null
    channel.send(message, opener && !opener.closed ? opener : null)
  }

  let targets: WindowTarget[] = []
  const sentBack = new Set<string>()
  let theme: PopoutTheme = { classes: [], variables: [] }
  /** Puts `next` in place of the theme from before. */
  function applyTheme(next: PopoutTheme): void {
    const el = renderer.getRootElement()
    if (el) {
      el.classList.remove(...theme.classes)
      for (const [name] of theme.variables) el.style.removeProperty(name)
      el.classList.add(...next.classes)
      for (const [name, value] of next.variables) if (name.startsWith('--dk-')) el.style.setProperty(name, value)
    }
    theme = next
  }

  /** The layout of this window as a single tree, which is all that has a place in the main one. */
  function wholeState(): LayoutState {
    const tree = scratchTree(engine.getState())
    for (const { id } of tree.getState().floating) tree.dispatch({ type: 'dockNode', nodeId: id })
    for (const area of Object.values(tree.getState().edges)) {
      const targetId = tree.getState().root?.id ?? ''
      if (area.stack.children.length > 0) tree.dispatch({ type: 'moveNode', sourceId: area.stack.id, targetId, position: 'right' })
    }
    return { ...tree.getState(), floating: [], edges: {} }
  }

  function content(): LayoutConfig {
    const config = serialize(wholeState(), { collectState: options.collectState })
    const original = (node: { id?: string; closable?: boolean }): boolean | undefined =>
      closable.has(node.id) ? closable.get(node.id) : node.closable
    return { ...config, root: config.root && mapClosable(config.root, original) }
  }

  function bounds(): WindowBounds {
    return { left: window.screenX, top: window.screenY, width: window.innerWidth, height: window.innerHeight }
  }

  function sendState(): void {
    clearTimeout(syncTimer)
    syncTimer = undefined
    if (status === 'joined') send({ type: 'state', instanceId, from, config: content(), bounds: bounds() })
  }

  function stopRetry(): void {
    clearInterval(retryTimer)
    retryTimer = undefined
  }

  /** Repeats `attempt` until the main window answers. It may be loading itself right now. */
  function retry(attempt: () => void): void {
    stopRetry()
    const giveUpAt = Date.now() + parentTimeoutMs
    retryTimer = setInterval(() => {
      if (Date.now() < giveUpAt) attempt()
      else if (options.onOrphaned) leave(options.onOrphaned)
      else leave(closeOrExplain)
    }, Math.min(RETRY_MS, parentTimeoutMs))
    attempt()
  }

  /** Lets go of the content without sending it back. */
  function leave(then: () => void): void {
    if (status === 'over') return
    status = 'over'
    stopRetry()
    clearTimeout(syncTimer)
    renderer.unmount()
    then()
  }

  function closeOrExplain(): void {
    const text = document.createElement('p')
    text.textContent = 'This panel is no longer connected to its main window. '
    const link = document.createElement('a')
    const url = new URL(window.location.href)
    url.searchParams.delete(POPOUT_PARAM)
    url.searchParams.delete(NODE_PARAM)
    link.href = url.href
    link.textContent = 'Open the full layout'
    text.append(link)
    container.replaceChildren(text)
    // Ignored for a window that no script has opened, for example from a bookmark.
    window.close()
  }

  // Closing a panel here would close it for good, unasked, and leave an empty window. It
  // is only locked in this window: content() reports the original values.
  function lock(root: LayoutNodeConfig): LayoutNodeConfig {
    return mapClosable(root, (node) => {
      closable.set(node.id, node.closable)
      return false
    })
  }

  /** What the main window has sent from another one. */
  function insert(config: LayoutConfig): void {
    const { root } = config
    if (!root) return
    const target = stacksOf(engine.getState())[0]
    engine.dispatch({ type: 'insertNode', node: lock(root), targetId: target?.id ?? '', position: 'tab' })
    engine.flush()
    const ids = panelIds(root)
    if (ids.some((id) => !engine.findNode(id))) {
      // A rule of the app keeps it out. If the main window does not take it either, it stays with
      // the panels this window gives back when it closes.
      const key = ids.join()
      if (sentBack.has(key)) return
      sentBack.add(key)
      const rest = content()
      send({ type: 'move', instanceId, from, target: null, config, rest: rest.root && hasPanel(rest.root) ? rest : null })
      return
    }
    // At once, because the main window keeps its copy until it has heard of it.
    sendState()
    window.focus()
  }

  function move(panelId: string, target: string | null): void {
    // While the main window is missing nobody would take the panel.
    if (status !== 'joined' || retryTimer || engine.findNode(panelId)?.type !== 'panel') return
    const full = content()
    const panel = full.root && findPanel(full.root, panelId)
    if (!panel) return
    engine.dispatch({ type: 'detachNode', nodeId: panelId })
    engine.flush()
    // A rule of the app may keep it here.
    if (engine.findNode(panelId)) return
    const rest = content()
    send({
      type: 'move', instanceId, from, target,
      config: { ...full, root: { type: 'stack', children: [{ ...panel, groupId: undefined }] } },
      rest: rest.root && hasPanel(rest.root) ? rest : null,
    })
  }

  function show(config: LayoutConfig): void {
    status = 'joined'
    stopRetry()
    closable = new Map()
    engine.dispatch({ type: 'loadLayout', config: { ...config, root: config.root && lock(config.root) } })
    engine.flush()
    renderer.mount(container, engine)
    hideMaximize()
    updateTitle()
    send({ type: 'state', instanceId, from, bounds: bounds() })
    engine.subscribe(() => {
      updateTitle()
      syncTimer ??= setTimeout(sendState, SYNC_MS)
    })
    // To reload or close the main window, the user leaves this one. State that only
    // collectState knows gets there in time with this.
    window.addEventListener('blur', sendState)
  }

  function updateTitle(): void {
    const { root } = engine.getState()
    const title = root ? activeTitles(root).join(', ') : ''
    if (title && document.title !== title) document.title = title
  }

  channel.onMessage((msg) => {
    if (!('instanceId' in msg) || msg.instanceId !== instanceId || status === 'over') return
    if ('to' in msg && msg.to !== undefined && msg.to !== from) return
    switch (msg.type) {
      case 'popout':
        if (status === 'joining') show(msg.config as LayoutConfig)
        break
      case 'ping':
        // While the main window is missing, it may know less than this one.
        if (retryTimer) sendState()
        else if (status === 'joined') send({ type: 'state', instanceId, from, bounds: bounds() })
        break
      case 'leaving':
        if (status === 'joined') retry(sendState)
        break
      case 'insert':
        if (status === 'joined') insert(msg.config as LayoutConfig)
        break
      case 'take':
        move(msg.nodeId, msg.target)
        break
      case 'windows':
        targets = msg.windows
        break
      case 'joined':
        if (status === 'joined') stopRetry()
        break
      case 'theme':
        if (status === 'joined') applyTheme(msg.theme)
        break
      case 'close':
        window.close()
        break
      case 'release':
        leave(closeOrExplain)
        break
    }
  })

  // Window close -> popin. pagehide fires reliably on close/navigation
  // (including the bfcache path) where beforeunload can be skipped, so the parent
  // receives the child's final state and restores the panel when the window closes.
  window.addEventListener('pagehide', () => {
    if (status === 'joined') send({ type: 'popin', instanceId, from, config: content(), bounds: bounds() })
    leave(() => {})
    userEvents.stop()
    channel.close()
  })
  // Back from the browser's cache: the content has gone back to the main window. Ask again.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) window.location.reload()
  })

  retry(() => send({ type: 'ready', instanceId, from }))

  return {
    engine,
    renderer,
    broadcast: userEvents.broadcast,
    onBroadcast: userEvents.onBroadcast,
    windows: () => targets,
    move,
    close: () => window.close(),
  }
}

function hideMaximize(): void {
  // Without support the button stays. It does no harm.
  if (!('adoptedStyleSheets' in document)) return
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(CHROME_CSS)
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
}

function mapClosable(
  node: LayoutNodeConfig,
  value: (node: { id?: string; closable?: boolean }) => boolean | undefined,
): LayoutNodeConfig {
  if (node.type === 'panel') return { ...node, closable: value(node) }
  const children = (node.children as LayoutNodeConfig[]).map((child) => mapClosable(child, value))
  return { ...node, children, ...(node.type === 'stack' ? { closable: value(node) } : {}) } as LayoutNodeConfig
}

function findPanel(node: LayoutNodeConfig, id: string): PanelNodeConfig | undefined {
  if (node.type === 'panel') return node.id === id ? node : undefined
  for (const child of node.children) {
    const found = findPanel(child, id)
    if (found) return found
  }
  return undefined
}

const hasPanel = (node: LayoutNodeConfig): boolean => node.type === 'panel' || (node.children as LayoutNodeConfig[]).some(hasPanel)

export function activeTitles(node: LayoutNode): string[] {
  if (node.type === 'panel') return [node.title]
  if (node.type === 'stack') return node.children.slice(node.activeIndex, node.activeIndex + 1).map((c) => c.title)
  return node.children.flatMap(activeTitles)
}
