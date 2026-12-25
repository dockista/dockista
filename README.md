<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-wordmark-dark.svg">
    <img src="docs/assets/logo-wordmark-light.svg" alt="dockista" width="288">
  </picture>
</h1>

Dockable panels for web apps, like in an IDE or a trading terminal. Your users drag tabs to
rearrange the screen, and you save the result as JSON.

[![npm](https://img.shields.io/npm/v/@dockista/core?label=npm)](https://www.npmjs.com/org/dockista)
[![Tests](https://github.com/dockista/dockista/actions/workflows/tests.yml/badge.svg)](https://github.com/dockista/dockista/actions/workflows/tests.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**[Quick start](#quick-start)** · **[Demos](#demos)** · **[Packages](#packages)** · **[Documentation](docs/README.md)** · **[Changelog](CHANGELOG.md)**

![A trading cockpit built with dockista: a watchlist, a candle chart, an order book, orders and a ticket as dockable cards](docs/assets/trading.webp)

- **Dock and split:** drag a tab to the edge of a panel to split it, or onto the middle to stack it
- **Tabs:** switch, reorder, group, pin, rename and search
- **Floating windows and side areas:** above the layout, or folded away at its rim
- **Splitters:** resize panes, with minimum sizes
- **Own windows:** move a panel to its own browser window and back
- **Save, restore and undo:** the whole layout is plain JSON
- **Your design:** themes are CSS variables, and tabs, headers and panels can be your own components
- **Keyboard:** switch, move, dock and close panels and resize panes without a mouse

dockista is written in TypeScript and has no third-party dependencies, apart from `tslib` in the
Angular package. It works without a framework, and there are bindings for React, Vue and Angular.

## Quick start

### Without a framework

You need a bundler such as [Vite](https://vite.dev).

```bash
npm install @dockista/core @dockista/dom @dockista/theme
```

```html
<!-- index.html -->
<body style="margin: 0">
  <div id="app" style="height: 100vh"></div>
  <script type="module" src="/main.ts"></script>
</body>
```

```ts
// main.ts
import { createLayoutEngine } from '@dockista/core'
import { createDomRenderer } from '@dockista/dom'
import '@dockista/dom/base.css'
import '@dockista/theme/dark.css'

const engine = createLayoutEngine({
  root: {
    type: 'row',
    sizes: [2, 1],
    children: [
      {
        type: 'stack',
        children: [
          { type: 'panel', panelType: 'clock', title: 'Clock' },
          { type: 'panel', panelType: 'notes', title: 'Notes' },
        ],
      },
      { type: 'stack', children: [{ type: 'panel', panelType: 'notes', title: 'More notes' }] },
    ],
  },
})

const renderer = createDomRenderer()

// A panel is a function that fills an element. `dispose` runs when the panel is closed.
renderer.registerPanel('clock', (el) => {
  const tick = () => {
    el.textContent = new Date().toLocaleTimeString()
  }
  tick()
  const timer = setInterval(tick, 1000)
  return { dispose: () => clearInterval(timer) }
})

renderer.registerPanel('notes', (el, node) => {
  el.textContent = `This is "${node.title}". Drag its tab.`
})

renderer.mount(document.getElementById('app')!, engine)
```

### React

```bash
npm install @dockista/react @dockista/core @dockista/dom @dockista/theme
```

```tsx
// App.tsx
import { Dockista } from '@dockista/react'
import type { PanelProps } from '@dockista/react'
import type { LayoutConfig } from '@dockista/core'
import '@dockista/dom/base.css'
import '@dockista/theme/dark.css'

function Chart({ title }: PanelProps) {
  return <p>{title} goes here</p>
}

function Orders() {
  return <p>No open orders</p>
}

const panels = { chart: Chart, orders: Orders }

const layout: LayoutConfig = {
  root: {
    type: 'row',
    sizes: [2, 1],
    children: [
      { type: 'stack', children: [{ type: 'panel', panelType: 'chart', title: 'Chart' }] },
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

The quick starts for [Vue](packages/vue#usage) and [Angular](packages/angular#usage) are in their
package READMEs.

The element around the layout always needs a height. Without one you see nothing, or only a thin
strip. If the page scrolls by a few pixels, set `margin: 0` on `body`.

### More than tabs and splitters

Floating windows, areas that fold at the rim, tab groups, a list of tabs with search, a dock compass,
menus, docking with the keyboard, an accordion and more are optional features:

```ts
import { contextMenu, createDomRenderer, edges, floating, keyboard } from '@dockista/dom'
import { createHistory } from '@dockista/core'

const renderer = createDomRenderer({ features: [edges(), floating(), contextMenu(), keyboard()] })
const history = createHistory(engine) // history.undo(), history.redo()
```

Only what you import ends up in your bundle. See the [list of features](packages/dom#features).

### Save and restore

```ts
import { createLayoutEngine, serialize, tryDeserialize } from '@dockista/core'
import type { LayoutConfig } from '@dockista/core'

function saveLayout() {
  localStorage.setItem('layout', JSON.stringify(serialize(engine.getState())))
}

// Null if nothing is stored, or if it is damaged.
function savedLayout(): LayoutConfig | null {
  try {
    const config = JSON.parse(localStorage.getItem('layout') ?? 'null')
    return 'state' in tryDeserialize(config) ? config : null
  } catch {
    return null // not JSON
  }
}

const engine = createLayoutEngine(savedLayout() ?? defaultLayout)
```

Check stored data like this before you use it: `createLayoutEngine` and the `loadLayout` command
throw on an invalid layout. `tryDeserialize` never throws. To keep the usable parts of a damaged
layout, use [`repairLayout`](packages/core#restoring-a-saved-layout).

If panels can be in their own window, save `popout.serialize()` instead. It includes them.

## Packages

| Package | What it is |
| --- | --- |
| [`@dockista/core`](packages/core) | Layout engine: tree, commands, JSON. No DOM. |
| [`@dockista/dom`](packages/dom) | Renderer for the browser: tabs, splitters, drag and drop, keyboard. |
| [`@dockista/theme`](packages/theme) | Dark, light, graphite and high contrast themes, and a theme manager. |
| [`@dockista/react`](packages/react) | React 18 and 19 |
| [`@dockista/vue`](packages/vue) | Vue 3.3 and newer |
| [`@dockista/angular`](packages/angular) | Angular 17 to 22 |
| [`@dockista/popout`](packages/popout) | Panels in their own browser window. |

## Demos

Six finance desks with simulated data, each with its own look. They have repositories of their own, so you
can copy one and start from there.

| | Try it | Code |
| --- | --- | --- |
| React | [Trading](https://dockista.github.io/dockista-react-demo/trading/), [order management](https://dockista.github.io/dockista-react-demo/oms/) | [dockista-react-demo](https://github.com/dockista/dockista-react-demo) |
| Vue | [Options and risk](https://dockista.github.io/dockista-vue-demo/options/), [portfolio](https://dockista.github.io/dockista-vue-demo/portfolio/) | [dockista-vue-demo](https://github.com/dockista/dockista-vue-demo) |
| Angular | [FX and rates](https://dockista.github.io/dockista-angular-demo/fx/) | [dockista-angular-demo](https://github.com/dockista/dockista-angular-demo) |
| JavaScript, no build step | [Crypto](https://dockista.github.io/dockista-demo/) | [dockista-demo](https://github.com/dockista/dockista-demo) |

## Limits of version 0.1

This is the first release. The API can still change between minor versions, see the
[changelog](CHANGELOG.md).

- Touch has only been tested with simulated input, not on a phone or tablet.
- A panel that moves to another window or another layout is created anew there from its state.
- Panels cannot be dragged into or out of a popped-out window. Use the button in the header or the
  menu of a tab.
- The browser tests run in Chrome only. Firefox, Safari and screen readers have not been tested.

The READMEs of the packages list what applies only to them.

Found something else? Please [open an issue](https://github.com/dockista/dockista/issues).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md), and [docs](docs/README.md) for how it works inside. AI agents start with
[AGENTS.md](AGENTS.md). Report security problems as described in
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE), © Andreas Köhn
