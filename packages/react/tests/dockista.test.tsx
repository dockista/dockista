import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Activity, StrictMode, lazy, memo, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutConfig, LayoutEngine, RowNode, StackNode } from '@dockista/core'
import { createDomRenderer } from '@dockista/dom'
import { Dockista, DockistaProvider, DockistaView, useDockista, useLayoutState, usePanelState } from '../src'
import type { PanelProps } from '../src'

const panel = (id: string, panelType = 'text', panelState: unknown = {}) =>
  ({ type: 'panel', id, panelType, title: id, panelState }) as const

/** Two stacks, `a` and `b` on the left and `c` on the right. */
const layout: LayoutConfig = {
  root: {
    type: 'row',
    id: 'row',
    children: [
      { type: 'stack', id: 's1', children: [panel('a'), panel('b')] },
      { type: 'stack', id: 's2', children: [panel('c')] },
    ],
  },
}

const single = (panelType: string, panelState: unknown = {}): LayoutConfig => ({
  root: { type: 'stack', id: 's', children: [panel('p', panelType, panelState)] },
})

const Text = ({ id }: PanelProps) => <p>Text {id}</p>

/** Runs `change` and delivers it to all listeners. */
const change = (engine: LayoutEngine, run: () => void) =>
  act(async () => {
    run()
    engine.flush()
  })

afterEach(cleanup)

describe('errors in a panel', () => {
  let log: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    log = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => log.mockRestore())

  it('replace only that panel, are reported, and the panel can be tried again', () => {
    let broken = true
    const onError = vi.fn()
    const Broken = () => {
      if (broken) throw new Error('no price')
      return <p>Fine again</p>
    }
    const config = structuredClone(layout)
    ;(config.root as { children: { children: { panelType: string }[] }[] }).children[1].children[0].panelType = 'broken'

    render(
      <>
        <h1>Desk</h1>
        <Dockista defaultLayout={config} panels={{ text: Text, broken: Broken }} options={{ onError }} />
      </>,
    )
    expect(screen.getByText('Desk')).toBeTruthy()
    expect(screen.getByText('Text a')).toBeTruthy()
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(onError).toHaveBeenCalledWith('c', new Error('no price'))

    broken = false
    fireEvent.click(screen.getByText('Try again'))
    expect(screen.getByText('Fine again')).toBeTruthy()
  })

  it('that happen later keep the other panels as well', async () => {
    const engine = createLayoutEngine(layout)
    const Strict = ({ id, state }: PanelProps<{ bad?: boolean }>) => {
      if (state.bad) throw new Error('bad')
      return <p>Text {id}</p>
    }
    render(<Dockista engine={engine} panels={{ text: Strict }} />)
    await change(engine, () => engine.dispatch({ type: 'setPanelState', nodeId: 'c', state: { bad: true } }))
    expect(screen.queryByText('Text c')).toBeNull()
    expect(screen.getByText('Text a')).toBeTruthy()
  })
})

it('a panel that is still loading does not hide the others', async () => {
  let loaded!: (module: { default: () => ReactNode }) => void
  const Slow = lazy(() => new Promise<{ default: () => ReactNode }>((resolve) => { loaded = resolve }))
  const config = structuredClone(layout)
  ;(config.root as { children: { children: { panelType: string }[] }[] }).children[1].children[0].panelType = 'slow'

  await act(async () => {
    render(<Dockista defaultLayout={config} panels={{ text: Text, slow: Slow }} />)
  })
  expect(screen.getByText('Text a')).toBeTruthy()
  await act(async () => loaded({ default: () => <p>Loaded</p> }))
  expect(screen.getByText('Loaded')).toBeTruthy()
})

describe('renders', () => {
  it('no panel when a splitter moves or the focus changes, only the changed one for a new state', async () => {
    const engine = createLayoutEngine(layout)
    const renders: string[] = []
    const Counting = ({ id }: PanelProps) => {
      useDockista()
      renders.push(id)
      return null
    }
    render(<Dockista engine={engine} panels={{ text: Counting }} />)
    renders.length = 0

    await change(engine, () => engine.dispatch({ type: 'resizeNode', nodeId: 'row', sizes: [3, 1] }))
    await change(engine, () => engine.dispatch({ type: 'focusPanel', nodeId: 'c' }))
    expect(renders).toEqual([])

    await change(engine, () => engine.dispatch({ type: 'setPanelState', nodeId: 'a', state: { n: 1 } }))
    expect(renders).toEqual(['a'])
  })

  it('useLayoutState follows the selected part, also with a selector that builds new objects', async () => {
    const engine = createLayoutEngine(layout)
    let renders = 0
    const Tabs = memo(function Tabs() {
      renders++
      const count = useLayoutState((state) => ((state.root as RowNode).children[0] as StackNode).children.length)
      const { size } = useLayoutState((state) => ({ size: (state.root as RowNode).sizes[0] }))
      return <p>{count} tabs, size {size}</p>
    })
    render(
      <DockistaProvider engine={engine}>
        <Tabs />
        <DockistaView />
      </DockistaProvider>,
    )
    expect(renders).toBeLessThan(3)
    expect(screen.getByText('2 tabs, size 1')).toBeTruthy()

    await change(engine, () => engine.dispatch({ type: 'removeNode', nodeId: 'b' }))
    expect(screen.getByText(/^1 tabs/)).toBeTruthy()
  })

  it('a component that selects one part is not rendered for other changes', async () => {
    const engine = createLayoutEngine(layout)
    let renders = 0
    const Maximized = () => {
      renders++
      return <p>{useLayoutState((state) => state.maximizedNodeId) ?? 'none'}</p>
    }
    render(
      <DockistaProvider engine={engine}>
        <Maximized />
        <DockistaView />
      </DockistaProvider>,
    )
    renders = 0
    await change(engine, () => engine.dispatch({ type: 'resizeNode', nodeId: 'row', sizes: [3, 1] }))
    expect(renders).toBe(0)
    await change(engine, () => engine.dispatch({ type: 'maximize', nodeId: 's1' }))
    expect(screen.getByText('s1')).toBeTruthy()
  })
})

describe('panels', () => {
  const Counter = ({ label }: { label: string }) => {
    const [count, setCount] = useState(0)
    return <button onClick={() => setCount(count + 1)}>{`${label} ${count}`}</button>
  }

  it('renderPanel uses current values and keeps the state of the panels', () => {
    const view = (symbol: string) => (
      <Dockista defaultLayout={single('chart')} renderPanel={(p) => <Counter label={`${p.panelType} ${symbol}`} />} />
    )
    const { rerender } = render(view('BTC'))
    fireEvent.click(screen.getByText('chart BTC 0'))
    rerender(view('ETH'))
    expect(screen.getByText('chart ETH 1')).toBeTruthy()
  })

  it('renderPanel also gets panel types that appear later', async () => {
    const engine = createLayoutEngine(layout)
    render(<Dockista engine={engine} panels={{ text: Text }} renderPanel={(p) => <p>Any {p.panelType}</p>} />)
    await change(engine, () =>
      engine.dispatch({ type: 'addPanel', targetId: 's2', position: 'tab', panel: { panelType: 'new' } }),
    )
    expect(screen.getByText('Any new')).toBeTruthy()
    expect(screen.getByText('Text a')).toBeTruthy()
  })

  it('an inline panels map shows current values, never those of an older render', () => {
    const view = (symbol: string) => (
      <Dockista defaultLayout={single('chart')} panels={{ chart: () => <p>{symbol}</p> }} />
    )
    const { rerender } = render(view('BTC'))
    rerender(view('ETH'))
    expect(screen.getByText('ETH')).toBeTruthy()
  })

  it('takes a component with its own type of state without a cast', () => {
    const Chart = ({ state }: PanelProps<{ symbol: string }>) => <p>{state.symbol}</p>
    render(<Dockista defaultLayout={single('chart', { symbol: 'BTC' })} panels={{ chart: Chart }} />)
    expect(screen.getByText('BTC')).toBeTruthy()

    const Foreign = (_props: { onlyMine: number }) => null
    // @ts-expect-error A panel is not given other required props.
    void (<Dockista panels={{ foreign: Foreign }} />)
  })
})

describe('usePanelState', () => {
  it('has the new state in the same event and applies updates one after the other', () => {
    const engine = createLayoutEngine(single('form', { a: 0, b: 0 }))
    const Form = () => {
      const [state, setState] = usePanelState<{ a: number; b: number }>()
      return (
        <button
          onClick={() => {
            setState((prev) => ({ ...prev, a: 1 }))
            setState((prev) => ({ ...prev, b: 2 }))
          }}
        >
          {JSON.stringify(state)}
        </button>
      )
    }
    render(<Dockista engine={engine} panels={{ form: Form }} />)
    fireEvent.click(screen.getByRole('button', { name: '{"a":0,"b":0}' }))
    // Before the engine has notified anyone.
    expect(screen.getByText('{"a":1,"b":2}')).toBeTruthy()
  })

  it('follows changes from outside and survives the removal of its panel', async () => {
    const engine = createLayoutEngine(layout)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const Panel = ({ id }: PanelProps) => <p>{id}: {usePanelState<{ text?: string }>()[0].text}</p>
    render(<Dockista engine={engine} panels={{ text: Panel }} />)
    await change(engine, () => engine.dispatch({ type: 'setPanelState', nodeId: 'a', state: { text: 'hi' } }))
    expect(screen.getByText('a: hi')).toBeTruthy()
    await change(engine, () => engine.dispatch({ type: 'removeNode', nodeId: 'a' }))
    expect(screen.queryByText('a: hi')).toBeNull()
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })
})

describe('options', () => {
  it('reach the renderer, and callbacks are always the ones of the latest render', () => {
    const first = vi.fn(() => false)
    const second = vi.fn(() => false)
    const view = (canClose: () => boolean) => (
      <Dockista defaultLayout={layout} panels={{ text: Text }} options={{ canClose, strings: { close: 'Schließen' } }} />
    )
    const { rerender, container } = render(view(first))
    rerender(view(second))
    fireEvent.click(container.querySelector('[data-tab-panel="a"] [aria-label="Schließen a"]')!)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledOnce()
  })
})

describe('an engine and a renderer from outside', () => {
  it('are used, and the engine is still alive after the unmount', async () => {
    const engine = createLayoutEngine(layout)
    const renderer = createDomRenderer({ onPopout: () => {} })
    const { unmount } = render(<Dockista engine={engine} renderer={renderer} panels={{ text: Text }} />)
    expect(screen.getByText('Text a')).toBeTruthy()
    expect(screen.getAllByLabelText('Pop out').length).toBe(2)

    unmount()
    await Promise.resolve()
    expect(renderer.getRootElement()).toBeNull()
    engine.dispatch({ type: 'removeNode', nodeId: 'a' })
    expect(engine.findNode('a')).toBeUndefined()

    render(<Dockista engine={engine} renderer={renderer} panels={{ text: Text }} />)
    expect(screen.getByText('Text b')).toBeTruthy()
  })

  it('without a DockistaView, the provider renders panels wherever the renderer is mounted', () => {
    const engine = createLayoutEngine(layout)
    const renderer = createDomRenderer()
    const place = document.body.appendChild(document.createElement('div'))
    render(<DockistaProvider engine={engine} renderer={renderer} panels={{ text: Text }} />)
    act(() => renderer.mount(place, engine))
    expect(place.textContent).toContain('Text a')
    act(() => renderer.unmount())
    place.remove()
  })
})

describe('life of the layout', () => {
  const mounts = { count: 0 }
  const Counting = () => {
    const [count, setCount] = useState(0)
    useEffect(() => {
      mounts.count++
    }, [])
    return <button onClick={() => setCount(count + 1)}>{`count ${count}`}</button>
  }
  const Handle = ({ onEngine }: { onEngine: (engine: LayoutEngine) => void }) => {
    onEngine(useDockista().engine)
    return null
  }

  // React 18 has no Activity.
  it.skipIf(!Activity)('hiding and showing it with <Activity> keeps the panels and a working engine', async () => {
    let engine!: LayoutEngine
    const view = (mode: 'visible' | 'hidden') => (
      <Activity mode={mode}>
        <DockistaProvider defaultLayout={single('text')} panels={{ text: Counting }}>
          <Handle onEngine={(e) => { engine = e }} />
          <DockistaView />
        </DockistaProvider>
      </Activity>
    )
    const { rerender } = render(view('visible'))
    fireEvent.click(screen.getByText('count 0'))
    await act(async () => rerender(view('hidden')))
    await act(async () => rerender(view('visible')))
    expect(screen.getByText('count 1')).toBeTruthy()

    await change(engine, () => engine.dispatch({ type: 'removeNode', nodeId: 'p' }))
    expect(screen.queryByText('count 1')).toBeNull()
  })

  it('StrictMode mounts the layout once, and a real unmount cleans up', async () => {
    let engine!: LayoutEngine
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const view = (
      <StrictMode>
        <DockistaProvider defaultLayout={single('text')} panels={{ text: Counting }}>
          <Handle onEngine={(e) => { engine = e }} />
          <DockistaView />
        </DockistaProvider>
      </StrictMode>
    )
    const { unmount, container } = render(view)
    await act(async () => {})
    expect(container.querySelectorAll('.dk-root').length).toBe(1)
    expect(screen.getAllByText('count 0').length).toBe(1)

    const destroy = vi.spyOn(engine, 'destroy')
    unmount()
    await Promise.resolve()
    expect(destroy).toHaveBeenCalledOnce()
    expect(container.innerHTML).toBe('')
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('a DockistaView can be removed and added again', async () => {
    const engine = createLayoutEngine(single('text'))
    const view = (key: string | null) => (
      <DockistaProvider engine={engine} panels={{ text: Text }}>
        {key && <DockistaView key={key} />}
      </DockistaProvider>
    )
    const { rerender } = render(view('one'))
    await act(async () => rerender(view('two')))
    expect(screen.getByText('Text p')).toBeTruthy()
    await act(async () => rerender(view(null)))
    expect(screen.queryByText('Text p')).toBeNull()
    await act(async () => rerender(view('three')))
    expect(screen.getByText('Text p')).toBeTruthy()
  })
})
