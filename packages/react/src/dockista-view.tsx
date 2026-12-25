import React, { useEffect, useInsertionEffect, useRef } from 'react'
import { DockistaProvider } from './provider'
import type { DockistaProviderProps } from './provider'
import { useDockista } from './context'

const VIEW_STYLE = { flex: 1, width: '100%', height: '100%', minWidth: 0, minHeight: 0 }

/** The place of the layout inside a DockistaProvider. It fills its parent, which needs a height.
 * In a flex container it takes the space that is left. */
export function DockistaView() {
  const { engine, renderer } = useDockista()
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = containerRef.current!
    // Still in place if this is StrictMode's second run or if <Activity> shows the layout
    // again. Mounting anew would cost the panels their state.
    if (renderer.getRootElement()?.parentNode !== container) renderer.mount(container, engine)
  }, [engine, renderer])

  // Cleaned up on the real unmount only, see DockistaProvider. In a microtask, because
  // unmounting sets state, which is not allowed in here.
  useInsertionEffect(() => () => {
    const container = containerRef.current
    queueMicrotask(() => {
      // Another DockistaView may have taken over.
      if (container && renderer.getRootElement()?.parentNode === container) renderer.unmount()
    })
  }, [renderer])

  return <div ref={containerRef} style={VIEW_STYLE} />
}

/**
 * The drop-in view: one layout, one map of panels, no wiring.
 *
 * To render your own components with access to the engine, such as a toolbar, use
 * DockistaProvider and DockistaView.
 */
export function Dockista(props: Omit<DockistaProviderProps, 'children'>) {
  return (
    <DockistaProvider {...props}>
      <DockistaView />
    </DockistaProvider>
  )
}
