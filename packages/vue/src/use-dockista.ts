import { computed, inject, onScopeDispose, onUnmounted, shallowRef } from 'vue'
import type { Ref, WritableComputedRef } from 'vue'
import type { LayoutEngine, LayoutState, PanelNode } from '@dockista/core'
import type { DomRenderer, PanelApi, PanelEvents } from '@dockista/dom'
import { DOCKISTA_ENGINE_KEY, DOCKISTA_PANEL_KEY, DOCKISTA_RENDERER_KEY, DOCKISTA_STATE_KEY } from './plugin'

export interface UseDockista {
  engine: LayoutEngine
  renderer: DomRenderer
  /** The current layout, kept in sync with the engine. */
  state: Ref<LayoutState>
}

/**
 * Access the engine, renderer, and reactive layout state from inside a <Dockista> subtree.
 *
 * Throws when called outside one — the same contract as the React and Angular bridges,
 * so a missing provider fails loudly at the call site instead of handing back a null
 * engine that every caller has to re-check.
 */
export function useDockista(): UseDockista {
  const engine = inject<LayoutEngine | null>(DOCKISTA_ENGINE_KEY, null)
  const renderer = inject<DomRenderer | null>(DOCKISTA_RENDERER_KEY, null)
  const state = inject<Ref<LayoutState> | null>(DOCKISTA_STATE_KEY, null)

  if (!engine || !renderer || !state) {
    throw new Error('useDockista must be called inside a <Dockista> component')
  }

  return { engine, renderer, state }
}

/** The panel around the caller: change its title or state, close or activate it. */
export function usePanel(): PanelApi {
  const api = inject<PanelApi | null>(DOCKISTA_PANEL_KEY, null)
  if (!api) throw new Error('usePanel must be called inside a panel')
  return api
}

/**
 * The `panelState` of the panel around the caller as a ref. Assign a new object to change it.
 *
 * The `state` prop follows one frame after a command. That is too late for an input, which would
 * show the old text for a moment. This ref has the new value at once.
 */
export function usePanelState<S = unknown>(): WritableComputedRef<S> {
  const { engine } = useDockista()
  const { id, setState } = usePanel()
  let last: S
  // The last one for the moment between the removal of the panel and its unmount.
  const read = (): S => {
    const node = engine.findNode(id) as PanelNode | undefined
    return (last = node ? (node.panelState as S) : last)
  }
  const value = shallowRef(read()) as Ref<S>
  const update = (): void => { value.value = read() }
  onScopeDispose(engine.subscribe(update))
  return computed({
    get: () => value.value,
    set(next) {
      setState(next)
      update()
    },
  })
}

/** Tells the component when its panel becomes visible or active, gets another size or moves to
 * another part of the layout. `getState` is asked for the panelState before the panel closes. */
export function usePanelEvents(events: PanelEvents): void {
  onUnmounted(usePanel().observe(events))
}
