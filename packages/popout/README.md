# @dockista/popout

Opens a [dockista](https://github.com/dockista/dockista) panel in its own browser window and
docks it back when that window closes. The windows talk to each other in the browser; no server is
involved.

## Install

```bash
npm install @dockista/popout @dockista/core @dockista/dom @dockista/theme
```

## Usage

A popped-out window loads the same page again. `initPopoutChild` tells you which of the two you
are in:

```html
<body style="margin: 0">
  <div id="app" style="height: 100vh"></div>
  <script type="module" src="/main.ts"></script>
</body>
```

```ts
// main.ts
import { createLayoutEngine } from '@dockista/core'
import type { PanelFactory } from '@dockista/dom'
import { createPopout, initPopoutChild } from '@dockista/popout'
import '@dockista/dom/base.css'
import '@dockista/theme/dark.css'

const container = document.getElementById('app')!

const panels: Record<string, PanelFactory> = {
  clock: (el) => {
    const tick = () => {
      el.textContent = new Date().toLocaleTimeString()
    }
    tick()
    const timer = setInterval(tick, 1000)
    return { dispose: () => clearInterval(timer) }
  },
  notes: (el, node) => {
    const input = document.createElement('textarea')
    input.value = (node.panelState as { text?: string }).text ?? ''
    // Goes along when the panel moves, in both directions.
    input.oninput = () =>
      engine.dispatch({ type: 'setPanelState', nodeId: node.id, state: { text: input.value } })
    el.append(input)
  },
}

// An object in a popped-out window, which then shows only its own panel. Otherwise null.
const child = initPopoutChild({ container, panels })

const engine =
  child?.engine ??
  createLayoutEngine({
    root: {
      type: 'row',
      sizes: [2, 1],
      children: [
        { type: 'stack', children: [{ type: 'panel', panelType: 'clock', title: 'Clock' }] },
        { type: 'stack', children: [{ type: 'panel', panelType: 'notes', title: 'Notes' }] },
      ],
    },
  })

if (!child) {
  // Creates the renderer for you, with a pop-out button in every tab header.
  const popout = createPopout(engine)
  for (const [panelType, factory] of Object.entries(panels)) {
    popout.renderer.registerPanel(panelType, factory)
  }
  popout.renderer.mount(container, engine)
}
```

The pop-out button moves the active tab. `popout.open(nodeId)` also takes the id of a whole stack,
row or column. When the window closes, its content returns to its old place with its old size, as
far as the layout still has that place.

In a popped-out window, panels cannot be closed. Closing the window docks them back.

## With React, Vue or Angular

Give the renderer from `createPopout` or `initPopoutChild` to the binding. The READMEs show how, in
the section "Panels in their own window":
[React](https://github.com/dockista/dockista/tree/main/packages/react#panels-in-their-own-window),
[Vue](https://github.com/dockista/dockista/tree/main/packages/vue#panels-in-their-own-window),
[Angular](https://github.com/dockista/dockista/tree/main/packages/angular#panels-in-their-own-window).

## Save the layout

What is popped out is not in the engine. `popout.serialize()` returns the complete layout, with
those panels at the place they will return to:

```ts
localStorage.setItem('layout', JSON.stringify(popout.serialize()))
```

If you save `serialize(engine.getState())` on every change instead, that works too, as long as you
save synchronously: when the page unloads, everything is docked back first and the engine
notifies its listeners once more.

## Reload the main window

By default, the popped-out windows close and their panels are docked back. With
`persistInstanceId: true` the windows stay open, and the reloaded page takes them over again. If
the main window does not come back within 15 seconds, they close.

The `loadLayout` command replaces what is popped out as well. A panel that is in the new layout too
stays in its window. The windows of all others close.

## API

```ts
const popout = createPopout(engine, {
  persistInstanceId: true, // or a string, if there are several layouts on the page
  popoutUrl: (nodeId) => location.href, // page to load, or a fixed string. Default: the current page
  windowFeatures: (node) => 'width=800,height=600', // or a string, which is the default
  readyTimeoutMs: 10000, // how long the new window may take to call initPopoutChild
  onPopoutError: (nodeId, reason) => {}, // 'blocked', 'timeout', 'closed' or 'refused'; the panel stays where it is
  onChange: () => {}, // a window opened, closed or got other panels
  collectState: (node) => node.panelState, // current state of a panel, as for serialize() in core
  renderer: { splitterSize: 4 }, // options for createDomRenderer, except onPopout
})

popout.renderer // mount this one instead of calling createDomRenderer
popout.open(nodeId) // the new window, or null if the browser blocked it
popout.close(nodeId) // docks the content back
popout.list() // [{ nodeId, bounds }] for each open window
popout.windows() // [{ nodeId, title }], the main window first with nodeId null
popout.move(panelId, nodeId) // into that window, or with null into the main one
popout.serialize() // the layout to save
popout.broadcast('theme', 'light') // an event for all other windows
popout.onBroadcast((event, data) => {}) // returns an unsubscribe function
popout.destroy() // docks everything back and unmounts the renderer
```

Three more options rarely need a change: `closedCheckIntervalMs` (1000), how often the main window
looks for closed windows; `closedGraceMs` (300), how long it then waits for their final state; and
`destroyDrainMs` (50), the same for `destroy()`.

```ts
const child = initPopoutChild({
  container,
  panels,
  renderer: { splitterSize: 4 }, // as above. Options of the main window do not apply here
  collectState: (node) => node.panelState,
  parentTimeoutMs: 15000, // how long to wait for the main window
  onOrphaned: () => {}, // it did not answer. Default: close, or show a notice if that is not allowed
})

child?.engine // the layout in this window
child?.renderer
child?.broadcast('symbol', 'EUR')
child?.onBroadcast((event, data) => {})
child?.windows() // the same as above, without this window
child?.move(panelId, null)
child?.close()
```

## Move panels between windows

`windowItems` adds an entry for every other window to the menu of a tab. Use it in all windows:

```ts
contextMenu({ items: (panel) => [...DEFAULT_TAB_MENU, ...windowItems(child ?? popout, panel)] })
```

A window closes when its last panel has moved away. When a window with several panels closes, all of
them are docked where its first one came from.

To open the windows of an earlier visit again, store `popout.list()` and call `popout.open(nodeId)`
in a click handler. Browsers usually allow one new window per click. `windowFeatures` can place each
one where it was, with `left`, `top`, `width` and `height` from `bounds`.

## Limits

- Browsers only allow new windows in response to a user action such as a click. Otherwise `open()`
  returns `null`.
- All windows must have the same origin. Any other script of that origin can read and send the
  messages between them.
- Each window runs your page again, with its own connections and memory. A panel starts from its
  `panelState`. Use `setPanelState` or `collectState` for everything that should go along. Live data
  can also come from the main window, through `window.opener`. The
  [demos](https://github.com/dockista/dockista#demos) do that.
- If the main window reloads by itself, changes from the last half second in a popped-out window
  can be missing.
- If a `Cross-Origin-Opener-Policy` header separates the windows, it can take some seconds until a
  closed window is docked back.
- Panels cannot be dragged into or out of a window. Use the menu.
- If the main window crashes while a popped-out window lives on, a panel can appear in both until
  that window is closed.
- Tested in Chrome. Firefox and Safari have not been tested.

## Windows in a saved layout

`popout.serialize()` returns the complete layout and, in `popouts`, a list of what was in a window. Load
the layout as usual, then open the windows again:

```ts
const blocked = popout.restore(saved) // ids of the panels whose window the browser blocked
```

Browsers only open windows on a click. Offer a button for what was blocked, or set
`whenBlocked: 'float'` to show such a panel as a floating group (needs the feature `floating()`).

A window takes over the theme of the main window, also when it is switched. `syncTheme: false` turns
that off. `openWindow` replaces `window.open`, for desktop shells.

## License

MIT
