# Architecture

## The packages

```
react   vue   angular        your components as panels
   \     |     /
    dom ───────── popout     the page           windows
     |              |
     └──── core ────┘        the layout, no DOM

theme                        CSS variables, depends on nothing
```

An arrow never points up. `core` knows nothing of a page, `dom` nothing of a framework. The bindings are
thin: each one turns components into panel factories and passes the options on.

## One change, from the mouse to the page

1. The user drops a tab. `drag-system.ts` works out the place and dispatches
   `{ type: 'moveNode', sourceId, targetId, position, origin: 'user' }`.
2. Interceptors may refuse or replace the command (`engine.ts`).
3. `applyCommand` returns a new state (`commands.ts`). Nothing is changed in place: every part that is not
   concerned is the same object as before.
4. `enforceInvariants` puts the tree in order: empty stacks go, a row with one child is replaced by it, a row
   in a row is merged.
5. In the next frame all listeners get the new state and the commands that led to it, once per frame however
   many there were.
6. The renderer compares by identity and only touches what is a new object (`renderer.ts`).

Everything the user can change is in that state. This is why undo, saving, windows and tests need nothing
of their own for a new kind of change.

## The state

```ts
interface LayoutState {
  root: LayoutNode | null              // rows, columns, stacks, panels
  floating: readonly FloatingGroup[]   // from back to front
  edges: { left?, right?, top?, bottom? }
  settings: LayoutSettings
  maximizedNodeId: string | null
  focusedNodeId: string | null
}
```

`packages/core/src/types.ts` describes every field. `serialize` turns the state into JSON with a
`schemaVersion`, `deserialize` checks each value on the way back. A layout that was saved can always be
loaded again, because a command that would break a limit throws and changes nothing.

## What must always be true

- Ids are unique in the whole layout, also across floating groups and edge areas.
- A panel lives in a stack, except for a single panel as the root.
- The elements of a panel are created once and disposed of once. Moving, hiding and maximizing never create
  them anew, so iframes, scroll positions and focus survive.
- No panel gets lost. If a layout needs a feature that is not there, its panels are docked.
- The core never reads the DOM, and the renderer never stores what belongs into the state.
- An error in a callback of the application stays there: it is reported and the layout goes on.

## Features

Everything beyond tabs, splitters and docking is a `RendererFeature`, a function that gets a context and
returns hooks. The renderer calls the hooks of all features, in the order of the list. Whoever does not import a
feature does not have it in the bundle; `tests/size.mjs` watches over that. See [Writing a feature](extending.md).

## Windows

A panel in a window of its own is taken out of the engine and sent to the other page, which has an engine of its
own. Both talk over a `BroadcastChannel` and `postMessage`. The main window keeps the last known content of
every window, so a crash costs nothing. `popout-manager.ts` is the main window, `child-window.ts` the other
one, `channel.ts` lists all messages, and `location.ts` finds the way back into a layout that has changed.

## Where to look

| To change | Look in |
| --- | --- |
| What a command does | `packages/core/src/commands.ts` |
| What is saved, and what is accepted | `packages/core/src/serialization.ts` |
| Undo | `packages/core/src/history.ts` |
| What a stack or splitter looks like and how it reacts | `packages/dom/src/renderer.ts`, `base.css` |
| Where a drop goes | `packages/dom/src/drag-system.ts`, `drop-zones.ts` |
| One feature | the file with its name in `packages/dom/src`, and its CSS file |
| Sizes of panes | `packages/dom/src/grid-layout.ts` |
