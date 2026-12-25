import { findIn } from '@dockista/core/internal'
import type { StackNode } from '@dockista/core'
import type { FeatureContext, RendererFeature } from './feature'
import { ICONS } from './icons'

export interface SlotHandle {
  /** Tabs, the open tab or a property of the stack changed. */
  update?(stack: StackNode): void
  dispose?(): void
}

/** Fills a place in the header of a stack. Called once per stack. */
export type SlotFactory = (element: HTMLElement, stack: StackNode, context: FeatureContext) => SlotHandle | void

export interface HeaderSlotsOptions {
  /** In front of the tabs. */
  left?: SlotFactory
  /** Right behind the last tab. */
  afterTabs?: SlotFactory
  /** At the end, in front of the built-in buttons. */
  right?: SlotFactory
}

const SLOTS = ['left', 'afterTabs', 'right'] as const

interface Slot {
  el: HTMLElement
  handle: SlotHandle | void
}

/** Your own content in the header of every stack. */
export function headerSlots(options: HeaderSlotsOptions): RendererFeature {
  return (context) => {
    const headers = new Map<string, { stack: StackNode; slots: Slot[] }>()

    function drop(id: string): void {
      for (const { el, handle } of headers.get(id)!.slots) {
        el.parentElement?.classList.remove('dk-header--after-tabs')
        el.remove()
        handle?.dispose?.()
      }
      headers.delete(id)
    }

    return {
      tabs(stack, strip) {
        const header = strip.parentElement!
        const known = headers.get(stack.id)
        const slots = known?.slots ?? []
        headers.set(stack.id, { stack, slots })
        let index = 0
        for (const name of SLOTS) {
          const factory = options[name]
          if (!factory) continue
          let slot = slots[index++]
          const isNew = !slot
          if (!slot) {
            const el = header.ownerDocument.createElement('div')
            el.className = `dk-slot dk-slot--${name}`
            slot = { el, handle: undefined }
            slots.push(slot)
          }
          // The header is a new one after its tabs changed.
          if (slot.el.parentElement !== header) {
            if (name === 'left') header.prepend(slot.el)
            else if (name === 'right') header.querySelector(':scope > .dk-controls')!.before(slot.el)
            else strip.after(slot.el)
            if (name === 'afterTabs') header.classList.add('dk-header--after-tabs')
          }
          if (isNew) slot.handle = factory(slot.el, stack, context)
          else if (known!.stack !== stack) slot.handle?.update?.(stack)
        }
      },
      update(state) {
        for (const id of headers.keys()) if (!findIn(state, id)) drop(id)
      },
      destroy() {
        for (const id of [...headers.keys()]) drop(id)
      },
    }
  }
}

/** A button behind the tabs of every stack that opens something new there. */
export function addButton(onAdd: (stack: StackNode) => void): RendererFeature {
  return headerSlots({
    afterTabs(element, { id }, { engine, text }) {
      const button = element.ownerDocument.createElement('button')
      button.type = 'button'
      button.className = 'dk-add'
      button.title = text('newTab', 'New tab')
      button.setAttribute('aria-label', button.title)
      button.append(ICONS.add())
      button.addEventListener('click', () => {
        const stack = engine.findNode(id)
        if (stack?.type === 'stack') onAdd(stack)
      })
      element.append(button)
    },
  })
}
