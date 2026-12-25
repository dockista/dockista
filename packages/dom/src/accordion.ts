import type { StackNode } from '@dockista/core'
import { setAttr } from './accessibility'
import type { RendererFeature } from './feature'

/**
 * Shows stacks with `mode: 'accordion'`: the panels lie below each other, each under its own
 * tab. One is open at a time, or as many as the user likes if the stack has a list `open`.
 */
export function accordion(): RendererFeature {
  return ({ root, engine }) => {
    const isOpen = (stack: StackNode, i: number): boolean =>
      stack.open ? stack.open.includes(stack.children[i].id) : i === stack.activeIndex

    /** The stack and panel of a press on the tab of a section that is open and may be closed. */
    function openSection(e: Event): { stack: StackNode; panelId: string } | null {
      const target = e.target as Element
      const tab = target.closest('button, input') ? null : target.closest<HTMLElement>('.dk-tab')
      if (!tab || tab.closest('.dk-root') !== root) return null
      const panelId = tab.dataset.tabPanel!
      const stack = engine.getParent(panelId)
      return stack?.type === 'stack' && stack.mode === 'accordion' && stack.open?.includes(panelId) ? { stack, panelId } : null
    }
    // Before the tab strip opens the section again.
    function onPress(e: Event): void {
      if (e.type === 'keydown' && !['Enter', ' '].includes((e as KeyboardEvent).key)) return
      const section = openSection(e)
      if (!section) return
      e.stopPropagation()
      e.preventDefault()
      const { stack, panelId } = section
      engine.dispatch({ type: 'updateStack', nodeId: stack.id, patch: { open: stack.open!.filter((id) => id !== panelId) } })
    }
    root.addEventListener('click', onPress, true)
    root.addEventListener('keydown', onPress, true)

    function reset(el: HTMLElement): void {
      el.classList.remove('dk-stack--accordion')
      for (const part of el.querySelectorAll<HTMLElement>(':scope > .dk-content, :scope > .dk-header > .dk-tabs > .dk-tab')) {
        part.style.order = ''
        part.removeAttribute('aria-expanded')
      }
    }

    return {
      update() {},
      tabs(stack, strip, tabs) {
        const el = strip.closest<HTMLElement>('.dk-stack')!
        if (stack.mode !== 'accordion') {
          if (el.classList.contains('dk-stack--accordion')) reset(el)
          return
        }
        el.classList.add('dk-stack--accordion')
        setAttr(strip, 'aria-orientation', 'vertical')
        setAttr(strip, 'aria-multiselectable', String(stack.open !== undefined))
        const contents = new Map([...el.querySelectorAll<HTMLElement>(':scope > .dk-content')].map((c) => [c.dataset.panelId, c]))
        tabs.forEach((tab, i) => {
          const open = isOpen(stack, i)
          const content = contents.get(stack.children[i].id)
          // Tabs and panels are in two places of the document. The order brings them together.
          tab.style.order = `${2 * i + 1}`
          setAttr(tab, 'aria-expanded', String(open))
          setAttr(tab, 'aria-selected', String(open))
          if (!content) return
          content.style.order = `${2 * i + 2}`
          content.hidden = !open
        })
      },
      destroy() {
        root.removeEventListener('click', onPress, true)
        root.removeEventListener('keydown', onPress, true)
        root.querySelectorAll<HTMLElement>('.dk-stack--accordion').forEach(reset)
      },
    }
  }
}
