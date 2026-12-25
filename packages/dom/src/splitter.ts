import { applySplitterA11y } from './accessibility'

export interface Splitter {
  el: HTMLElement
  /** Ends a drag in progress without touching the sizes. */
  stop(): void
}

export interface SplitterDrag {
  start(): void
  /** `distance` is measured from the start of the drag, in viewport px. Counting from there
   * keeps the splitter under the pointer after it was moved past a minimum and back. */
  move(distance: number): void
  /** The pointer was released, after the last `move`. */
  end?(): void
  /** Escape, or the browser took the pointer away: back to the sizes before the drag. */
  cancel(): void
}

export function createSplitter(
  orientation: 'horizontal' | 'vertical',
  label: string,
  drag: SplitterDrag,
): Splitter {
  const el = document.createElement('div')
  el.className = `dk-splitter dk-splitter--${orientation}`
  applySplitterA11y(el, orientation, label)

  // The orientation is on body as well, so that the resize cursor stays when the pointer
  // leaves the thin track.
  const bodyClasses = ['dk-dragging-splitter', `dk-dragging-splitter--${orientation}`]
  const position = (e: PointerEvent): number => (orientation === 'horizontal' ? e.clientX : e.clientY)

  // The pointer that drags, null while there is no drag. Other pointers are ignored.
  let pointerId: number | null = null
  let startPos = 0
  let distance = 0
  let frame: number | null = null

  function moveNow(): void {
    frame = null
    drag.move(distance)
  }

  function onPointerMove(e: PointerEvent): void {
    if (e.pointerId !== pointerId) return
    distance = position(e) - startPos
    frame ??= requestAnimationFrame(moveNow)
  }

  function onPointerUp(e: PointerEvent): void {
    if (e.pointerId !== pointerId) return
    const pending = frame !== null
    stop()
    if (pending) drag.move(distance)
    drag.end?.()
  }

  function cancel(): void {
    stop()
    drag.cancel()
  }

  function onPointerCancel(e: PointerEvent): void {
    if (e.pointerId === pointerId) cancel()
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') cancel()
  }

  function stop(): void {
    if (pointerId === null) return
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    el.classList.remove('dk-splitter--dragging')
    document.body.classList.remove(...bodyClasses)
    document.removeEventListener('pointermove', onPointerMove)
    document.removeEventListener('pointerup', onPointerUp)
    document.removeEventListener('pointercancel', onPointerCancel)
    document.removeEventListener('keydown', onKeyDown)
    // release capture set on pointerdown so it never leaks past the drag.
    el.releasePointerCapture?.(pointerId)
    pointerId = null
  }

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || pointerId !== null) return // Only primary button, one pointer
    e.preventDefault()
    el.focus({ preventScroll: true }) // click focuses the splitter
    // capture so the pointer stream keeps reaching `el` even over an iframe
    // (e.g. a chart panel) that would otherwise swallow the events.
    el.setPointerCapture?.(e.pointerId)
    pointerId = e.pointerId
    startPos = position(e)
    el.classList.add('dk-splitter--dragging')
    document.body.classList.add(...bodyClasses)
    document.addEventListener('pointermove', onPointerMove)
    document.addEventListener('pointerup', onPointerUp)
    document.addEventListener('pointercancel', onPointerCancel)
    document.addEventListener('keydown', onKeyDown)
    drag.start()
  })

  return { el, stop }
}
