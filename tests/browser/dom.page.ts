// The tests build their layout in page.evaluate() from what is on window here.
import * as core from '@dockista/core'
import * as dom from '@dockista/dom'
import * as theme from '@dockista/theme'
import '@dockista/dom/base.css'
import '@dockista/theme/dark.css'

const panel = (id: string, extra = {}) => ({ type: 'panel', id, panelType: 'text', title: id, ...extra })
const stack = (id: string, ...children: object[]) => ({ type: 'stack', id, children })
const row = (...children: object[]) => ({ type: 'row', id: 'root', children })

/** Shows `root` with a panel type "text" and puts the engine on window. */
function mount(root: object, { list, ...options }: dom.DomRendererOptions & { list?: boolean } = {}) {
  const engine = core.createLayoutEngine({ root } as core.LayoutConfig)
  const renderer = dom.createDomRenderer({ ...options, ...(list ? { features: [dom.tabList()] } : {}) })
  renderer.registerPanel('text', (el, node) => { el.textContent = `Content of ${node.id}` })
  renderer.mount(document.getElementById('app')!, engine)
  Object.assign(window, { engine, renderer })
}

/** The same for a whole layout, with all features and a panel type "frame" that counts how often
 * its iframe was loaded. */
function mountAll(config: core.LayoutConfig, options: dom.DomRendererOptions = {}) {
  const engine = core.createLayoutEngine(config)
  const layoutHistory = core.createHistory(engine)
  const loads: Record<string, number> = {}
  const renderer = dom.createDomRenderer({
    features: [dom.edges(), dom.floating({ adjust: dom.smartGuides() }), dom.contextMenu(), dom.keyboard(), dom.announcer()],
    ...options,
  })
  renderer.registerPanel('text', (el, node) => {
    const input = document.createElement('input')
    input.setAttribute('aria-label', `Input of ${node.id}`)
    el.append(`Content of ${node.id}`, input)
  })
  renderer.registerPanel('frame', (el, node) => {
    const frame = document.createElement('iframe')
    frame.title = node.id
    frame.srcdoc = '<p>frame</p>'
    frame.addEventListener('load', () => { loads[node.id] = (loads[node.id] ?? 0) + 1 })
    el.append(frame)
  })
  renderer.mount(document.getElementById('app')!, engine)
  Object.assign(window, { engine, renderer, layoutHistory, loads })
}

Object.assign(window, { mountAll, core, dom, theme, panel, stack, row, mount })
