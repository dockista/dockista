import type { RendererFeature } from './feature'

/** A double click on the free part of a header maximizes the stack or puts it back, one on a
 * splitter gives all panes of the row or column the same size. */
export function doubleClicks(): RendererFeature {
  return ({ root, engine }) => {
    const onDoubleClick = (e: MouseEvent): void => {
      const target = e.target as Element
      if (e.defaultPrevented || target.closest('.dk-root') !== root || target.closest('.dk-tab, button, input, [data-tab-group]')) return
      const id = target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId
      if (id === undefined || engine.getState().settings.locked) return
      if (target.closest('.dk-splitter')) return engine.dispatch({ type: 'distributeSizes', nodeId: id })
      const stack = engine.findNode(id)
      if (!target.closest('.dk-header') || stack?.type !== 'stack' || stack.maximizable === false) return
      engine.dispatch(engine.getState().maximizedNodeId ? { type: 'restore' } : { type: 'maximize', nodeId: id })
    }
    root.addEventListener('dblclick', onDoubleClick)
    return { update() {}, destroy: () => root.removeEventListener('dblclick', onDoubleClick) }
  }
}

/** How near two splitters have to be to count as crossing, in px. */
const REACH = 6

/** Where a splitter for columns meets one for rows, both can be dragged together. */
export function crossSplitters(): RendererFeature {
  return ({ root }) => {
    let marked: HTMLElement[] = []
    // While the event for the second splitter is on its way.
    let passingOn = false

    /** The splitters across to this one at the point of the event. */
    function crossing(e: PointerEvent): HTMLElement[] {
      const splitter = (e.target as Element).closest<HTMLElement>('.dk-splitter')
      if (!splitter || splitter.closest('.dk-root') !== root) return []
      const across = splitter.classList.contains('dk-splitter--horizontal') ? 'vertical' : 'horizontal'
      const hits = [...root.querySelectorAll<HTMLElement>(`.dk-splitter--${across}`)].filter((el) => {
        const r = el.getBoundingClientRect()
        return el.closest('.dk-root') === root && r.width > 0 && r.height > 0 &&
          e.clientX >= r.left - REACH && e.clientX <= r.right + REACH && e.clientY >= r.top - REACH && e.clientY <= r.bottom + REACH
      })
      return hits.length > 0 ? [splitter, ...hits] : []
    }

    const onHover = (e: PointerEvent): void => {
      if (e.buttons !== 0) return
      const next = crossing(e)
      if (next.length === 0 && marked.length === 0) return
      for (const el of marked) el.classList.remove('dk-splitter--cross')
      for (const el of next) el.classList.add('dk-splitter--cross')
      marked = next
    }
    // Every splitter follows the pointer by itself, so it is enough to press them all.
    const onDown = (e: PointerEvent): void => {
      if (e.button !== 0 || passingOn) return
      passingOn = true
      for (const el of crossing(e).slice(1)) el.dispatchEvent(new PointerEvent('pointerdown', e))
      passingOn = false
    }
    root.addEventListener('pointermove', onHover)
    root.addEventListener('pointerdown', onDown, true)
    return {
      update() {},
      destroy() {
        for (const el of marked) el.classList.remove('dk-splitter--cross')
        root.removeEventListener('pointermove', onHover)
        root.removeEventListener('pointerdown', onDown, true)
      },
    }
  }
}
