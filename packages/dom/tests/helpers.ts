import type { PanelNode } from '@dockista/core'
import type { DomRenderer, PanelHandle } from '../src/renderer'

export function flushEngine(): Promise<void> {
  return new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => queueMicrotask(resolve))),
  )
}

export interface LifecycleHooks {
  onMount?: (el: HTMLElement, node: PanelNode) => void
  onUpdate?: (el: HTMLElement, node: PanelNode) => void
  onUnmount?: (el: HTMLElement, node: PanelNode) => void
}

/**
 * Registers the same lifecycle hooks for every panel type in `types`.
 *
 * The public API is per-type on purpose (a factory owns its panel), so a test that wants
 * to watch every panel regardless of type registers once per type. This helper keeps
 * that from drowning the assertions.
 */
export function observePanels(
  renderer: DomRenderer,
  types: readonly string[],
  hooks: LifecycleHooks,
): void {
  for (const type of types) {
    renderer.registerPanel(type, (el, node): PanelHandle => {
      hooks.onMount?.(el, node)
      return {
        update: (n) => hooks.onUpdate?.(el, n),
        dispose: () => hooks.onUnmount?.(el, node),
      }
    })
  }
}

/** happy-dom lays nothing out. Gives a row or column the pane sizes a browser would measure. */
export function stubPanes(el: HTMLElement, sizes: number[], splitterSize = 4): void {
  const isRow = el.classList.contains('dk-row')
  const measure = (target: HTMLElement, px: number): void => {
    target.getBoundingClientRect = () => new DOMRect(0, 0, isRow ? px : 100, isRow ? 100 : px)
  }
  const total = sizes.reduce((a, b) => a + b, 0) + (sizes.length - 1) * splitterSize
  measure(el, total)
  Object.defineProperty(el, isRow ? 'offsetWidth' : 'offsetHeight', { value: total, configurable: true })
  Array.from(el.children)
    .filter((child) => !child.classList.contains('dk-splitter'))
    .forEach((pane, i) => measure(pane as HTMLElement, sizes[i]))
}
