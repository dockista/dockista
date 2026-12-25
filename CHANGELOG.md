# Changelog

All packages share one version. Before 1.0, a minor version (0.x) can contain breaking changes;
they are listed here. Patch versions only contain fixes.

## 0.1.0 (2026-12-25)

First public release.

- `@dockista/core`: layout engine with rows, columns, tab stacks and panels, commands, and JSON
  save and restore
  - `tryDeserialize()` checks a saved layout without throwing, `repairLayout()` keeps the usable
    parts of a damaged one
  - `insertNode` and `detachNode` move finished nodes into and out of a layout
  - `setSettings` changes settings such as `showHeaders` or `tabReorder` in an open layout
  - `createHistory` for undo and redo, `engine.intercept`, `engine.transaction`, `observeLayout`,
    `createLayoutStore` and `createFrameChannel`
  - Floating groups, edge areas, tab groups and all properties of stacks and panels are part of the
    saved layout
  - The space of a closed pane goes to one neighbour, the others keep their size
  - Commands carry their `origin`, so undo and autosave can tell the user from the application
  - `engine.flush()` notifies listeners at once; they are also called while the page is hidden
- `@dockista/dom`: renderer with drag and drop docking, splitters, tabs, maximize and keyboard
  control
  - `canClose` is asked for every panel the user closes, also when a whole stack is closed
  - Splitters work between panes in `fr`, `px` and `%`
  - Panels that a change does not concern keep their iframes, scroll position and focus
  - All labels can be translated with `strings`
  - Optional features: floating windows, areas at the rim with auto-hide, dock compass, tab groups,
    list of tabs with search, several rows of tabs, pinned tabs, tab menu, keyboard docking,
    announcements, custom tabs and headers, renaming, accordion, empty state, drop rules, files from
    outside
  - Panes fold away at their splitter (`snap`), tabs make room for a dragged one, panels can be dropped
    on a splitter, and floating windows join when they touch
  - Your own drag image, and layouts inside a panel exchange panels with the one around them
  - Panels hear when they are visible, resized, active or moved, and can be created lazily
  - Hidden panes, and smallest and largest sizes per panel
- `@dockista/theme`: dark, light, graphite and two high contrast themes, including text color, focus
  ring and the look of native controls, and a runtime theme manager
  - `auto.css` and `followSystem()` are light or dark as the system is set
  - `spaced.css` shows the groups as cards with a gap, together with any theme
- `@dockista/react`, `@dockista/vue`, `@dockista/angular`: panels are your own components
  - All renderer options are available, and engine and renderer can come from outside
  - Tabs, headers and the empty state can be components as well
  - Panels can move to their own window with `@dockista/popout`
  - A panel that throws is replaced by a message and does not affect the others
  - `usePanelState` for React and Vue
  - React 18 and 19 with `useLayoutState`, Vue 3.3 and newer, Angular 17 to 22
- `@dockista/popout`: panels, stacks, rows and columns in their own browser window
  - They return to their old place and size when the window closes
  - With `persistInstanceId` the windows stay open while the main window reloads
  - `popout.serialize()` saves the complete layout, `popout.restore()` opens its windows again
  - The windows follow the theme of the main window
  - Panels move from one window to another, by code or from the menu of a tab

Known limits are listed in the root README and in the package READMEs where they apply.
