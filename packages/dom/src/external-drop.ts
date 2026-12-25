import type { DropTarget, RendererFeature } from './feature'

export interface ExternalDropOptions {
  /** Whether this can be dropped into the layout. Asked again and again while it is dragged. Until
   * the drop, browsers only tell `event.dataTransfer.types` and not the content. `event.target`
   * is what lies under the pointer, for example a text field that takes text itself. */
  accept(event: DragEvent): boolean
  /** It was dropped. `target` is where it goes, as `addPanel` and `insertNode` take it. */
  onDrop(event: DragEvent, target: DropTarget): void
}

/**
 * Files, text and links from outside the layout, dragged in with the drag and drop of the
 * browser. A panel that wants them itself calls `preventDefault()` on the events and comes
 * first. The browser gives these events only to the page they happen in: above an iframe the
 * layout does not see them.
 */
export function externalDrop({ accept, onDrop }: ExternalDropOptions): RendererFeature {
  return ({ root, dropTargetAt, showPreview }) => {
    const hide = (): void => showPreview(null)
    const onOver = (e: DragEvent): DropTarget | null => {
      const found = !e.defaultPrevented && accept(e) ? dropTargetAt(e.clientX, e.clientY) : null
      showPreview(found?.preview ?? null)
      if (!found) return null
      // Tells the browser that it can be dropped here, and at the drop not to open the file.
      e.preventDefault()
      const { targetId, position, index, size } = found
      return { targetId, position, ...(index === undefined ? {} : { index }), ...(size === undefined ? {} : { size }) }
    }
    const onEnd = (e: DragEvent): void => {
      const target = onOver(e)
      hide()
      if (target) onDrop(e, target)
    }
    root.addEventListener('dragenter', onOver)
    root.addEventListener('dragover', onOver)
    // Also from one element in the layout to the next: the dragover that follows shows it again,
    // and over an iframe none follows.
    root.addEventListener('dragleave', hide)
    root.addEventListener('drop', onEnd)
    // Something from this page, given up with Escape.
    root.ownerDocument.addEventListener('dragend', hide)
    return {
      update() {},
      destroy() {
        hide()
        root.removeEventListener('dragenter', onOver)
        root.removeEventListener('dragover', onOver)
        root.removeEventListener('dragleave', hide)
        root.removeEventListener('drop', onEnd)
        root.ownerDocument.removeEventListener('dragend', hide)
      },
    }
  }
}
