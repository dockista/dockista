# @dockista/dom

The DOM renderer for [dockista](https://github.com/dockista/dockista). It draws a
[`@dockista/core`](https://www.npmjs.com/package/@dockista/core) layout with tabs, splitters,
drag and drop and keyboard navigation. It works without a framework.

## Install

```bash
npm install @dockista/dom @dockista/core @dockista/theme
```

## Usage

```html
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
          { type: 'panel', panelType: 'text', title: 'Notes', panelState: { text: 'Drag my tab' } },
        ],
      },
      {
        type: 'stack',
        children: [{ type: 'panel', panelType: 'text', title: 'Help', panelState: { text: 'Hello' } }],
      },
    ],
  },
})

const renderer = createDomRenderer()

// One factory per panel type. It gets the element to fill and may return a handle.
renderer.registerPanel('clock', (el) => {
  const tick = () => {
    el.textContent = new Date().toLocaleTimeString()
  }
  tick()
  const timer = setInterval(tick, 1000)
  return { dispose: () => clearInterval(timer) }
})

renderer.registerPanel('text', (el, node) => {
  const show = (state: unknown) => {
    el.textContent = (state as { text: string }).text
  }
  show(node.panelState)
  return { update: (next) => show(next.panelState) }
})

renderer.mount(document.getElementById('app')!, engine)
```

- The container needs a height. The layout fills it.
- Text color and native scrollbars follow the theme, see
  [`@dockista/theme`](https://www.npmjs.com/package/@dockista/theme).
- You can register a panel type before or after `mount`. Panels that are already open are filled
  at once. A panel stays empty until its type is registered; if that takes longer than two seconds,
  there is a warning in the console.

### The panel element

The element passed to a factory belongs to the renderer. Add children to it and use
`classList.add` for your own classes, but do not assign `className`, because that removes the
renderer's own class.

Content that is larger than the panel scrolls. To handle that inside your panel, give your own
element `height: 100%` and its own `overflow`.

## Mouse and keyboard

| Action | Result |
| --- | --- |
| Drag a tab to the edge of a panel | Splits that panel |
| Drag a tab to the middle of a panel | Adds it to that stack |
| Drag a tab to a header | Puts it at that place among the tabs |
| Drag a tab to the outer rim of the layout | Docks it beside everything |
| Drag the free part of a header | Moves the whole stack |
| Middle click on a tab | Closes it |
| Release outside the layout, or press Escape | Cancels the drag |
| Mouse wheel over tabs that do not fit | Scrolls them |
| Drag a splitter | Resizes the two neighbours, Escape takes it back |
| Left / Right (or Up / Down), Home / End on a tab | Changes the tab |
| Ctrl + Arrow on a tab | Moves it to the neighbouring stack in the same row or column |
| Ctrl + Shift + Arrow on a tab | Moves it among the tabs of its stack |
| Delete or Backspace on a tab | Closes it, if it is closable |
| Arrow keys on a splitter, with Shift for larger steps | Resizes |
| Home / End on a splitter | Goes to the smallest or largest size |

A splitter works between panes of any unit, and each pane keeps its unit. A pane does not get
narrower than its `minSizes` entry, or 32 px without one.

The panel that has the keyboard focus is also the focused one in the layout (`focusedNodeId`).
When a tab moves or closes, the focus goes along or to the next tab.

Splitting a panel without a pointer needs the feature `keyboard()`; from code, use `moveNode`.

## Features

Everything beyond tabs, splitters and docking is optional. Import what you need and pass it on; the
rest does not end up in your bundle.

```ts
import { contextMenu, createDomRenderer, edges, floating, keyboard, tabGroups } from '@dockista/dom'

createDomRenderer({ features: [edges(), floating(), contextMenu(), keyboard(), tabGroups()] })
```

| Feature | What it does |
| --- | --- |
| `floating()` | Windows above the layout: move, resize, maximize, dock back. Drop a tab with Shift held to float it. `smartGuides()` for its option `adjust` lines them up, and with `snapTogether: true` windows released flush beside each other become one |
| `edges()` | Areas at the four sides that fold to their tabs. With `autoHide` a panel then opens above the layout |
| `compass()` | A cross of fields to drop on, and four at the rim |
| `splitterDrop()` | A drop on a splitter goes between the two panels. List it in front of `compass()` |
| `smoothTabs()` | The other tabs make room while one is dragged |
| `tabGroups()` | Named, coloured groups of tabs that fold and move as one. `tabGroupItems()` adds the entries for them to a tab menu |
| `tabList()` | A list with search for tabs that do not fit, several rows of tabs (`rows`), and a switcher for all panels (`shortcut`, also from the rest of the page, or `openPanelList()`) |
| `pinnedTabs()` | Pinned tabs stay in view, `compact` or in a `row` of their own |
| `contextMenu()` | A menu for tabs, by right click, long press or Shift+F10. `items` changes it |
| `keyboard()` | Shortcuts to move between groups and to dock without a mouse, see below |
| `announcer()` | Tells screen readers what has changed |
| `customTabs()`, `tabIcons()` | Your own tab content by `tabType`; icons and badges |
| `headerSlots()`, `addButton()` | Your own content in the headers; a button for a new tab |
| `renameTabs()` | Rename with F2 or a double click |
| `accordion()` | Stacks with `mode: 'accordion'` show their panels below each other |
| `emptyState()` | What to show where no panel is open |
| `doubleClicks()`, `crossSplitters()` | Maximize and equal sizes by double click; two splitters at once where they cross |
| `dropRules()`, `externalDrop()` | Decide what may be dragged where; files and text from outside |

If a layout contains floating groups or edge areas and the feature is missing, their panels are docked
and there is a warning in the console.

`keyboard()` starts with these shortcuts. `keymap` changes or removes each of them.

| Keys | Result |
| --- | --- |
| Ctrl+Alt+PageDown / PageUp | Next or previous tab |
| F6 / Shift+F6 | Next or previous group |
| Ctrl+Alt+Arrow | The group in that direction |
| Ctrl+F7, then arrow keys and Enter | Dock the panel somewhere else |
| Ctrl+Shift+F7 | Float it |
| Ctrl+F10 | Maximize |

You can write a feature yourself: it is a function `(context) => ({ update, destroy })`, see
`RendererFeature` in the types.

### Panes that fold away

A stack with `snap: true` disappears when its splitter is dragged past half of its smallest size. The
splitter stays at that place and pulls it out again, also with the arrow keys. In the layout the stack
is `hidden` meanwhile.

### What a panel can do

A factory gets a third argument, an object for its panel: `setTitle`, `setState`, `update`, `activate`,
`close` and `observe`. The handle it returns, or `observe`, can listen:

```ts
renderer.registerPanel('chart', (el, node, panel) => ({
  onVisible: (visible) => {}, // stop drawing while nobody looks
  onResize: (width, height) => {},
  onActive: (active) => {},
  onLocation: (location) => {}, // 'main', 'floating' or 'edge'
  getState: () => ({ zoom: 2 }), // asked before the panel closes and by renderer.collectState()
}))
```

Panels stay in the document while their tab is in the back. A panel with `render: 'lazy'` is created
when it is shown for the first time, one with `render: 'detach'` leaves the document while it is not
visible. The option `render` sets this for all panels.

## Options

```ts
createDomRenderer({
  splitterSize: 4, // in px
  canClose: (node) => confirm(`Close ${node.title}?`), // may return a promise
  features: [], // see above
  onPopout: (nodeId) => {}, // shows the pop-out button, see @dockista/popout
  onError: (nodeId, err) => console.error(nodeId, err),
  headerButtons: [{ ariaLabel: 'Settings', label: 'Settings', onClick: (stack) => console.log(stack.id) }],
  strings: { close: 'Schließen', closeTab: '{title} schließen' }, // labels, see below
})
```

`strings` replaces the built-in English labels: `close`, `maximize`, `restore`, `popOut`,
`tabs` (the name of a tab strip), `resizeColumns` and `resizeRows`. `closeTab` is the
label of the button in a tab.

`canClose` is asked before the user closes a panel, by button or key. The button that closes a whole
stack asks for one panel after the other and stops at the first no; the stack then stays open.
That button is missing while the stack, or any panel in it, has `closable: false`. Closing the last tab
of a stack with `closable: false` still removes that stack.

An error thrown by a factory, by `update`, by `dispose`, by `canClose` or by the `icon` of a header
button goes to `onError` and does not stop the other panels.

Further options: `liveResize: false` changes the panes only when a splitter is released, `buttons`
leaves out the maximize or close button, and layouts with the same `dragGroup` exchange panels, also
if one lies in a panel of the other. `dragImage: (panels) => element` replaces the title at the pointer.
The class `dk-drop-lines` on the root element shows a line instead of an area where a panel will go.
`renderer.updateOptions()` changes options while the layout is open.

The React, Vue and Angular bindings take the same options in `options`.

Five more options belong to the layout, in the `settings` of its config: `showHeaders`, `locked`
(nothing can be dragged, resized or closed), `headerPosition` (`'top'`, `'bottom'`, `'left'` or `'right'`), `constrainDrag` (keeps the label at the pointer inside
the layout while dragging) and `tabReorder`. Despite its name, `tabReorder: false` turns off all
dragging of tabs, also to other stacks. The `setSettings` command changes them while the layout is
open.

## What happens to a panel when the layout changes

A panel is only touched by changes that concern it. While others open, close or move, it keeps its
scroll position, its keyboard focus and what is loaded in its iframes. A panel that moves itself
keeps them too in browsers with
[`moveBefore()`](https://developer.mozilla.org/en-US/docs/Web/API/Element/moveBefore); elsewhere
its iframes load again. If `loadLayout` brings a panel with the same id and another `panelType`, the
old one is disposed and the new factory called.

## Names for tests and styles

These attributes stay the same between versions, so end-to-end tests can rely on them:

| Attribute | On |
| --- | --- |
| `data-node-id` | Every row, column and stack, with its id |
| `data-tab-panel` | A tab, with the id of its panel |
| `data-panel-id` | The element of a panel, with its id |
| `data-tab-group` | The name of a tab group, with the id of the group |
| `data-float-id` | A floating window, with the id of the group |
| `data-edge` | An area at the rim: `left`, `right`, `top` or `bottom` |

Give your panels an `id` in the layout, or it is a generated one.

Colors and sizes are CSS variables, see [`@dockista/theme`](https://www.npmjs.com/package/@dockista/theme).
Two that are easy to miss: `--dk-tab-max-width` (200px, a longer title is cut) and
`--dk-side-header-width` for tabs at the side.

## Dragging new panels in

`renderer.createDragSource(element, panel)` turns any element, such as an entry in a sidebar,
into something you can drag into the layout. Dropping it adds a new panel, also to an empty layout.

## Limits

- Touch has only been tested with simulated input, not on a phone or tablet.
- Dragging between two layouts creates the panel anew from its `panelState`.
- Next to a pane in `px` or `%`, the value that a splitter reports to screen readers is only updated
  when the layout changes, not when the window is resized.
- The close button inside a tab is something the accessibility rules for tabs do not provide for. With
  the keyboard, Delete on the tab does the same.
- The renderer is tested in Chrome. Firefox, Safari and screen readers have not been tested.

## License

MIT
