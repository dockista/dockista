import { afterEach, expect, it, vi } from 'vitest'
import { createContext, useContext, useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutCommand, LayoutConfig, LayoutEngine } from '@dockista/core'
import { floating } from '@dockista/dom'
import { Dockista, emptyComponent, headerComponents, tabComponents, usePanel, usePanelEvents, usePanelState } from '../src'
import type { HeaderProps, PanelProps, TabProps } from '../src'

const panel = (id: string, extra = {}) => ({ type: 'panel' as const, id, panelType: 'text', title: id, ...extra })
const layout = (...children: ReturnType<typeof panel>[]): LayoutConfig => ({ root: { type: 'stack', id: 's', children, keepEmpty: true } })
const Text = ({ id }: PanelProps) => <p>Text {id}</p>
const run = (engine: LayoutEngine, ...commands: LayoutCommand[]) => act(async () => {
  for (const command of commands) engine.dispatch(command)
  engine.flush()
})
afterEach(cleanup)

it('a tab, a header part and the empty state are components that see the context of the app and keep their state', async () => {
  const Desk = createContext('none')
  const Tab = ({ panel: { title } }: TabProps) => {
    const [clicks, setClicks] = useState(0)
    return <b data-testid="tab" onClick={() => setClicks(clicks + 1)}>{`${useContext(Desk)} ${title} ${clicks}`}</b>
  }
  const Count = ({ stack }: HeaderProps) => <i data-testid="count">{stack.children.length}</i>
  const engine = createLayoutEngine(layout(panel('a', { tabType: 'mine' }), panel('b')))
  const features = [tabComponents({ mine: Tab }), headerComponents({ right: Count }), emptyComponent(({ stack }) => <p>Nothing in {stack?.id}</p>)]
  render(<Desk.Provider value="FX"><Dockista engine={engine} panels={{ text: Text }} options={{ features }} /></Desk.Provider>)
  await run(engine)
  expect(screen.getByTestId('tab').textContent).toBe('FX a 0')
  fireEvent.click(screen.getByTestId('tab'))
  await run(engine, { type: 'setPanelTitle', nodeId: 'a', title: 'New' }, { type: 'moveNode', sourceId: 'a', targetId: 's', position: 'tab' })
  expect(screen.getByTestId('tab').textContent).toBe('FX New 1')
  expect(screen.getByTestId('count').textContent).toBe('2')
  await run(engine, { type: 'removeNode', nodeId: 'a' }, { type: 'removeNode', nodeId: 'b' })
  expect(screen.queryByTestId('tab')).toBeNull()
  expect(screen.getByText('Nothing in s')).toBeTruthy()
})

it('a tab component that throws leaves the layout alone and is reported', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const onError = vi.fn()
  render(<Dockista defaultLayout={layout(panel('a'))} panels={{ text: Text }} options={{ onError, features: [tabComponents({}, () => { throw new Error('no') })] }} />)
  await act(async () => {})
  expect(screen.getByText('Text a')).toBeTruthy()
  expect(onError).toHaveBeenCalled()
  log.mockRestore()
})

it('a panel controls itself with usePanel and hears about itself with usePanelEvents', async () => {
  const seen: string[] = []
  const Panel = () => {
    const api = usePanel()
    const [text, setText] = useState('draft')
    usePanelEvents({ onActive: (active) => seen.push(`${api.id} ${active}`), getState: () => ({ text }) })
    return <><button onClick={() => api.setTitle('Changed')}>Rename</button><button onClick={() => { setText('final') }}>Type</button></>
  }
  const engine = createLayoutEngine(layout(panel('a')))
  const onLayoutChange = vi.fn()
  render(<Dockista engine={engine} panels={{ text: Panel }} onLayoutChange={onLayoutChange} />)
  await run(engine, { type: 'focusPanel', nodeId: 'a' })
  expect(seen).toEqual(['a false', 'a true'])
  fireEvent.click(screen.getByText('Rename'))
  fireEvent.click(screen.getByText('Type'))
  await run(engine)
  expect(screen.getByRole('tab').getAttribute('aria-label')).toBe('Changed')
  expect(onLayoutChange).toHaveBeenCalled()
  fireEvent.click(document.querySelector('.dk-tab__close')!)
  await run(engine)
  expect(onLayoutChange.mock.calls.flatMap(([state]) => state.root.children.map((c: { panelState: unknown }) => c.panelState))).toContainEqual({ text: 'final' })
})

it('options may change, and renderPanel also gets the panels in windows', async () => {
  const engine = createLayoutEngine({ ...layout(panel('a')), floating: [{ root: { type: 'stack', id: 'w', children: [panel('z', { panelType: 'other' })] } }] })
  const features = [floating()]
  const App = ({ label }: { label: string }) => (
    <Dockista engine={engine} renderPanel={({ id }) => <p>Any {id}</p>} options={{ features, strings: { maximize: label } }} />
  )
  const view = render(<App label="Large" />)
  await run(engine)
  expect(screen.getByText('Any z')).toBeTruthy()
  const tab = document.querySelector('[data-tab-panel="a"]')
  view.rerender(<App label="Large" />)
  expect(document.querySelector('[data-tab-panel="a"]')).toBe(tab)
  view.rerender(<App label="Groß" />)
  expect(document.querySelector('.dk-controls button[title="Groß"]')).toBeTruthy()
})

it('usePanelState works in a tab', async () => {
  const Tab = () => {
    const [state, setState] = usePanelState<number>()
    return <button onClick={() => setState((n) => n + 1)}>Count {state}</button>
  }
  render(<Dockista defaultLayout={layout(panel('a', { panelState: 1 }))} panels={{ text: Text }} options={{ features: [tabComponents({}, Tab)] }} />)
  await act(async () => {})
  fireEvent.click(screen.getByText('Count 1'))
  expect(screen.getByText('Count 2')).toBeTruthy()
})
