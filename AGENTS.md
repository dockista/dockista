# For AI agents

dockista is a docking layout library: dockable tabs, splitters, floating windows, edge areas and pop-out windows for web
apps. TypeScript, no runtime dependencies, seven packages in a pnpm workspace.

## Commands

```bash
pnpm install
pnpm turbo build typecheck test lint   # run before you say it is done
pnpm --filter @dockista/dom test       # one package, or: pnpm --filter @dockista/dom exec vitest run tests/edges.test.ts
pnpm test:browser docking              # real Chrome; one file, or all without a name
node tests/size.mjs                    # bundle sizes against tests/size-limits.json
bash .github/check-comments.sh
```

Packages use each other's `dist`. After a change in `core`, build it before you test `dom`:
`pnpm --filter @dockista/core build`. The browser tests load the source instead.

## Map

| Path | What |
| --- | --- |
| `packages/core/src` | the layout as an immutable tree: `types.ts` (read first), `commands.ts`, `serialization.ts`, `history.ts` |
| `packages/dom/src` | the renderer: `renderer.ts`, `drag-system.ts`, `feature.ts`, and one file per optional feature |
| `packages/popout/src` | windows: `popout-manager.ts` (main window), `child-window.ts`, `channel.ts` |
| `packages/{react,vue,angular}/src` | thin bindings |
| `packages/theme/src` | CSS variables |
| `tests/browser` | Playwright |
| `docs` | [architecture](docs/architecture.md), [writing a feature](docs/extending.md), [decisions](docs/decisions.md), [testing](docs/testing.md) |

## Rules

- **No runtime dependencies**, in no package.
- `core` does not touch the DOM. `dom` knows no framework.
- Every change of the layout is a command. Never change a state or a node in place.
- A new field in a layout needs: `types.ts`, a check in `serialization.ts`, a test, and the README of core.
- Something optional is a feature in a file of its own, exported from `packages/dom/src/index.ts`. It must not grow the
  base bundle.
- No `innerHTML` and no `<style>` elements: dockista runs with Trusted Types and a strict Content Security Policy.
- Whatever works with the mouse also works with the keyboard, and from right to left.
- Panels are never created anew by a move, and an error of the application never stops the layout.
- Public names are an API. `@dockista/*/internal` is not.
- Write the code yourself. Do not copy it from other docking libraries.

## Style

- The smallest change that solves the problem. No options nobody asked for.
- Comments say why, in plain English, and only where it is not obvious. No ticket numbers.
- A bug gets a test that fails without the fix.
- What users notice goes into `CHANGELOG.md` and the README of the package, in the same commit.

## Traps

- happy-dom has no layout: all sizes are 0. Test sizes and dragging in `tests/browser`.
- Listeners run in the next frame. In a test, call `engine.flush()`.
- `forUser` in `renderer.ts` wraps the engine. In a feature, `context.engine` is not the object the application has;
  that one is `context.appEngine`.
- A context with `transform` changes what `getBoundingClientRect` returns. Use `scaleOf` from `geometry.ts`.
- Do not publish, tag or push without being told to.

## Using dockista in an app

Start with the README of the binding, and copy `src/shell/shell.ts` from a
[demo](README.md#demos): it wires engine, windows, workspaces, theme and undo.
