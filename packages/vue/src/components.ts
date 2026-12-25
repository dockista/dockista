import { h, shallowRef, Teleport } from 'vue'
import type { Component, ShallowRef, VNode } from 'vue'
import type { LayoutEngine, PanelNode, StackNode } from '@dockista/core'
import { customTabs, emptyState, headerSlots } from '@dockista/dom'
import type { PanelApi, RendererFeature, SlotFactory, TabFactory } from '@dockista/dom'
import { PanelBoundary } from './panel-boundary'

// The features below run inside the renderer and know nothing of Vue. They leave what should be
// where in a ref that belongs to the engine, and <Dockista> renders it.
interface Place {
  el: HTMLElement
  component: Component
  props: Record<string, unknown>
  api?: PanelApi
}
type Places = ShallowRef<ReadonlyMap<string, Place>>
const all = new WeakMap<LayoutEngine, Places>()

export function placesOf(engine: LayoutEngine): Places {
  let places = all.get(engine)
  if (!places) all.set(engine, (places = shallowRef(new Map())))
  return places
}

function set(engine: LayoutEngine, key: string, place: Place | null): void {
  const places = placesOf(engine)
  const next = new Map(places.value)
  if (place) next.set(key, place)
  else next.delete(key)
  places.value = next
}

/** Renders what tabComponents, headerComponents and emptyComponent put into the layout. */
export function renderPlaces(engine: LayoutEngine, onError?: (id: string, error: unknown) => void): VNode[] {
  return [...placesOf(engine).value].map(([key, { el, component, props, api }]) =>
    h(Teleport, { to: el, key }, [
      h(PanelBoundary, { panelId: key, api, quiet: true, onError }, () => h(component, props)),
    ]))
}

/** Tabs with a component as their content, for `options.features`. They are chosen by the
 * `tabType` of a panel, `fallback` is for all panels without one. The component gets the props
 * `panel` and `api`. */
export function tabComponents(components: Record<string, Component>, fallback?: Component): RendererFeature {
  return (context) => {
    const toFactory = (component: Component): TabFactory => (el, node, api) => {
      const key = `tab ${node.id}`
      const show = (panel: PanelNode): void => set(context.appEngine, key, { el, component, props: { panel, api }, api })
      show(node)
      return { update: show, dispose: () => set(context.appEngine, key, null) }
    }
    const factories = Object.fromEntries(Object.entries(components).map(([tabType, component]) => [tabType, toFactory(component)]))
    return customTabs(factories, fallback && toFactory(fallback))(context)
  }
}

/** Components in the header of every stack, for `options.features`: in front of the tabs, right
 * behind them, and at the end. They get the prop `stack`. */
export function headerComponents(parts: { left?: Component; afterTabs?: Component; right?: Component }): RendererFeature {
  const toFactory = (name: string, component: Component | undefined): SlotFactory | undefined => component && ((el, first, { appEngine: engine }) => {
    const key = `${name} ${first.id}`
    const show = (stack: StackNode): void => set(engine, key, { el, component, props: { stack } })
    show(first)
    return { update: show, dispose: () => set(engine, key, null) }
  })
  return headerSlots({ left: toFactory('left', parts.left), afterTabs: toFactory('afterTabs', parts.afterTabs), right: toFactory('right', parts.right) })
}

/** A component for an empty layout and for empty stacks, for `options.features`. Its prop `stack`
 * is null if the whole layout is empty. */
export function emptyComponent(component: Component): RendererFeature {
  return (context) => emptyState((el, stack) => {
    const key = `empty ${stack?.id ?? ''}`
    set(context.appEngine, key, { el, component, props: { stack } })
    return () => set(context.appEngine, key, null)
  })(context)
}
