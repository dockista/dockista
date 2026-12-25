import { describe, it, expect, vi } from 'vitest'
import { createDomRenderer } from '../src/renderer'
import type { DomRendererOptions } from '../src/renderer'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutEngine, PanelNode } from '@dockista/core'
import { flushEngine } from './helpers'

// canClose lets the host veto a tab close (e.g. "unsaved changes —
// close anyway?") before removeNode is dispatched. Absent canClose, close behaves
// exactly as it does without the hook.
describe('canClose veto hook', () => {
  function mountStack(canClose?: DomRendererOptions['canClose'], onError?: DomRendererOptions['onError']) {
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'chart', title: 'Chart' },
          { type: 'panel', id: 'c2', panelType: 'table', title: 'Table' },
        ],
      },
    })
    const renderer = createDomRenderer(canClose ? { canClose, onError } : undefined)
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderer.mount(container, engine)
    return { engine, renderer, container }
  }

  function clickClose(container: HTMLElement, panelId: string): void {
    const tab = container.querySelector(`.dk-tab[data-tab-panel="${panelId}"]`) as HTMLElement
    const closeBtn = tab.querySelector('.dk-tab__close') as HTMLElement
    closeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  }

  function clickStackClose(container: HTMLElement): void {
    container.querySelector('.dk-stack-close')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  }

  /** The ids of all panels in the layout. */
  function panels(engine: LayoutEngine): string[] {
    const root = engine.getState().root
    return root && 'children' in root ? root.children.map((c) => c.id) : []
  }

  /** A canClose whose answers the test gives, in the order of the questions. */
  function answers() {
    const asked: string[] = []
    const reply: ((ok: boolean) => Promise<void>)[] = []
    const canClose = (node: PanelNode) => {
      asked.push(node.id)
      return new Promise<boolean>((resolve) => {
        reply.push(async (ok) => { resolve(ok); await flushEngine() })
      })
    }
    return { asked, reply, canClose }
  }

  it('canClose: () => false vetoes the close — removeNode is not dispatched, the component remains', async () => {
    const canClose = vi.fn((_node: PanelNode) => false)
    const { engine, container, renderer } = mountStack(canClose)

    clickClose(container, 'c1')
    await flushEngine()

    expect(canClose).toHaveBeenCalledTimes(1)
    expect(canClose.mock.calls[0][0]).toMatchObject({ id: 'c1', panelType: 'chart' })
    expect(container.querySelector('[data-panel-id="c1"]')).toBeTruthy()
    expect(engine.getState().root).toMatchObject({
      children: [{ id: 'c1' }, { id: 'c2' }],
    })

    renderer.unmount()
  })

  it('canClose returning a Promise<true> dispatches removeNode once the promise resolves', async () => {
    const { engine, container, renderer } = mountStack(() => Promise.resolve(true))

    clickClose(container, 'c1')
    // Immediately after the synchronous click handler returns, the async canClose has
    // not resolved yet — removeNode must not have fired yet.
    expect(engine.getState().root).toMatchObject({ children: [{ id: 'c1' }, { id: 'c2' }] })

    await flushEngine()

    const root = engine.getState().root as unknown as { children: Array<{ id: string }> }
    expect(root.children.map((c) => c.id)).toEqual(['c2'])

    renderer.unmount()
  })

  it('canClose returning a Promise<false> does not dispatch removeNode', async () => {
    const { engine, container, renderer } = mountStack(() => Promise.resolve(false))

    clickClose(container, 'c1')
    await flushEngine()

    const root = engine.getState().root as unknown as { children: Array<{ id: string }> }
    expect(root.children.map((c) => c.id)).toEqual(['c1', 'c2'])

    renderer.unmount()
  })

  it('no canClose option: close works exactly as before (removeNode dispatched synchronously on click)', () => {
    const { engine, container, renderer } = mountStack(undefined)

    clickClose(container, 'c1')

    const root = engine.getState().root as unknown as { children: Array<{ id: string }> }
    expect(root.children.map((c) => c.id)).toEqual(['c2'])

    renderer.unmount()
  })

  it('a rejected canClose promise is treated as "do not close" and does not throw', async () => {
    const onError = vi.fn()
    const engine = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [
          { type: 'panel', id: 'c1', panelType: 'chart', title: 'Chart' },
          { type: 'panel', id: 'c2', panelType: 'table', title: 'Table' },
        ],
      },
    })
    const renderer = createDomRenderer({ onError, canClose: () => Promise.reject(new Error('boom')) })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderer.mount(container, engine)

    clickClose(container, 'c1')
    await flushEngine()

    const root = engine.getState().root as unknown as { children: Array<{ id: string }> }
    expect(root.children.map((c) => c.id)).toEqual(['c1', 'c2'])
    expect(onError).toHaveBeenCalledWith('c1', expect.any(Error))

    renderer.unmount()
  })

  it('a no keeps the tab open on Delete and Backspace too', () => {
    const canClose = vi.fn(() => false)
    const { engine, container, renderer } = mountStack(canClose)
    const tab = container.querySelector('.dk-tab') as HTMLElement
    tab.focus()
    tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }))
    expect(canClose).toHaveBeenCalledTimes(2)
    expect(panels(engine)).toEqual(['c1', 'c2'])
    renderer.unmount()
  })

  it('closing the stack asks for each panel and stops at the first no', () => {
    const asked: string[] = []
    const { engine, container, renderer } = mountStack((node) => { asked.push(node.id); return false })
    clickStackClose(container)
    expect(asked).toEqual(['c1'])
    expect(panels(engine)).toEqual(['c1', 'c2'])
    renderer.unmount()
  })

  it('closing the stack stays synchronous when canClose returns no promise', () => {
    const asked: string[] = []
    const { engine, container, renderer } = mountStack((node) => { asked.push(node.id); return true })
    clickStackClose(container)
    expect(asked).toEqual(['c1', 'c2'])
    expect(engine.getState().root).toBeNull()
    renderer.unmount()
  })

  it('closing the stack asks one panel after the other, also a tab added in the meantime', async () => {
    const { asked, reply, canClose } = answers()
    const { engine, container, renderer } = mountStack(canClose)
    clickStackClose(container)
    expect(asked).toEqual(['c1'])

    engine.dispatch({ type: 'addPanel', targetId: 's1', position: 'tab', panel: { id: 'c3', panelType: 'chart' } })
    await reply[0](true)
    expect(asked).toEqual(['c1', 'c2'])
    await reply[1](true)
    expect(asked).toEqual(['c1', 'c2', 'c3'])
    expect(panels(engine)).toEqual(['c1', 'c2', 'c3'])
    await reply[2](true)
    expect(engine.getState().root).toBeNull()
    renderer.unmount()
  })

  it('an error while closing the stack keeps it open and names the panel', async () => {
    const onError = vi.fn()
    const { engine, container, renderer } = mountStack((node) => {
      if (node.id === 'c2') throw new Error('boom')
      return true
    }, onError)
    clickStackClose(container)
    expect(onError).toHaveBeenCalledWith('c2', expect.any(Error))
    expect(panels(engine)).toEqual(['c1', 'c2'])
    renderer.unmount()
  })

  it('waits for any thenable, not only for this window\'s Promise', async () => {
    const thenable = { then: (resolve: (ok: boolean) => void) => { resolve(false) } } as PromiseLike<boolean>
    const { engine, container, renderer } = mountStack(() => thenable)
    clickClose(container, 'c1')
    clickStackClose(container)
    await flushEngine()
    expect(panels(engine)).toEqual(['c1', 'c2'])
    renderer.unmount()
  })

  it('does not ask again while an answer is pending, but does afterwards', async () => {
    const { asked, reply, canClose } = answers()
    const { engine, container, renderer } = mountStack(canClose)
    clickClose(container, 'c1')
    clickClose(container, 'c1')
    clickStackClose(container)
    expect(asked).toEqual(['c1'])

    await reply[0](false)
    clickClose(container, 'c1')
    expect(asked).toEqual(['c1', 'c1'])
    await reply[1](true)
    expect(panels(engine)).toEqual(['c2'])
    renderer.unmount()
  })

  it('a late answer does not reach an engine mounted in the meantime', async () => {
    const { asked, reply, canClose } = answers()
    const { engine, container, renderer } = mountStack(canClose)
    clickClose(container, 'c1')

    const other = createLayoutEngine({
      root: {
        type: 'stack', id: 's1',
        children: [{ type: 'panel', id: 'c1', panelType: 'chart' }, { type: 'panel', id: 'k', panelType: 'chart' }],
      },
    })
    renderer.mount(container, other)
    // The question for the old engine does not block the new one.
    clickClose(container, 'c1')
    expect(asked).toEqual(['c1', 'c1'])

    await reply[0](true)
    expect(panels(other)).toEqual(['c1', 'k'])
    expect(panels(engine)).toEqual(['c2'])
    renderer.unmount()
  })
})
