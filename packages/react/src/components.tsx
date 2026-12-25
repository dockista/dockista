import React, { memo, useSyncExternalStore } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { LayoutEngine, PanelNode, StackNode } from '@dockista/core'
import { customTabs, emptyState, headerSlots } from '@dockista/dom'
import type { PanelApi, RendererFeature, SlotFactory, TabFactory } from '@dockista/dom'
import { PanelContext } from './context'
import { PanelBoundary } from './panel-slot'

// The features below run inside the renderer and know nothing of React. They leave what should
// be where in a store that belongs to the engine, and the provider renders it.
interface Place {
  el: HTMLElement
  content: ReactNode
}
interface PlaceStore {
  places: ReadonlyMap<string, Place>
  set(key: string, place: Place | null): void
  subscribe(listener: () => void): () => void
}
const stores = new WeakMap<LayoutEngine, PlaceStore>()

function storeOf(engine: LayoutEngine): PlaceStore {
  let store = stores.get(engine)
  if (!store) {
    const listeners = new Set<() => void>()
    store = {
      places: new Map(),
      set(key, place) {
        const next = new Map(this.places)
        if (place) next.set(key, place)
        else next.delete(key)
        this.places = next
        for (const listener of listeners) listener()
      },
      subscribe(listener) {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    }
    stores.set(engine, store)
  }
  return store
}

/** Renders what tabComponents, headerComponents and emptyComponent put into the layout. */
export function Places({ engine, onError }: { engine: LayoutEngine; onError: (id: string, error: unknown) => void }) {
  const store = storeOf(engine)
  const read = () => store.places
  const places = useSyncExternalStore(store.subscribe, read, read)
  return <>{[...places].map(([key, { el, content }]) => <PlaceSlot key={key} id={key} el={el} content={content} onError={onError} />)}</>
}

// Memoized: `content` is only a new element when this very place changes.
const PlaceSlot = memo(function PlaceSlot({ id, el, content, onError }: Place & { id: string; onError: (id: string, error: unknown) => void }) {
  return createPortal(<PanelBoundary quiet onError={(error) => onError(id, error)}>{content}</PanelBoundary>, el)
})

export interface TabProps {
  panel: PanelNode
  api: PanelApi
}

/** Tabs with a component as their content, for `options.features`. They are chosen by the
 * `tabType` of a panel, `fallback` is for all panels without one. Hooks such as usePanelState
 * work in them. */
export function tabComponents(components: Record<string, ComponentType<TabProps>>, fallback?: ComponentType<TabProps>): RendererFeature {
  return (context) => {
    const store = storeOf(context.appEngine)
    const toFactory = (Tab: ComponentType<TabProps>): TabFactory => (el, node, api) => {
      const key = `tab ${node.id}`
      const show = (panel: PanelNode): void =>
        store.set(key, { el, content: <PanelContext.Provider value={{ node: panel, api }}><Tab panel={panel} api={api} /></PanelContext.Provider> })
      show(node)
      return { update: show, dispose: () => store.set(key, null) }
    }
    const factories = Object.fromEntries(Object.entries(components).map(([tabType, Tab]) => [tabType, toFactory(Tab)]))
    return customTabs(factories, fallback && toFactory(fallback))(context)
  }
}

export interface HeaderProps {
  stack: StackNode
}

/** Components in the header of every stack, for `options.features`: in front of the tabs, right
 * behind them, and at the end. */
export function headerComponents(parts: { left?: ComponentType<HeaderProps>; afterTabs?: ComponentType<HeaderProps>; right?: ComponentType<HeaderProps> }): RendererFeature {
  const toFactory = (name: string, Part: ComponentType<HeaderProps> | undefined): SlotFactory | undefined => Part && ((el, first, { appEngine }) => {
    const store = storeOf(appEngine)
    const key = `${name} ${first.id}`
    const show = (stack: StackNode): void => store.set(key, { el, content: <Part stack={stack} /> })
    show(first)
    return { update: show, dispose: () => store.set(key, null) }
  })
  return headerSlots({ left: toFactory('left', parts.left), afterTabs: toFactory('afterTabs', parts.afterTabs), right: toFactory('right', parts.right) })
}

/** A component for an empty layout and for empty stacks, for `options.features`. `stack` is null
 * if the whole layout is empty. */
export function emptyComponent(Empty: ComponentType<{ stack: StackNode | null }>): RendererFeature {
  return (context) => {
    const store = storeOf(context.appEngine)
    return emptyState((el, stack) => {
      const key = `empty ${stack?.id ?? ''}`
      store.set(key, { el, content: <Empty stack={stack} /> })
      return () => store.set(key, null)
    })(context)
  }
}
