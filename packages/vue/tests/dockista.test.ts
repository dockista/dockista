import { describe, it, expect, beforeEach } from 'vitest'
import { createApp, defineComponent, h, inject, nextTick, onMounted, onUnmounted, provide } from 'vue'
import type { App } from 'vue'
import type { LayoutConfig, LayoutEngine, LayoutState } from '@dockista/core'
import { createDockistaPlugin, Dockista, useDockista } from '../src/index'

// The engine batches notifications via requestAnimationFrame, so a state/prop change
// only reaches the renderer (and thus the panels) after a frame. Mirror the dom
// package's flush pattern, then let Vue flush its own render queue via nextTick.
function flushEngine(): Promise<void> {
  return new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => queueMicrotask(resolve))),
  )
}
async function settle(): Promise<void> {
  await flushEngine()
  await nextTick()
}

const HOST_KEY = Symbol('host-value')

// What the teleported panel captures, so tests can assert on the shared app context.
interface Captured {
  engine: LayoutEngine | null
  state: { value: LayoutState | null } | null
  injected: unknown
}
let captured: Captured

const config: LayoutConfig = {
  root: {
    type: 'stack',
    children: [
      {
        type: 'panel',
        id: 'c1',
        panelType: 'test',
        panelState: { label: 'hello' },
        title: 'Test',
      },
    ],
  },
}

const Panel = defineComponent({
  name: 'Panel',
  props: {
    state: { type: Object, default: () => ({}) },
    title: { type: String, default: '' },
    id: { type: String, default: '' },
  },
  setup(props) {
    const gl = useDockista()
    captured.engine = gl.engine
    captured.state = gl.state
    captured.injected = inject(HOST_KEY, 'NOT_FOUND')
    return () =>
      h('div', { class: 'panel' }, String((props.state as { label?: string }).label ?? ''))
  },
})

let app: App | null = null
let hostEl: HTMLElement | null = null

function mountView() {
  hostEl = document.createElement('div')
  document.body.appendChild(hostEl)

  const Root = defineComponent({
    setup() {
      // Provide a value ABOVE Dockista. A panel can only see it if it shares
      // this app's context.
      provide(HOST_KEY, 'from-host')
      return () => h(Dockista, { defaultLayout: config })
    },
  })

  app = createApp(Root)
  app.use(createDockistaPlugin({ panels: { test: Panel } }))
  app.mount(hostEl)
}

function panelText(): string | undefined {
  return document.body.querySelector('.panel')?.textContent ?? undefined
}

describe('Dockista (Teleport)', () => {
  beforeEach(() => {
    captured = { engine: null, state: null, injected: undefined }
    document.body.innerHTML = ''
    app = null
    hostEl = null
  })

  it('a panel gets a live engine and reactive state from useDockista()', async () => {
    mountView()
    await settle()

    // Panel actually rendered into the renderer-owned content element.
    expect(panelText()).toBe('hello')

    // Live engine, not a Ref-wrapped or null value.
    expect(captured.engine).toBeTruthy()
    expect(typeof captured.engine?.getState).toBe('function')

    // Reactive state ref is populated and tracks engine notifications.
    expect(captured.state?.value?.root).toBeTruthy()
    captured.engine?.dispatch({ type: 'setPanelTitle', nodeId: 'c1', title: 'renamed' })
    await settle()
    const stack = captured.state?.value?.root
    const child = stack && 'children' in stack ? stack.children[0] : null
    expect(child && 'title' in child ? child.title : null).toBe('renamed')
  })

  it('a panel can inject a value the host provided above Dockista', async () => {
    mountView()
    await settle()
    expect(captured.injected).toBe('from-host')
  })

  it('setPanelState updates the panel props reactively', async () => {
    mountView()
    await settle()
    expect(panelText()).toBe('hello')

    expect(captured.engine).toBeTruthy()
    captured.engine?.dispatch({
      type: 'setPanelState',
      nodeId: 'c1', state: { label: 'world' },
    })
    await settle()

    expect(panelText()).toBe('world')
  })
})

// Two components so removeNode on one leaves a valid tree with the other still mounted.
const twoConfig: LayoutConfig = {
  root: {
    type: 'stack',
    id: 's',
    activeIndex: 0,
    children: [
      { type: 'panel', id: 'c1', panelType: 'lifecycle', panelState: { label: 'one' }, title: 'One' },
      { type: 'panel', id: 'c2', panelType: 'lifecycle', panelState: { label: 'two' }, title: 'Two' },
    ],
  },
}

// Records real mount/unmount lifecycle per panel id, so a test can prove the Vue component
// instance behind the Teleport was actually torn down, not just hidden.
let lifecycleEvents: string[]
const LifecyclePanel = defineComponent({
  name: 'LifecyclePanel',
  props: {
    state: { type: Object, default: () => ({}) },
    title: { type: String, default: '' },
    id: { type: String, default: '' },
  },
  setup(props) {
    captured.engine = useDockista().engine
    onMounted(() => lifecycleEvents.push(`mount:${props.id}`))
    onUnmounted(() => lifecycleEvents.push(`unmount:${props.id}`))
    return () =>
      h(
        'div',
        { class: 'panel', 'data-testid': `panel-${props.id}` },
        String((props.state as { label?: string }).label ?? ''),
      )
  },
})

describe('Dockista integration: render then removeNode cleanup', () => {
  beforeEach(() => {
    lifecycleEvents = []
    captured = { engine: null, state: null, injected: undefined }
    document.body.innerHTML = ''
    app = null
    hostEl = null
  })

  it('mounts real panel content in the renderer-owned .dk-content element, then removeNode removes it and tears down the Vue component behind the Teleport', async () => {
    hostEl = document.createElement('div')
    document.body.appendChild(hostEl)

    const Root = defineComponent({
      setup() {
        return () => h(Dockista, { defaultLayout: twoConfig })
      },
    })

    app = createApp(Root)
    app.use(createDockistaPlugin({ panels: { lifecycle: LifecyclePanel } }))
    app.mount(hostEl)
    await settle()

    // The registered component's real output is in the DOM, inside the renderer-owned
    // content element for c1 — not just an empty container.
    const c1Content = document.querySelector('[data-panel-id="c1"]')
    expect(c1Content?.classList.contains('dk-content')).toBe(true)
    expect(c1Content?.querySelector('[data-testid="panel-c1"]')?.textContent).toBe('one')
    expect(lifecycleEvents).toContain('mount:c1')

    expect(captured.engine).toBeTruthy()
    captured.engine?.dispatch({ type: 'removeNode', nodeId: 'c1' })
    await settle()

    // The renderer's content element for c1 is gone from the DOM (cleanup)...
    expect(document.querySelector('[data-panel-id="c1"]')).toBeNull()
    // ...and the Vue component instance the Teleport held was actually unmounted.
    expect(lifecycleEvents).toContain('unmount:c1')
    // The untouched sibling is still live — proves this wasn't a full remount.
    expect(document.querySelector('[data-panel-id="c2"]')).toBeTruthy()
  })
})
