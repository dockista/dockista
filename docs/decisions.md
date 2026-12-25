# Decisions

What was decided, and what it costs. Newest last. If you want to change one, say in the pull request which
reason no longer holds.

## No runtime dependencies

Applications in regulated companies have every dependency reviewed. There is none to review here, apart from
`tslib` in the Angular package, which its compiler needs.

## The layout is one immutable value

Listeners compare by identity, undo keeps whole states, and nothing can be half changed. It costs a copy of the
path from a node to the root with every command, which is little compared to drawing.

## Commands are flat objects

`{ type: 'moveNode', sourceId, targetId, position }` can be logged, sent to another window and written by hand.
Methods on the engine would be nicer to call, but there would be two ways to do everything.

## Features are imported, not configured

A flag for floating windows would put their code into every bundle. `floating()` in a list does not. The base
has 25 kB gzip, everything together 50 kB. The limits are in `tests/size-limits.json`.

## Unknown command: warn. Unknown layout: refuse

A mistake in code should be visible but not stop a trading day. A saved layout that cannot be understood must
not be loaded in part without anyone noticing. `repairLayout` exists for those who want that.

## A closed pane gives its space to one neighbour

Sharing it among all would move every splitter the user has placed. The neighbour is the stack with `fill`, else
the one before.

## The panel element belongs to the renderer

A panel gets an element and fills it. So the renderer can move and hide it without asking, and the panel never
learns where it is unless it wants to.

## A window has its own engine

Two pages cannot share objects safely across a reload or a crash. They exchange complete content instead, and
the main window can always put everything back.

## The user's commands are marked

`origin: 'user'` is set by the renderer and missing on everything else. Without it, undo would take back what the
application did by itself, and autosave would store it.
