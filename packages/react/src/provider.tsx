import React, { useCallback, useEffect, useInsertionEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createLayoutEngine } from '@dockista/core'
import { rootsOf } from '@dockista/core/internal'
import type { LayoutConfig, LayoutEngine, LayoutNode, LayoutState, PanelNode } from '@dockista/core'
import { createDomRenderer } from '@dockista/dom'
import { changedOptions, liveOptions } from '@dockista/dom/internal'
import type { DomRenderer, DomRendererOptions, PanelApi } from '@dockista/dom'
import { Places } from './components'
import { DockistaContext } from './context'
import type { DockistaContextValue, PanelComponent } from './context'
import { PanelSlot } from './panel-slot'
import type { PanelInfo } from './panel-slot'

export interface DockistaProviderProps {
  /** The layout the engine starts from. Uncontrolled, like React's own `defaultValue`:
   * it is read once, when the provider first mounts, and later changes are ignored.
   * To change the layout afterwards, dispatch `loadLayout` via `useDockista().engine`. */
  defaultLayout?: LayoutConfig
  /** Map of panelType -> React component. Define it outside of your component: one that is a
   * new function on every render loses its state each time. */
  panels?: Record<string, PanelComponent>
  /** Renders the panels whose type is not in `panels`. May be an inline function that uses
   * values of the component around it. */
  renderPanel?: (panel: PanelInfo) => ReactNode
  /** Options for the DOM renderer. `features` are read once. The callbacks `canClose`, `onError`
   * and `onPopout` may be inline functions. Any other option that changes draws all headers
   * again, so define arrays such as `headerButtons` outside of your component. `onError` is also
   * called for errors in your panels. */
  options?: DomRendererOptions
  /** Called after every change of the layout, for example to save it with `serialize`. */
  onLayoutChange?: (state: LayoutState) => void
  /** An engine of your own instead of `defaultLayout`, to use it outside of the layout. Read
   * once. You destroy it, not the provider. */
  engine?: LayoutEngine
  /** A renderer of your own, for example the one from `createPopout`. Read once. `options`
   * then only provides `onError` for the panels. */
  renderer?: DomRenderer
  children?: ReactNode
}

// One mounted panel: the renderer-owned content element and the current PanelNode.
interface Panel {
  el: HTMLElement
  node: PanelNode
  api: PanelApi
}

// Panel types have to be registered before the DockistaView below mounts the renderer in its
// effect: a renderer from outside may still have the factories of an earlier provider. React 18
// warns about useLayoutEffect on the server.
const useEarlyEffect = typeof document === 'undefined' ? useEffect : useLayoutEffect

/**
 * Holds one layout and renders its panels. It has no DOM of its own: place a DockistaView
 * inside, and next to it whatever needs useDockista, such as a toolbar.
 */
export function DockistaProvider(props: DockistaProviderProps) {
  const { panels, renderPanel, options, children } = props
  const latestOptions = useRef(options)
  const latestOnChange = useRef(props.onLayoutChange)
  useEffect(() => {
    latestOnChange.current = props.onLayoutChange
  })

  const [registered, setRegistered] = useState<Record<string, PanelComponent>>({})
  const [mounted, setMounted] = useState<Panel[]>([])
  const [context] = useState<DockistaContextValue>(() => ({
    engine: props.engine ?? createLayoutEngine(props.defaultLayout),
    renderer: props.renderer ?? createDomRenderer(liveOptions(() => latestOptions.current)),
    registerPanel: (panelType, component) => setRegistered((prev) => ({ ...prev, [panelType]: component })),
  }))
  const { engine, renderer } = context
  const ownsEngine = useRef(!props.engine).current
  const ownsRenderer = useRef(!props.renderer).current

  useEffect(() => {
    const before = latestOptions.current
    latestOptions.current = options
    const changed = ownsRenderer ? changedOptions(before, options) : null
    if (changed) renderer.updateOptions(changed)
  })
  useEffect(() => engine.subscribe((state) => latestOnChange.current?.(state)), [engine])

  const components = useMemo(
    () => new Map(Object.entries({ ...registered, ...panels })),
    [registered, panels],
  )

  // The renderer gets one factory per panel type. It only hands over the element. Which
  // component goes there is decided while rendering, so it is always the current one.
  const knownTypes = useRef(new Set<string>()).current
  const addType = useCallback((panelType: string) => {
    if (knownTypes.has(panelType)) return
    knownTypes.add(panelType)
    renderer.registerPanel(panelType, (el, node, api) => {
      setMounted((prev) => [...prev.filter((p) => p.node.id !== node.id), { el, node, api }])
      return {
        update: (next) => setMounted((prev) => prev.map((p) => (p.el === el ? { el, node: next, api } : p))),
        dispose: () => setMounted((prev) => prev.filter((p) => p.el !== el)),
      }
    })
  }, [knownTypes, renderer])

  useEarlyEffect(() => {
    for (const panelType of components.keys()) addType(panelType)
  }, [components, addType])

  const rendersAnyType = renderPanel !== undefined
  useEarlyEffect(() => {
    if (!rendersAnyType) return
    const addTypesOf = (node: LayoutNode): void => {
      if (node.type === 'panel') addType(node.panelType)
      else node.children.forEach(addTypesOf)
    }
    rootsOf(engine.getState()).forEach(addTypesOf)
    return engine.subscribe((state) => rootsOf(state).forEach(addTypesOf))
  }, [rendersAnyType, addType, engine])

  // An insertion effect, because React cleans it up on the real unmount only. Other effects
  // are also cleaned up in StrictMode's rehearsal and when <Activity> hides the layout, and a
  // destroyed engine cannot be brought back.
  useInsertionEffect(() => () => {
    if (ownsEngine) engine.destroy()
  }, [engine, ownsEngine])

  const reportError = useCallback((panelId: string, error: unknown) => {
    // Without onError nothing is lost: React has logged the error.
    latestOptions.current?.onError?.(panelId, error)
  }, [])

  return (
    <DockistaContext.Provider value={context}>
      {children}
      <Places engine={engine} onError={reportError} />
      {mounted.map(({ el, node, api }) => {
        const component = components.get(node.panelType)
        return (
          <PanelSlot
            key={node.id}
            el={el}
            node={node}
            api={api}
            component={component}
            renderPanel={component ? undefined : renderPanel}
            onError={reportError}
          />
        )
      })}
    </DockistaContext.Provider>
  )
}
