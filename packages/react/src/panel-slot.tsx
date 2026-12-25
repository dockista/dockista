import React, { Component, Suspense, memo, useMemo } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { PanelNode } from '@dockista/core'
import type { PanelApi } from '@dockista/dom'
import { PanelContext } from './context'
import type { PanelComponent, PanelProps } from './context'

/** What `renderPanel` is called with. */
export interface PanelInfo extends PanelProps {
  panelType: string
}

interface BoundaryProps {
  onError: (error: unknown) => void
  /** Leaves an empty place instead of a message, where there is no room for one. */
  quiet?: boolean
  children: ReactNode
}

/** Without it, React removes the whole application when one panel throws. */
export class PanelBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: unknown): void {
    this.props.onError(error)
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    if (this.props.quiet) return null
    return (
      <div role="alert" style={{ padding: 12 }}>
        <p>This panel could not be shown.</p>
        <button type="button" onClick={() => this.setState({ failed: false })}>
          Try again
        </button>
      </div>
    )
  }
}

interface SlotProps {
  el: HTMLElement
  node: PanelNode
  api: PanelApi
  component: PanelComponent | undefined
  renderPanel: ((panel: PanelInfo) => ReactNode) | undefined
  onError: (panelId: string, error: unknown) => void
}

/**
 * One panel, rendered into the content element that the renderer owns. A portal, so that the
 * panel sees the React context of the application. Memoized: the node only changes with the
 * title or state of this very panel.
 */
export const PanelSlot = memo(function PanelSlot({ el, node, api, component, renderPanel, onError }: SlotProps) {
  const panel = useMemo(() => ({ node, api }), [node, api])
  return createPortal(
    <PanelContext.Provider value={panel}>
      <PanelBoundary onError={(error) => onError(node.id, error)}>
        {/* Else a panel that is still loading would hide the whole layout. */}
        <Suspense fallback={null}>
          <PanelContent node={node} component={component} renderPanel={renderPanel} />
        </Suspense>
      </PanelBoundary>
    </PanelContext.Provider>,
    el,
  )
})

function PanelContent({ node, component: Panel, renderPanel }: Pick<SlotProps, 'node' | 'component' | 'renderPanel'>) {
  const panel = { state: node.panelState, title: node.title, id: node.id }
  if (Panel) return <Panel {...panel} />
  // A plain call. As a component, an inline function would be a new type on every render and
  // the panel would lose its state.
  return <>{renderPanel?.({ ...panel, panelType: node.panelType })}</>
}
