import type { RendererFeature } from './feature'

/** Tabs can be renamed in place, with F2 or a double click. Enter saves, Escape does not. */
export function renameTabs(): RendererFeature {
  return ({ root, engine, text }) => {
    function start(tab: HTMLElement): void {
      const panel = engine.findNode(tab.dataset.tabPanel!)
      if (panel?.type !== 'panel' || engine.getState().settings.locked || tab.classList.contains('dk-tab--renaming')) return
      const input = root.ownerDocument.createElement('input')
      input.className = 'dk-tab__input'
      input.value = panel.title
      input.size = Math.max(4, panel.title.length)
      input.setAttribute('aria-label', text('rename', 'Rename'))
      let isOpen = true
      const finish = (save: boolean, focusTab: boolean): void => {
        // Removing the input takes its focus away, which calls this again.
        if (!isOpen) return
        isOpen = false
        const title = input.value.trim()
        input.remove()
        tab.classList.remove('dk-tab--renaming')
        if (focusTab) tab.focus({ preventScroll: true })
        if (save && title) engine.dispatch({ type: 'setPanelTitle', nodeId: panel.id, title })
      }
      input.addEventListener('keydown', (e) => {
        e.stopPropagation()
        if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return
        e.preventDefault()
        finish(e.key === 'Enter', true)
      })
      input.addEventListener('blur', () => finish(true, false))
      // A press in the text must not drag the tab or take the focus.
      for (const type of ['pointerdown', 'click', 'dblclick', 'contextmenu']) input.addEventListener(type, (e) => e.stopPropagation())
      tab.classList.add('dk-tab--renaming')
      tab.querySelector(':scope > .dk-tab__title')!.after(input)
      input.focus({ preventScroll: true })
      input.select()
    }

    const tabOf = (e: Event): HTMLElement | null => {
      const target = e.target as Element
      const tab = target.closest('button') ? null : target.closest<HTMLElement>('.dk-tab')
      return tab?.closest('.dk-root') === root ? tab : null
    }
    const onKey = (e: KeyboardEvent): void => {
      const tab = e.key === 'F2' && !e.defaultPrevented && tabOf(e)
      if (!tab) return
      e.preventDefault()
      start(tab)
    }
    const onDoubleClick = (e: MouseEvent): void => {
      const tab = tabOf(e)
      if (tab) start(tab)
    }
    root.addEventListener('keydown', onKey)
    root.addEventListener('dblclick', onDoubleClick)
    return {
      update() {},
      destroy() {
        root.removeEventListener('keydown', onKey)
        root.removeEventListener('dblclick', onDoubleClick)
      },
    }
  }
}
