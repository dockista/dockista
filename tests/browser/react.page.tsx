import { createContext, useContext } from 'react'
import { createRoot } from 'react-dom/client'
import { DockistaProvider, DockistaView, useDockista, usePanelState } from '@dockista/react'
import type { PanelProps } from '@dockista/react'
import { createLayoutEngine } from '@dockista/core'
import { createPopout, initPopoutChild } from '@dockista/popout'
import { twoStacks } from './two-stacks'

const Desk = createContext('no desk')
const renders = { count: 0 }

function Text({ title }: PanelProps) {
  renders.count++
  useDockista()
  const desk = useContext(Desk)
  const [state, setState] = usePanelState<{ text?: string }>()
  return (
    <>
      <p>Content of {title}</p>
      <p>{desk}</p>
      <input
        aria-label={`Input ${title}`}
        value={state.text ?? ''}
        onChange={(event) => setState({ text: event.target.value })}
      />
    </>
  )
}

document.body.style.height = '100vh'
const app = document.getElementById('app')!
app.style.height = 'auto'

const child = initPopoutChild({ container: document.body })
const engine = child?.engine ?? createLayoutEngine(twoStacks)
const renderer = child?.renderer ?? createPopout(engine).renderer
Object.assign(window, { engine, renders })

createRoot(app).render(
  <Desk.Provider value="My desk">
    <DockistaProvider engine={engine} renderer={renderer} panels={{ text: Text }}>
      {!child && (
        <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
          <header style={{ height: 40 }}>Toolbar</header>
          <DockistaView />
        </div>
      )}
    </DockistaProvider>
  </Desk.Provider>,
)
