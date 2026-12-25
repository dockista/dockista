import type { RendererFeature } from './feature'
import { ICONS } from './icons'

export interface PinnedTabsOptions {
  /** Pinned tabs show only their icon, or the start of the title if they have none. */
  compact?: boolean
  /** Pinned tabs have a row of their own above the others. */
  row?: boolean
}

/** Pinned tabs stay in view while the others scroll, and have a pin instead of a close button.
 * A panel is pinned with `updatePanel`, the tab menu or the keyboard. */
export function pinnedTabs({ compact = false, row = false }: PinnedTabsOptions = {}): RendererFeature {
  return ({ root, engine, text }) => {
    // Each one sticks where the one in front of it ends.
    const stick = (strip: Element): void => {
      let offset = 0
      for (const tab of strip.querySelectorAll<HTMLElement>(':scope > .dk-tab--pinned')) {
        // Not a logical property for tabs at the side: their text may run from top to bottom.
        const vertical = strip.getAttribute('aria-orientation') === 'vertical'
        tab.style.top = vertical ? `${offset}px` : ''
        tab.style.insetInlineStart = vertical ? '' : `${offset}px`
        offset += vertical ? tab.offsetHeight : tab.offsetWidth
      }
    }
    const observer = typeof ResizeObserver === 'function'
      ? new ResizeObserver((entries) => new Set(entries.map((e) => e.target.parentElement)).forEach((strip) => strip && stick(strip)))
      : null

    function unpin(tab: HTMLElement): void {
      observer?.unobserve(tab)
      tab.classList.remove('dk-tab--pinned', 'dk-tab--compact')
      tab.style.insetInlineStart = tab.style.top = ''
      tab.querySelector(':scope > .dk-tab__pin')?.remove()
    }

    return {
      update() {},
      tabs(stack, strip, tabs) {
        const pinned = stack.children.filter((c) => c.pinned).length
        stack.children.forEach((panel, i) => {
          const tab = tabs[i]
          if (tab.classList.contains('dk-tab--pinned') === (panel.pinned === true)) return
          if (!panel.pinned) return unpin(tab)
          tab.classList.add('dk-tab--pinned')
          tab.classList.toggle('dk-tab--compact', compact)
          const button = tab.ownerDocument.createElement('button')
          button.type = 'button'
          button.className = 'dk-tab__pin'
          // The keyboard has the tab menu for it.
          button.tabIndex = -1
          button.title = text('unpin', 'Unpin')
          button.setAttribute('aria-label', button.title)
          button.append(ICONS.pin())
          button.addEventListener('pointerdown', (e) => e.stopPropagation())
          button.addEventListener('click', (e) => {
            e.stopPropagation()
            engine.dispatch({ type: 'updatePanel', nodeId: panel.id, patch: { pinned: undefined } })
          })
          tab.append(button)
          observer?.observe(tab)
        })
        const twoRows = row && pinned > 0 && pinned < tabs.length
        strip.parentElement!.classList.toggle('dk-header--pinned-row', twoRows)
        const end = strip.querySelector(':scope > .dk-tabs__break')
        if (!twoRows) return end?.remove()
        // Nothing but an element as wide as the strip makes a flexbox start a new row.
        const divider = end ?? strip.ownerDocument.createElement('span')
        divider.className = 'dk-tabs__break'
        // In front of the name of a tab group, if the tab starts one.
        let next: Element = tabs[pinned]
        while (next.previousElementSibling?.matches('[data-tab-group]')) next = next.previousElementSibling
        if (next.previousElementSibling !== divider) next.before(divider)
      },
      destroy() {
        observer?.disconnect()
        root.querySelectorAll<HTMLElement>('.dk-tab--pinned').forEach(unpin)
        root.querySelectorAll('.dk-tabs__break').forEach((el) => el.remove())
        root.querySelectorAll('.dk-header--pinned-row').forEach((el) => el.classList.remove('dk-header--pinned-row'))
      },
    }
  }
}
