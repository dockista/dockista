import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useSyncExternalStore } from 'react'
import type { JSXElementConstructor } from 'react'
import type { LayoutEngine, LayoutState, PanelNode } from '@dockista/core'
import type { DomRenderer, PanelApi, PanelEvents } from '@dockista/dom'

/** Props every panel component receives. */
export interface PanelProps<S = unknown> {
  /** This panel's `panelState` from the layout tree. */
  state: S
  title: string
  id: string
}

/** A component that can be registered as a panel. `any`, because each one has its own type of
 * `state`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PanelComponent = JSXElementConstructor<PanelProps<any>>

/** The same object for the whole life of the provider, so reading it never causes a render.
 * For the current layout, see useLayoutState. */
export interface DockistaContextValue {
  engine: LayoutEngine
  renderer: DomRenderer
  registerPanel: (panelType: string, component: PanelComponent) => void
}

export const DockistaContext = createContext<DockistaContextValue | null>(null)

/** The panel around the caller. */
export const PanelContext = createContext<{ node: PanelNode; api: PanelApi } | null>(null)

export function useDockista(): DockistaContextValue {
  const ctx = useContext(DockistaContext)
  if (!ctx) throw new Error('useDockista must be used inside <Dockista> or <DockistaProvider>')
  return ctx
}

/** The panel around the caller: change its title, close or activate it. The same object as long
 * as the panel is open. */
export function usePanel(): PanelApi {
  const panel = useContext(PanelContext)
  if (!panel) throw new Error('usePanel must be used inside a panel')
  return panel.api
}

/** Tells the component when its panel becomes visible or active, gets another size or moves to
 * another part of the layout. `getState` is asked for the panelState before the panel closes.
 * The functions may be inline, the latest ones are called. */
export function usePanelEvents(events: PanelEvents): void {
  const api = usePanel()
  const latest = useRef(events)
  useEffect(() => {
    latest.current = events
  })
  const names = (Object.keys(events) as (keyof PanelEvents)[]).filter((name) => events[name]).join()
  useEffect(() => {
    const call = (name: string) => [name, (...args: unknown[]) =>
      (latest.current[name as keyof PanelEvents] as ((...args: unknown[]) => unknown) | undefined)?.(...args)]
    return api.observe(Object.fromEntries(names.split(',').map(call)) as PanelEvents)
  }, [api, names])
}

const wholeState = (state: LayoutState): unknown => state

/**
 * The current layout, or the part of it that `selector` returns. The component renders again
 * when that part is a different value. Without a selector that is every layout change,
 * including each step of a splitter drag.
 */
export function useLayoutState(): LayoutState
export function useLayoutState<T>(selector: (state: LayoutState) => T): T
export function useLayoutState(selector: (state: LayoutState) => unknown = wholeState): unknown {
  const { engine } = useDockista()
  // One result per layout state. React compares two calls in a row and would render forever
  // with a selector that builds a new object each time.
  const read = useMemo(() => {
    let last: { state: LayoutState; selected: unknown } | undefined
    return () => {
      const state = engine.getState()
      if (last?.state !== state) last = { state, selected: selector(state) }
      return last.selected
    }
  }, [engine, selector])
  return useSyncExternalStore(engine.subscribe, read, read)
}

/**
 * The `panelState` of the panel around the caller and a function to change it, like useState.
 *
 * The `state` prop follows one frame after a command. That is too late for a controlled input:
 * React would put the old text back and the cursor at the end. This hook has the new value in
 * the same event.
 */
export function usePanelState<S = unknown>(): [state: S, setState: (next: S | ((previous: S) => S)) => void] {
  const { engine } = useDockista()
  const panel = useContext(PanelContext)
  if (!panel) throw new Error('usePanelState must be used inside a panel')
  const { node } = panel
  const [, renderNow] = useReducer((count: number) => count + 1, 0)

  // `node` for the moment between the removal of the panel and its unmount.
  const read = (): S => ((engine.findNode(node.id) as PanelNode | undefined) ?? node).panelState as S
  const { id } = node
  const setState = useCallback(
    (next: S | ((previous: S) => S)) => {
      const panel = engine.findNode(id) as PanelNode | undefined
      if (!panel) return
      const state = typeof next === 'function' ? (next as (previous: S) => S)(panel.panelState as S) : next
      engine.dispatch({ type: 'setPanelState', nodeId: id, state })
      renderNow()
    },
    [engine, id],
  )
  return [useSyncExternalStore(engine.subscribe, read, read), setState]
}
