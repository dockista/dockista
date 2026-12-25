# @dockista/react

React bindings for [dockista](https://github.com/dockista/dockista): panels your users can dock,
split, stack as tabs, resize and maximize. The panels are your own React components.

## Install

```bash
npm install @dockista/react @dockista/core @dockista/dom @dockista/theme
```

React 18 or 19 has to be in your project. The package is tested with both.

## Usage

```tsx
// App.tsx
import { Dockista } from '@dockista/react'
import type { PanelProps } from '@dockista/react'
import type { LayoutConfig } from '@dockista/core'
import '@dockista/dom/base.css'
import '@dockista/theme/dark.css'

function Chart({ state, title }: PanelProps<{ symbol: string }>) {
  return <p>{title} for {state.symbol}</p>
}

function Orders() {
  return <p>No open orders</p>
}

// Define both outside the component, so they stay the same between renders.
export const panels = { chart: Chart, orders: Orders }

export const layout: LayoutConfig = {
  root: {
    type: 'row',
    sizes: [2, 1],
    children: [
      {
        type: 'stack',
        children: [
          { type: 'panel', panelType: 'chart', title: 'Chart', panelState: { symbol: 'BTC' } },
          { type: 'panel', panelType: 'chart', title: 'Chart 2', panelState: { symbol: 'ETH' } },
        ],
      },
      { type: 'stack', children: [{ type: 'panel', panelType: 'orders', title: 'Orders' }] },
    ],
  },
}

export default function App() {
  return (
    <div style={{ height: '100vh' }}>
      <Dockista defaultLayout={layout} panels={panels} />
    </div>
  )
}
```

- The parent element needs a height. The layout fills it. If the page scrolls by a few pixels, set
  `margin: 0` on `body`.
- `defaultLayout` works like `defaultValue` on an input: it is read once, on mount. To load a
  saved layout, see
  [Restoring a saved layout](https://github.com/dockista/dockista/tree/main/packages/core#restoring-a-saved-layout).
- A panel that throws while rendering is replaced by a short message with a "Try again" button.
  The other panels stay. For a message of your own, put an error boundary inside the panel.
- A panel from `React.lazy` stays empty while it loads. For a loading message, put a `Suspense`
  inside the panel.

### Panels that use values of your component

If `panels` contains an inline function, that is a new component on every render, and the panel
loses its local state each time. Use React context, or `renderPanel`:

```tsx
<Dockista
  defaultLayout={layout}
  panels={{ orders: Orders }}
  renderPanel={({ panelType, title }) => <Quote kind={panelType} title={title} symbol={symbol} />}
/>
```

`renderPanel` is called for every panel whose type is not in `panels`, with `panelType`, `state`,
`title` and `id`.

## Hooks

Inside a panel, `usePanelState` works like `useState`, but the value is the `panelState` in the
layout. It is saved with the layout and moves along to another window:

```tsx
// Notes.tsx
import { usePanelState } from '@dockista/react'

export function Notes() {
  const [state, setState] = usePanelState<{ text: string }>()
  return (
    <textarea
      value={state.text}
      onChange={(event) => setState((previous) => ({ ...previous, text: event.target.value }))}
    />
  )
}
```

Use it for controlled inputs. The `state` prop changes one frame after a command, and by then React
has moved the cursor to the end.

`useDockista()` returns `engine`, `renderer` and `registerPanel(panelType, component)`. All commands
of the engine are listed in the
[`@dockista/core` README](https://github.com/dockista/dockista/tree/main/packages/core#commands).
The hook never causes a render. To follow the layout, use `useLayoutState`:

```tsx
const maximized = useLayoutState((state) => state.maximizedNodeId !== null)
```

The component renders again only when the selected value changes. Without a selector you get the
whole layout, which changes with every step of a splitter drag.

`useDockista` and `useLayoutState` throw outside of `<Dockista>` and `DockistaProvider`,
`usePanelState` outside of a panel.

## A toolbar next to the layout

`<Dockista>` is short for a `DockistaProvider` with a `DockistaView` in it. Use the two to render
your own components with access to the engine. The provider has no element of its own; the layout
appears where you put the view:

```tsx
// Desk.tsx
import { DockistaProvider, DockistaView, useDockista } from '@dockista/react'
import { layout, panels } from './App'

function Toolbar() {
  const { engine } = useDockista()
  return (
    <header>
      <button onClick={() => engine.dispatch({ type: 'loadLayout', config: layout })}>
        Reset layout
      </button>
    </header>
  )
}

export function Desk() {
  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <DockistaProvider defaultLayout={layout} panels={panels}>
        <Toolbar />
        <DockistaView />
      </DockistaProvider>
    </div>
  )
}
```

For code outside of React, create the engine yourself with `createLayoutEngine(layout)` and pass it
as `engine` instead of `defaultLayout`. You then decide when to call `engine.destroy()`.

## Options

`options` takes the
[options of the DOM renderer](https://github.com/dockista/dockista/tree/main/packages/dom#options):

```tsx
<Dockista
  defaultLayout={layout}
  panels={panels}
  options={{
    canClose: (node) => confirm(`Close ${node.title}?`),
    onError: (panelId, error) => report(panelId, error), // also for errors in your panels
    strings: { close: 'Schließen' },
  }}
/>
```

`canClose`, `onError` and `onPopout` may be inline functions. `features` are read once. Any other option
that changes draws the headers again, so define arrays such as `headerButtons` outside of your
component.

## Features, tabs and headers

Optional parts of the renderer go into `options.features`, see
[its list](https://github.com/dockista/dockista/tree/main/packages/dom#features). Tabs, headers and the
empty state can be your own components:

```tsx
import { emptyComponent, headerComponents, tabComponents, usePanel, usePanelEvents } from '@dockista/react'
import { floating } from '@dockista/dom'

const features = [
  floating(),
  tabComponents({ price: PriceTab }), // for panels with tabType: 'price', props: panel, api
  headerComponents({ right: StackTools }), // props: stack
  emptyComponent(NoPanels), // props: stack, null for an empty layout
]
```

Define `features` outside of your component. In a panel, `usePanel()` returns an object to rename, close
or activate it, and `usePanelEvents({ onVisible, onResize, onActive, onLocation, getState })` tells what
happens to it. `onLayoutChange` is called after every change of the layout.

## Panels in their own window

Install [`@dockista/popout`](https://github.com/dockista/dockista/tree/main/packages/popout) as
well. A popped-out window loads the same page and shows only its panel:

```tsx
// main.tsx
import { createRoot } from 'react-dom/client'
import { createLayoutEngine } from '@dockista/core'
import { createPopout, initPopoutChild } from '@dockista/popout'
import { DockistaProvider, DockistaView } from '@dockista/react'
import { layout, panels } from './App'

document.body.style.cssText = 'margin: 0; height: 100vh'

// An object in a popped-out window, otherwise null.
const child = initPopoutChild({ container: document.body })
const engine = child?.engine ?? createLayoutEngine(layout)
const renderer = child?.renderer ?? createPopout(engine).renderer

createRoot(document.getElementById('root')!).render(
  <DockistaProvider engine={engine} renderer={renderer} panels={panels}>
    {!child && (
      <div style={{ height: '100vh' }}>
        <DockistaView />
      </div>
    )}
  </DockistaProvider>,
)
```

The headers now have a pop-out button. In the popped-out window there is no `DockistaView`, because
`initPopoutChild` places the layout itself. Put your own context providers around
`DockistaProvider`, and the panels have them in both windows.

Give renderer options to `createPopout` and `initPopoutChild`, as `renderer: { canClose }`. The
`options` prop has no effect on a renderer from outside, except that `onError` still gets the errors
of your panels. Save the layout with `popout.serialize()`.

## Limits

- On a server, `<Dockista>` renders an empty element. The layout appears when the page runs.
- `defaultLayout`, `engine` and `renderer` are read once. To replace them, give the component
  another `key`.

## License

MIT
