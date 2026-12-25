import { findIn } from '@dockista/core/internal'
import type { PanelNode } from '@dockista/core'
import type { RendererFeature } from './feature'
import type { PanelApi } from './panel-api'

export interface TabHandle {
  /** Title, state or another property of the panel changed. */
  update?(panel: PanelNode): void
  dispose?(): void
}

/** Fills the tab of a panel. Called once per panel, with an element that keeps its content when
 * the tab moves. The close button and everything a tab can do stay as they are. */
export type TabFactory = (element: HTMLElement, panel: PanelNode, api: PanelApi) => TabHandle | void

interface View {
  el: HTMLElement
  factory: TabFactory
  node: PanelNode
  handle: TabHandle | void
}

/**
 * Tabs with a content of your own. `factories` are chosen by the `tabType` of a panel,
 * `fallback` is for all panels without one. A tabType that is not in the list gets the
 * built-in tab.
 */
export function customTabs(factories: Record<string, TabFactory>, fallback?: TabFactory): RendererFeature {
  return (context) => {
    const views = new Map<string, View>()

    function drop(id: string, view: View): void {
      views.delete(id)
      view.el.parentElement?.classList.remove('dk-tab--custom')
      view.el.remove()
      view.handle?.dispose?.()
    }

    return {
      tabs(stack, _strip, tabs) {
        stack.children.forEach((panel, i) => {
          const factory = panel.tabType === undefined ? fallback : factories[panel.tabType]
          let view = views.get(panel.id)
          if (view && view.factory !== factory) {
            drop(panel.id, view)
            view = undefined
          }
          if (!factory) return
          const isNew = !view
          if (!view) {
            const el = tabs[i].ownerDocument.createElement('span')
            el.className = 'dk-tab__custom'
            view = { el, factory, node: panel, handle: undefined }
            // Before the factory runs: one that throws is not tried again with every change.
            views.set(panel.id, view)
          }
          if (view.el.parentElement !== tabs[i]) tabs[i].querySelector(':scope > .dk-tab__title')!.after(view.el)
          tabs[i].classList.add('dk-tab--custom')
          if (isNew) view.handle = factory(view.el, panel, context.panel(panel.id))
          else if (view.node !== panel) {
            view.node = panel
            view.handle?.update?.(panel)
          }
        })
      },
      update(state) {
        for (const [id, view] of views) if (!findIn(state, id)) drop(id, view)
      },
      destroy() {
        for (const [id, view] of views) drop(id, view)
      },
    }
  }
}

/** Shows the `icon` and the `badge` of panels in their tabs. `icon` turns the name into an
 * element, for example an <svg>. */
export function tabIcons(icon: (name: string, panel: PanelNode) => Element | null | undefined): RendererFeature {
  return ({ root }) => {
    // What a tab shows. A tab that is drawn again starts without anything.
    const shown = new WeakMap<HTMLElement, string>()
    return {
      update() {},
      tabs(stack, _strip, tabs) {
        stack.children.forEach((panel, i) => {
          const tab = tabs[i]
          const now = `${panel.icon ?? ''}\n${panel.badge ?? ''}`
          if ((shown.get(tab) ?? '\n') === now) return
          shown.set(tab, now)
          tab.querySelectorAll(':scope > .dk-tab__icon, :scope > .dk-tab__badge').forEach((el) => el.remove())
          const el = panel.icon && icon(panel.icon, panel)
          if (el) {
            const box = tab.ownerDocument.createElement('span')
            box.className = 'dk-tab__icon'
            box.setAttribute('aria-hidden', 'true')
            box.append(el)
            tab.prepend(box)
          }
          if (panel.badge) {
            const box = tab.ownerDocument.createElement('span')
            box.className = 'dk-tab__badge'
            box.textContent = panel.badge
            box.setAttribute('aria-hidden', 'true')
            tab.querySelector(':scope > .dk-tab__title')!.after(box)
            // The name of the tab is its title alone.
            tab.setAttribute('aria-description', panel.badge)
          } else {
            tab.removeAttribute('aria-description')
          }
        })
      },
      destroy() {
        root.querySelectorAll('.dk-tab__icon, .dk-tab__badge').forEach((el) => el.remove())
      },
    }
  }
}
