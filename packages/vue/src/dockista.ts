import {
  computed,
  defineComponent,
  h,
  inject,
  onMounted,
  onUnmounted,
  provide,
  ref,
  shallowRef,
  Suspense,
  Teleport,
  toRaw,
  watch,
} from 'vue'
import type { Component, PropType } from 'vue'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig, LayoutEngine, LayoutState, PanelNode } from '@dockista/core'
import { createDomRenderer } from '@dockista/dom'
import { changedOptions, liveOptions } from '@dockista/dom/internal'
import type { DomRenderer, DomRendererOptions, PanelApi } from '@dockista/dom'
import { renderPlaces } from './components'
import { PanelBoundary } from './panel-boundary'
import { DOCKISTA_ENGINE_KEY, DOCKISTA_RENDERER_KEY, DOCKISTA_REGISTRY_KEY, DOCKISTA_STATE_KEY } from './plugin'

// One mounted panel: the renderer-owned content element for a panel id and the current
// PanelNode (its panelState/title). Panels live in a reactive ref so a Teleport into
// `el` re-renders whenever `node` is replaced on update.
interface Panel {
  id: string
  el: HTMLElement
  node: PanelNode
  api: PanelApi
}

const component = defineComponent({
  name: 'Dockista',
  props: {
    /** The layout the engine starts from. Uncontrolled: read once, when the engine is
     * created, and later changes are ignored. To change the layout afterwards, dispatch
     * `loadLayout` via `useDockista().engine`. */
    defaultLayout: Object as PropType<LayoutConfig>,
    /** Map of panelType -> Vue component. Comes before the panels of the plugin. */
    panels: Object as PropType<Record<string, Component>>,
    /** Options for the DOM renderer. `features` are read once, everything else may change.
     * `onError` is also called for errors in your panels. */
    options: Object as PropType<DomRendererOptions>,
    /** An engine of your own instead of `defaultLayout`, to use it outside of the layout. Read
     * once. You destroy it, not this component. */
    engine: Object as PropType<LayoutEngine>,
    /** A renderer of your own, for example the one from `createPopout`. Read once. `options`
     * then only provides `onError` for the panels. */
    renderer: Object as PropType<DomRenderer>,
    /** Whether to show the layout here. False if something else mounts `renderer`, as
     * `initPopoutChild` does. This component then only renders the panels into it. */
    mount: { type: Boolean, default: true },
  },
  emits: {
    /** After every change of the layout, for example to save it with `serialize`. */
    layoutChange: null as unknown as (state: LayoutState) => void,
  },
  setup(props, { slots, expose, emit }) {
    const containerRef = ref<HTMLElement | null>(null)
    const appPanels = inject<Map<string, Component>>(DOCKISTA_REGISTRY_KEY, new Map())
    const registry = computed(() => new Map([...appPanels, ...Object.entries(props.panels ?? {})]))
    // Shallow, here and for `state`: a deep ref would hand out proxies of the engine's own
    // objects. They cannot be cloned, so saving them or sending them back would fail.
    const panels = shallowRef<Panel[]>([])

    // The engine has no DOM dependency, so create it synchronously here (not in
    // onMounted). That lets us provide the RAW engine — not a Ref — so useDockista() and
    // any host consumer inject a live engine immediately, and register panel factories
    // before renderer.mount (below).
    const ownsEngine = !props.engine
    const engine = toRaw(props.engine) ?? createLayoutEngine(withoutProxies(props.defaultLayout))
    const renderer = toRaw(props.renderer) ?? createDomRenderer(liveOptions(() => toRaw(props.options)))
    const state = shallowRef<LayoutState>(engine.getState())

    // provide() must run synchronously in setup() so slot descendants and the teleported
    // panels — which share this component's appContext — can inject.
    provide(DOCKISTA_ENGINE_KEY, engine)
    provide(DOCKISTA_RENDERER_KEY, renderer)
    provide(DOCKISTA_STATE_KEY, state)
    expose({ engine, renderer })

    const unsubscribe = engine.subscribe((next) => {
      state.value = next
      emit('layoutChange', next)
    })
    if (!props.renderer) {
      watch(() => toRaw(props.options), (next, before) => {
        const changed = changedOptions(before, next)
        if (changed) renderer.updateOptions(changed)
      })
    }

    // One factory per registered panelType, mirroring the DOM renderer's contract. Types that
    // are added later fill the panels that are waiting for them.
    const knownTypes = new Set<string>()
    watch(
      registry,
      () => {
        for (const panelType of registry.value.keys()) {
          if (knownTypes.has(panelType)) continue
          knownTypes.add(panelType)
          renderer.registerPanel(panelType, mountPanel)
        }
      },
      { immediate: true },
    )

    function mountPanel(el: HTMLElement, node: PanelNode, api: PanelApi) {
      const { id } = node
      panels.value = [...panels.value.filter((p) => p.id !== id), { id, el, node, api }]
      return {
        // Replace this panel's node so its Teleport re-renders with the new
        // panelState/title, keying panels by panel id (node identity).
        update: (next: PanelNode) => {
          panels.value = panels.value.map((p) => (p.el === el ? { id, el, node: next, api } : p))
        },
        dispose: () => {
          panels.value = panels.value.filter((p) => p.el !== el)
        },
      }
    }

    const mountsRenderer = props.mount
    onMounted(() => {
      if (mountsRenderer) renderer.mount(containerRef.value!, engine)
    })

    onUnmounted(() => {
      unsubscribe()
      if (mountsRenderer) renderer.unmount()
      if (ownsEngine) engine.destroy()
    })

    // One Teleport per panel wrapping the registered component. Teleport keeps each panel in
    // this component's vnode tree, so panels share appContext: host provide()s above the view,
    // the plugin's provides, and useDockista() all resolve.
    const renderPanel = ({ id, el, node, api }: Panel) => {
      const component = registry.value.get(node.panelType)
      if (!component) return null
      return h(Teleport, { to: el, key: id }, [
        h(PanelBoundary, { panelId: id, api, onError: props.options?.onError }, () =>
          // For panels with an async setup, which render nothing without it.
          h(Suspense, null, { default: () => h(component, panelProps(component, node)) }),
        ),
      ])
    }

    // A single root element, so that class, style and v-show on <Dockista> work. The slot takes
    // the height it needs, the layout gets the rest.
    return () =>
      h('div', { style: mountsRenderer ? ROOT_STYLE : { display: 'none' } }, [
        slots.default?.(),
        h('div', { ref: containerRef, style: { flex: '1', minHeight: 0 } }),
        panels.value.map(renderPanel),
        renderPlaces(engine, props.options?.onError),
      ])
  },
})

/** What a template ref on `<Dockista>` gives. `engine` and `renderer` are always there, although
 * the props of the same name are optional. */
type DockistaInstance = InstanceType<typeof component> & { engine: LayoutEngine; renderer: DomRenderer }

export const Dockista = component as typeof component & (new () => DockistaInstance)

const ROOT_STYLE = { display: 'flex', flexDirection: 'column', width: '100%', height: '100%' } as const

/** Plain data out of a `ref` or `reactive` layout. The engine clones it, and proxies cannot be
 * cloned. */
function withoutProxies<T>(value: T): T {
  const raw = toRaw(value)
  if (Array.isArray(raw)) return raw.map(withoutProxies) as T
  if (raw === null || typeof raw !== 'object' || Object.getPrototypeOf(raw) !== Object.prototype) return raw
  return Object.fromEntries(Object.entries(raw).map(([key, entry]) => [key, withoutProxies(entry)])) as T
}

interface ComponentOptions {
  props?: string[] | Record<string, unknown>
  mixins?: ComponentOptions[]
  extends?: ComponentOptions
  __asyncLoader?: unknown
}

/** The props for a panel, without those it does not declare. Vue would put them on its root
 * element as HTML attributes, with a tooltip over the whole panel and the wrong id. */
function panelProps(component: Component, node: PanelNode): Record<string, unknown> {
  const all = { state: node.panelState, title: node.title, id: node.id }
  const options = component as ComponentOptions
  // Not known for functions and components that are still loading.
  if (typeof component === 'function' || options.__asyncLoader) return all
  return Object.fromEntries(Object.entries(all).filter(([name]) => declares(options, name)))
}

function declares({ props = [], mixins = [], extends: base }: ComponentOptions, name: string): boolean {
  if (Array.isArray(props) ? props.includes(name) : name in props) return true
  return [...mixins, ...(base ? [base] : [])].some((part) => declares(part, name))
}
