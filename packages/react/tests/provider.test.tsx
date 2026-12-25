import { describe, it, expect, vi } from 'vitest'
import React, { useEffect } from 'react'
import { render, act } from '@testing-library/react'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig } from '@dockista/core'
import {
  DockistaProvider,
  DockistaView,
  Dockista,
  useDockista,
} from '../src'
import type { PanelProps, DockistaContextValue } from '../src'

// DockistaComponent used to exist purely to register a panel from inside the tree. That was
// a side effect wearing an element's clothes, so it is gone from the public API — this
// local helper does the same thing the real <Dockista> does: register via useDockista.
function RegisterPanel({
  panelType,
  component,
}: {
  panelType: string
  component: React.ComponentType<PanelProps>
}) {
  const { registerPanel } = useDockista()
  useEffect(() => {
    registerPanel(panelType, component)
  }, [panelType, component, registerPanel])
  return null
}

// One component, id "c1", so tests can query [data-panel-id="c1"].
function oneComponentConfig(state: unknown = { count: 1 }): LayoutConfig {
  return {
    root: {
      type: 'stack',
      id: 's',
      activeIndex: 0,
      children: [
        { type: 'panel', id: 'c1', panelType: 'panel', title: 'Panel', panelState: state },
      ],
    },
  }
}

// Host React context provided ABOVE DockistaProvider. A panel can only read it if
// it lives in the SAME React tree as the provider (proves single tree).
const HostContext = React.createContext('default-host')

// Panel reads BOTH the host context and the dockista context. useDockista()
// throws if the panel is not inside the provider's tree, so a passing render proves the
// engine is reachable AND the host provider above is visible.
function Panel({ state }: PanelProps) {
  const host = React.useContext(HostContext)
  useDockista() // throws unless inside the provider's single tree
  const count = (state as { count: number }).count
  return React.createElement('span', { 'data-testid': 'panel' }, `${host}:${count}`)
}

// Captures the context value (engine handle) so a test can dispatch commands.
function makeCapture() {
  const ref: { value: DockistaContextValue | null } = { value: null }
  function Capture() {
    ref.value = useDockista()
    return null
  }
  return { ref, Capture }
}

function panelText(container: HTMLElement, id = 'c1'): string {
  return container.querySelector(`[data-panel-id="${id}"]`)?.textContent ?? ''
}

// Two components so removeNode on one leaves a valid tree with the other still mounted.
function twoComponentConfig(): LayoutConfig {
  return {
    root: {
      type: 'stack',
      id: 's',
      activeIndex: 0,
      children: [
        { type: 'panel', id: 'c1', panelType: 'panel', title: 'One', panelState: { n: 1 } },
        { type: 'panel', id: 'c2', panelType: 'panel', title: 'Two', panelState: { n: 2 } },
      ],
    },
  }
}

// Records real mount/unmount effect lifecycle per panel id, so a test can prove the React
// tree behind a portal was actually torn down (effect cleanup ran), not just hidden.
function makeLifecyclePanel() {
  const events: string[] = []
  function LifecyclePanel({ id, state }: PanelProps) {
    useEffect(() => {
      events.push(`mount:${id}`)
      return () => {
        events.push(`unmount:${id}`)
      }
    }, [id])
    return React.createElement(
      'span',
      { 'data-testid': `panel-${id}` },
      String((state as { n: number }).n),
    )
  }
  return { events, LifecyclePanel }
}

describe('DockistaProvider (portal-based, single tree)', () => {
  it('a panel reads the engine via useDockista AND a host context provided above the provider', () => {
    const { container } = render(
      React.createElement(
        HostContext.Provider,
        { value: 'host-value' },
        React.createElement(
          DockistaProvider,
          { defaultLayout: oneComponentConfig(), children: null },
          React.createElement(DockistaView),
          React.createElement(RegisterPanel, { panelType: 'panel', component: Panel }),
        ),
      ),
    )
    // If the panel lived in a separate React root, useDockista would throw and the
    // host context would be "default-host". Single tree => "host-value:1".
    expect(panelText(container)).toBe('host-value:1')
  })

  it('setPanelState re-renders the panel with the new panelState prop', async () => {
    const { ref, Capture } = makeCapture()
    const { container } = render(
      React.createElement(
        HostContext.Provider,
        { value: 'host-value' },
        React.createElement(
          DockistaProvider,
          { defaultLayout: oneComponentConfig({ count: 1 }), children: null },
          React.createElement(DockistaView),
          React.createElement(RegisterPanel, { panelType: 'panel', component: Panel }),
          React.createElement(Capture),
        ),
      ),
    )
    expect(panelText(container)).toBe('host-value:1')

    const engine = ref.value!.engine
    await act(async () => {
      engine.dispatch({ type: 'setPanelState', nodeId: 'c1', state: { count: 42 } })
      // RAF-batched notify -> renderer.onComponentUpdate -> setPanels. Flush inside act.
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => queueMicrotask(() => resolve(undefined)))),
      )
    })
    expect(panelText(container)).toBe('host-value:42')
  })

  it('a component registered AFTER the panel already mounted fills the mounted panel', () => {
    const { rerender, container } = render(
      React.createElement(
        HostContext.Provider,
        { value: 'host-value' },
        React.createElement(
          DockistaProvider,
          { defaultLayout: oneComponentConfig(), children: null },
          React.createElement(DockistaView),
        ),
      ),
    )
    // No component registered yet: the panel mounted (content element exists) but is empty.
    expect(container.querySelector('[data-panel-id="c1"]')).toBeTruthy()
    expect(panelText(container)).toBe('')

    // Register the component now — must fill the already-mounted panel.
    rerender(
      React.createElement(
        HostContext.Provider,
        { value: 'host-value' },
        React.createElement(
          DockistaProvider,
          { defaultLayout: oneComponentConfig(), children: null },
          React.createElement(DockistaView),
          React.createElement(RegisterPanel, { panelType: 'panel', component: Panel }),
        ),
      ),
    )
    expect(panelText(container)).toBe('host-value:1')
  })

  it('under StrictMode the double-mount does not leak — exactly one panel, correct content, no throw', () => {
    const { container } = render(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(
          HostContext.Provider,
          { value: 'host-value' },
          React.createElement(
            DockistaProvider,
            { defaultLayout: oneComponentConfig(), children: null },
            React.createElement(DockistaView),
            React.createElement(RegisterPanel, { panelType: 'panel', component: Panel }),
          ),
        ),
      ),
    )
    // No duplicate roots, no duplicate portals.
    expect(container.querySelectorAll('.dk-root').length).toBe(1)
    expect(container.querySelectorAll('[data-testid="panel"]').length).toBe(1)
    expect(panelText(container)).toBe('host-value:1')
  })

  it('#6: unmounting the provider calls engine.destroy() (releases rAF + listeners)', async () => {
    const { ref, Capture } = makeCapture()
    const { unmount } = render(
      React.createElement(
        DockistaProvider,
        { defaultLayout: oneComponentConfig(), children: null },
        React.createElement(DockistaView),
        React.createElement(Capture),
      ),
    )
    const engine = ref.value!.engine
    const destroySpy = vi.spyOn(engine, 'destroy')

    unmount()
    // destroy() is deferred to a microtask (safety, see below) — flush it.
    await new Promise<void>((resolve) => queueMicrotask(() => resolve()))

    expect(destroySpy).toHaveBeenCalledTimes(1)
  })

  it('#6/4.1: StrictMode double-mount does NOT destroy the engine — it stays usable after remount', async () => {
    const { ref, Capture } = makeCapture()
    render(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(
          DockistaProvider,
          { defaultLayout: oneComponentConfig(), children: null },
          React.createElement(DockistaView),
          React.createElement(Capture),
        ),
      ),
    )
    const engine = ref.value!.engine
    const destroySpy = vi.spyOn(engine, 'destroy')

    // Flush the microtask a deferred destroy() would run on, so this isn't a false
    // negative from the check simply running before the callback had a chance to fire.
    await act(async () => {
      await new Promise<void>((resolve) => queueMicrotask(() => resolve()))
    })
    expect(destroySpy).not.toHaveBeenCalled()

    // The engine must still be live post-remount: dispatch has to actually mutate state.
    engine.dispatch({ type: 'setPanelState', nodeId: 'c1', state: { count: 99 } })
    const node = engine.findNode('c1') as { panelState: { count: number } } | undefined
    expect(node?.panelState.count).toBe(99)
  })
})

describe('Dockista (standalone convenience view)', () => {
  it('renders panels from a components map inside its own provider tree', () => {
    const { container } = render(
      React.createElement(
        HostContext.Provider,
        { value: 'host-value' },
        React.createElement(Dockista, {
          defaultLayout: oneComponentConfig(),
          panels: { panel: Panel },
        }),
      ),
    )
    expect(container.querySelector('.dk-root')).toBeTruthy()
    expect(panelText(container)).toBe('host-value:1')
  })
})

describe('integration — panel content renders, then removeNode cleans up', () => {
  it('mounts real panel content in the renderer-owned .dk-content element, then removeNode removes it and unmounts the React tree behind the portal', async () => {
    const { events, LifecyclePanel } = makeLifecyclePanel()
    const { ref, Capture } = makeCapture()
    const { container } = render(
      React.createElement(
        DockistaProvider,
        { defaultLayout: twoComponentConfig(), children: null },
        React.createElement(DockistaView),
        React.createElement(RegisterPanel, { panelType: 'panel', component: LifecyclePanel }),
        React.createElement(Capture),
      ),
    )

    // The registered component's real output is in the DOM, inside the renderer-owned
    // content element for c1 — not just an empty container.
    const c1Content = container.querySelector('[data-panel-id="c1"]')
    expect(c1Content?.classList.contains('dk-content')).toBe(true)
    expect(c1Content?.querySelector('[data-testid="panel-c1"]')?.textContent).toBe('1')
    expect(events).toContain('mount:c1')

    const engine = ref.value!.engine
    await act(async () => {
      engine.dispatch({ type: 'removeNode', nodeId: 'c1' })
      // RAF-batched notify -> renderer.onComponentUnmount -> setPanels. Flush inside act.
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => queueMicrotask(() => resolve(undefined)))),
      )
    })

    // The renderer's content element for c1 is gone from the DOM (cleanup)...
    expect(container.querySelector('[data-panel-id="c1"]')).toBeNull()
    // ...and the React tree the portal held was actually torn down, not just hidden.
    expect(events).toContain('unmount:c1')
    // The untouched sibling is still live — proves this wasn't a full remount.
    expect(container.querySelector('[data-panel-id="c2"]')).toBeTruthy()
  })
})
