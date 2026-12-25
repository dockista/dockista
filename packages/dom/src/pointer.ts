export interface PointerSession {
  /** At most once per frame, with the distance since the start. */
  move(dx: number, dy: number, event: PointerEvent): void
  /** The pointer was released. `move` has already been called with the final distance. */
  end(): void
  /** Escape, a lost pointer or a window that lost the focus. Put everything back. */
  cancel(): void
}

/**
 * Follows one pointer from its pointerdown until it is released. Every drag that moves or
 * resizes something goes through here, so they all treat a second finger, Escape and iframes
 * the same way. Returns a function that cancels the drag.
 */
export function trackPointer(down: PointerEvent, session: PointerSession): () => void {
  const target = down.currentTarget as HTMLElement
  const { body, defaultView } = target.ownerDocument
  const view = defaultView!
  let last = down
  let frame = 0

  const apply = (): void => {
    frame = 0
    session.move(last.clientX - down.clientX, last.clientY - down.clientY, last)
  }
  const onMove = (e: PointerEvent): void => {
    if (e.pointerId !== down.pointerId) return
    last = e
    frame ||= view.requestAnimationFrame(apply)
  }
  const onUp = (e: PointerEvent): void => {
    if (e.pointerId !== down.pointerId) return
    last = e
    stop()
    apply()
    session.end()
  }
  const onLost = (e: PointerEvent): void => {
    if (e.pointerId === down.pointerId) cancel()
  }
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return
    // The same Escape must not also close a dialog around the layout.
    e.preventDefault()
    e.stopPropagation()
    cancel()
  }

  let active = true
  function stop(): void {
    active = false
    if (frame) view.cancelAnimationFrame(frame)
    view.removeEventListener('pointermove', onMove, true)
    view.removeEventListener('pointerup', onUp, true)
    view.removeEventListener('pointercancel', onLost, true)
    view.removeEventListener('keydown', onKey, true)
    view.removeEventListener('blur', cancel)
    body.classList.remove('dk-dragging')
    // Throws if the element is gone or never had the pointer.
    if (target.hasPointerCapture?.(down.pointerId)) target.releasePointerCapture(down.pointerId)
  }
  function cancel(): void {
    if (!active) return
    stop()
    session.cancel()
  }

  // Captured, so a panel that stops the propagation of its events does not end the drag.
  view.addEventListener('pointermove', onMove, true)
  view.addEventListener('pointerup', onUp, true)
  view.addEventListener('pointercancel', onLost, true)
  view.addEventListener('keydown', onKey, true)
  view.addEventListener('blur', cancel)
  // Takes the pointer away from iframes, see base.css.
  body.classList.add('dk-dragging')
  try {
    target.setPointerCapture?.(down.pointerId)
  } catch {
    // Released in the meantime. The listeners above still end the drag.
  }
  return cancel
}
