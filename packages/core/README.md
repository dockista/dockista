# @dockista/core

The layout engine behind [dockista](https://github.com/dockista/dockista): a tree model for
dockable panels, commands that change it, and JSON serialization. It has no DOM code and no
dependencies.

You need this package together with a renderer. Use
[`@dockista/dom`](https://www.npmjs.com/package/@dockista/dom) in the browser, or one of the
[React](https://www.npmjs.com/package/@dockista/react),
[Vue](https://www.npmjs.com/package/@dockista/vue) or
[Angular](https://www.npmjs.com/package/@dockista/angular) bindings.

## Install

```bash
npm install @dockista/core
```

## Usage

```ts
import { createLayoutEngine, serialize } from '@dockista/core'

const engine = createLayoutEngine({
  root: {
    type: 'row',
    sizes: [3, 1],
    children: [
      {
        type: 'stack',
        children: [
          { type: 'panel', panelType: 'chart', title: 'Chart' },
          { type: 'panel', panelType: 'depth', title: 'Depth' },
        ],
      },
      {
        type: 'stack',
        children: [{ type: 'panel', panelType: 'orders', title: 'Orders' }],
      },
    ],
  },
})

// Listeners run at most once per animation frame, however many commands were dispatched.
const unsubscribe = engine.subscribe((state) => {
  console.log(state.root)
})

// Every change goes through dispatch.
engine.dispatch({
  type: 'addPanel',
  targetId: engine.getState().root!.id,
  position: 'bottom',
  panel: { panelType: 'trades', title: 'Trades' },
})

// getState() is up to date straight away. serialize() turns it into plain JSON data.
const json = JSON.stringify(serialize(engine.getState()))

// When you are done:
unsubscribe()
engine.destroy()
```

## Restoring a saved layout

`createLayoutEngine` and the `loadLayout` command throw when a layout is invalid. Pass stored
data through `repairLayout` first. It leaves out what it cannot read and keeps the rest:

```ts
import { createLayoutEngine, repairLayout } from '@dockista/core'
import type { LayoutConfig } from '@dockista/core'

function readLayout(json: string | null, fallback: LayoutConfig): LayoutConfig {
  if (!json) return fallback
  try {
    const { config, problems } = repairLayout(JSON.parse(json))
    if (problems.length > 0) console.warn('Damaged layout:', problems)
    return config.root ? config : fallback
  } catch {
    return fallback // not JSON
  }
}

const engine = createLayoutEngine(readLayout(localStorage.getItem('layout'), { root: null }))
```

To reject a damaged layout as a whole, check it with `tryDeserialize(config)`. It returns
`{ state }` or `{ error }` and never throws:

```ts
if ('state' in tryDeserialize(config)) engine.dispatch({ type: 'loadLayout', config })
```

A layout can have up to 5000 nodes and 64 levels, including the stack that a panel directly in a row
or column gets. A command that would exceed this throws and leaves the layout as it was, so what you
save can always be loaded again. Saved layouts carry a `schemaVersion`; one from
a newer version of dockista is rejected.

## Commands

| Command | Arguments |
| --- | --- |
| `addPanel` | `targetId`, `position`, `panel`, `index?` |
| `insertNode` | `node`, `targetId`, `position`, `index?`, `size?` |
| `removeNode` | `nodeId` |
| `detachNode` | `nodeId` |
| `moveNode` | `sourceId`, `targetId`, `position`, `index?` |
| `resizeNode` | `nodeId`, `sizes` |
| `setActivePanel` | `stackId`, `panelId` |
| `maximize` / `restore` | `nodeId` / none |
| `focusPanel` | `nodeId`, or `null` to clear |
| `splitNode` | `nodeId`, `into: 'row' \| 'column'`, `ratio` |
| `setPanelState` | `nodeId`, `state` |
| `setPanelTitle` | `nodeId`, `title` |
| `setSettings` | `settings` |
| `loadLayout` | `config` |

`position` is `'left' | 'right' | 'top' | 'bottom' | 'tab'`. A panel id as `targetId` means the
stack that panel is in. `restore` ends a maximized view; it does not reset the layout. To do
that, dispatch `loadLayout` with your default layout.

- `addPanel` creates a panel and generates its id, unless you pass `panel.id`.
- `insertNode` puts a finished node, for example a saved stack, into the layout and keeps the ids
  in it. Other panels are not updated. `size` sets the space it gets next to its target; without
  it, the two share the space of the target.
- `removeNode` closes a node. It does nothing if the node is, or contains, a panel or stack with
  `closable: false`.
- `detachNode` takes a node out because it lives on elsewhere, for example in another window. It
  ignores `closable`.
- `setSettings` changes the settings you pass, for example `{ tabReorder: false }`, and keeps the
  others. They are `showHeaders`, `headerPosition` (`'top'` or `'bottom'`), `tabReorder` and
  `constrainDrag`. A value that is not valid is ignored.

A command that changes nothing, or whose target does not exist, does not notify listeners.
An unknown command type also logs a warning.
`addPanel`, `insertNode` and `loadLayout` throw on an invalid node or an id that is already in
use, and leave the layout as it was.

## Node types

- `row` and `column` hold other nodes and carry `sizes`. A size is a number (a share of the
  free space, like `fr` in CSS grid) or `{ size, unit, minSize }` with the unit `'fr'`, `'px'`
  or `'%'`.
- `stack` holds panels and shows them as tabs.
- `panel` is a leaf with a `panelType`, a `title` and its own `panelState`.

`panelState` is JSON data: plain objects, arrays, strings, finite numbers, booleans and `null`. A
`Map`, `Set` or `Date` is lost when you save, a `BigInt` makes `JSON.stringify` throw, and a
function or a reactive proxy is rejected at once. The state is copied when it enters the engine.
Treat what `getState()` returns as read-only and change it with `setPanelState`.

## Good to know

Listeners are called from `requestAnimationFrame`. In a background tab, where browsers pause it,
they are called right after the task that dispatched, so autosave keeps working. `getState()` is
always current. `engine.flush()` calls the listeners at once, for example to save in a `pagehide`
handler.

## Beyond rows and columns

A layout can also have `floating` groups, areas at its `edges`, and more properties on stacks and
panels. All of it is saved with the layout. What it looks like is up to the renderer.

```ts
import { createHistory, createLayoutEngine, createLayoutStore } from '@dockista/core'

const engine = createLayoutEngine({
  root: { type: 'stack', id: 'main', fill: true, children: [{ type: 'panel', id: 'chart', panelType: 'chart' }] },
  floating: [{ x: 40, y: 40, width: 300, height: 200, root: { type: 'stack', children: [{ type: 'panel', panelType: 'notes' }] } }],
  edges: { left: { size: 240, stack: { type: 'stack', children: [{ type: 'panel', panelType: 'files' }] } } },
})

const history = createHistory(engine)
engine.dispatch({ type: 'floatNode', nodeId: 'chart' })
history.undo()
```

| Command | What it does |
| --- | --- |
| `floatNode`, `setFloatingBounds`, `dockNode`, `bringToFront` | Windows. `dockNode` goes back to the old place |
| `moveToEdge`, `setEdge` | Areas at the rim |
| `updatePanel`, `updateStack` | Properties such as `pinned`, `hidden`, `minWidth`, `locked` or `mode` |
| `groupPanels` | Puts tabs into a named group |
| `distributeSizes` | Gives all panes of a row or column the same size |
| `restoreLayout` | Back to an earlier state, but open panels keep their title and state |

- `createHistory(engine)`: undo and redo. `history.skip(fn)` leaves changes out, `userOnly: true`
  everything the user has not done. Switching tabs, folding a section, titles and `panelState` are not
  steps.
- `engine.intercept(rule)`: sees every command first and can refuse or replace it.
- `engine.transaction(fn)`: several commands as one step, or none of them if one throws.
- `command.origin` is `'user'` for everything the user does in the renderer, and missing for what your
  code dispatches. Listeners, interceptors and `layoutChanged` get it.
- `observeLayout(engine, handlers)`: events such as `panelAdded` or `activePanelChanged`. To save by
  yourself, listen to `layoutChanged` and to `panelChanged`, which reports titles and `panelState`.
- `createLayoutStore(...)`: named layouts and saving by itself.
- `createRecency(engine)`: panels in the order of their last use.
- `createFrameChannel()`: live data for panels, delivered once per frame.

When a pane closes, its space goes to one neighbour: a stack with `fill`, else the one before it. All
others keep their size.

## License

MIT
