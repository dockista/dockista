import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { externalDrop } from '../src/external-drop'
import type { DropTarget, FeatureContext, FeatureInstance } from '../src/feature'

const preview = { x: 1, y: 2, width: 3, height: 4 }
let root: HTMLElement
let panel: HTMLElement
let feature: FeatureInstance
let target: (DropTarget & { preview: typeof preview }) | null
const showPreview = vi.fn()
const accept = vi.fn((_e: DragEvent) => true)
const onDrop = vi.fn()
const dropTargetAt = vi.fn(() => target)

const fire = (type: string, el: EventTarget = panel) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 7, clientY: 8 })
  el.dispatchEvent(event)
  return event
}

beforeEach(() => {
  vi.clearAllMocks()
  accept.mockReturnValue(true)
  target = { targetId: 's', position: 'tab', index: 0, preview }
  root = document.createElement('div')
  panel = document.createElement('div')
  root.append(panel)
  document.body.append(root)
  feature = externalDrop({ accept, onDrop })({ root, showPreview, dropTargetAt } as unknown as FeatureContext)
})
afterEach(() => { feature.destroy(); root.remove() })

describe('externalDrop', () => {
  it('shows where it would go and hands the drop over with its place', () => {
    for (const type of ['dragenter', 'dragover']) {
      expect(fire(type).defaultPrevented).toBe(true)
      expect(showPreview).toHaveBeenLastCalledWith(preview)
    }
    expect(dropTargetAt).toHaveBeenLastCalledWith(7, 8)
    onDrop.mockImplementation((e: DragEvent) => expect(e.defaultPrevented).toBe(true))
    const event = fire('drop')
    expect(onDrop).toHaveBeenCalledExactlyOnceWith(event, { targetId: 's', position: 'tab', index: 0 })
    expect(showPreview).toHaveBeenLastCalledWith(null)
  })

  it('leaves the event alone that is not accepted, has no place, or that a panel has taken', () => {
    const isIgnored = (expected: boolean): void => {
      for (const type of ['dragover', 'drop']) {
        expect(fire(type).defaultPrevented).toBe(expected)
        expect(showPreview).toHaveBeenLastCalledWith(null)
      }
    }
    accept.mockReturnValue(false)
    isIgnored(false)
    accept.mockReturnValue(true)
    target = null
    isIgnored(false)
    target = { targetId: 's', position: 'left', preview }
    accept.mockClear()
    for (const type of ['dragover', 'drop']) panel.addEventListener(type, (e) => e.preventDefault())
    isIgnored(true)
    expect(accept).not.toHaveBeenCalled()
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('hides the preview when the drag leaves or ends, and does nothing after destroy', () => {
    for (const [type, el] of [['dragleave', panel], ['dragend', document.body]] as const) {
      fire('dragover')
      fire(type, el)
      expect(showPreview).toHaveBeenLastCalledWith(null)
    }
    feature.destroy()
    expect(fire('dragover').defaultPrevented).toBe(false)
  })
})
