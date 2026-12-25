import { stacksOf } from '@dockista/core/internal'
import type { StackNode } from '@dockista/core'
import type { RendererFeature } from './feature'

/** Fills an empty layout, or a stack without tabs if `stack` is given. May return a function
 * that is called when a panel comes. */
export type EmptyRenderer = (element: HTMLElement, stack: StackNode | null) => (() => void) | void

/** Shows something of your own where no panel is open. */
export function emptyState(render: EmptyRenderer): RendererFeature {
  return ({ root }) => {
    // By stack id, '' is the layout itself.
    const shown = new Map<string, { el: HTMLElement; dispose: (() => void) | void }>()

    function show(id: string, parent: Element, stack: StackNode | null): void {
      if (shown.has(id)) return
      const el = root.ownerDocument.createElement('div')
      el.className = 'dk-empty'
      parent.append(el)
      const entry: { el: HTMLElement; dispose: (() => void) | void } = { el, dispose: undefined }
      shown.set(id, entry)
      entry.dispose = render(el, stack)
    }
    function hide(id: string): void {
      const { el, dispose } = shown.get(id)!
      shown.delete(id)
      el.remove()
      dispose?.()
    }

    return {
      update(state) {
        const empty = new Map(stacksOf(state).filter((s) => s.children.length === 0).map((s) => [s.id, s]))
        for (const id of [...shown.keys()]) if (id === '' ? state.root : !empty.has(id)) hide(id)
        if (!state.root) show('', root, null)
        if (empty.size === 0) return
        for (const el of root.querySelectorAll<HTMLElement>('.dk-stack')) {
          const stack = el.closest('.dk-root') === root && empty.get(el.dataset.nodeId!)
          if (stack) show(stack.id, el, stack)
        }
      },
      destroy() {
        for (const id of [...shown.keys()]) hide(id)
      },
    }
  }
}
