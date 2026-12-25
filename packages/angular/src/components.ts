import type { Type } from '@angular/core'
import type { LayoutEngine, PanelNode, StackNode } from '@dockista/core'
import { customTabs, emptyState, headerSlots } from '@dockista/dom'
import type { RendererFeature, SlotFactory, TabFactory } from '@dockista/dom'

/** Creates components inside the layout. The service of <dockista> is one. */
export interface ComponentHost {
  attach(id: string, el: HTMLElement, component: Type<unknown>, inputs: Record<string, unknown>): { update(inputs: Record<string, unknown>): void; destroy(): void }
}

// The features below run inside the renderer and know nothing of Angular. In a window of its own
// the renderer may even start before <dockista>, so what comes first waits for it.
interface Link {
  host: ComponentHost | null
  waiting: ((host: ComponentHost) => void)[]
}
const links = new WeakMap<LayoutEngine, Link>()

function linkOf(engine: LayoutEngine): Link {
  let link = links.get(engine)
  if (!link) links.set(engine, (link = { host: null, waiting: [] }))
  return link
}

export function connectHost(engine: LayoutEngine, host: ComponentHost): void {
  const link = linkOf(engine)
  link.host = host
  for (const start of link.waiting.splice(0)) start(host)
}

function attach(engine: LayoutEngine, id: string, el: HTMLElement, component: Type<unknown>, first: Record<string, unknown>) {
  let inputs = first
  let ref: ReturnType<ComponentHost['attach']> | null = null
  let isGone = false
  const start = (host: ComponentHost): void => { if (!isGone) ref = host.attach(id, el, component, inputs) }
  const link = linkOf(engine)
  if (link.host) start(link.host)
  else link.waiting.push(start)
  return {
    update(next: Record<string, unknown>): void {
      inputs = next
      ref?.update(next)
    },
    destroy(): void {
      isGone = true
      ref?.destroy()
    },
  }
}

/** Tabs with a component as their content, for `options.features`. They are chosen by the
 * `tabType` of a panel, `fallback` is for all panels without one. The component gets the inputs
 * `panel` and `api`, if it has them. */
export function tabComponents(components: Record<string, Type<unknown>>, fallback?: Type<unknown>): RendererFeature {
  return (context) => {
    const toFactory = (component: Type<unknown>): TabFactory => (el, first, api) => {
      const ref = attach(context.appEngine, `tab ${first.id}`, el, component, { panel: first, api })
      return { update: (panel: PanelNode) => ref.update({ panel, api }), dispose: () => ref.destroy() }
    }
    const factories = Object.fromEntries(Object.entries(components).map(([tabType, component]) => [tabType, toFactory(component)]))
    return customTabs(factories, fallback && toFactory(fallback))(context)
  }
}

/** Components in the header of every stack, for `options.features`: in front of the tabs, right
 * behind them, and at the end. They get the input `stack`. */
export function headerComponents(parts: { left?: Type<unknown>; afterTabs?: Type<unknown>; right?: Type<unknown> }): RendererFeature {
  const toFactory = (name: string, component: Type<unknown> | undefined): SlotFactory | undefined => component && ((el, first, { appEngine: engine }) => {
    const ref = attach(engine, `${name} ${first.id}`, el, component, { stack: first })
    return { update: (stack: StackNode) => ref.update({ stack }), dispose: () => ref.destroy() }
  })
  return headerSlots({ left: toFactory('left', parts.left), afterTabs: toFactory('afterTabs', parts.afterTabs), right: toFactory('right', parts.right) })
}

/** A component for an empty layout and for empty stacks, for `options.features`. Its input
 * `stack` is null if the whole layout is empty. */
export function emptyComponent(component: Type<unknown>): RendererFeature {
  return (context) => emptyState((el, stack) => {
    const ref = attach(context.appEngine, `empty ${stack?.id ?? ''}`, el, component, { stack })
    return () => ref.destroy()
  })(context)
}
