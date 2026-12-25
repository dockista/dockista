# Writing a feature

A feature is a function. It gets a context and returns what it wants to take part in. This one adds a button
to every header that keeps other panels from being dropped there:

```ts
import type { RendererFeature } from '@dockista/dom'

export function lockButton(): RendererFeature {
  return ({ engine, text }) => ({
    // Called with every new layout. This feature draws nothing itself.
    update() {},
    controls: (stack) => [{
      name: 'lock',
      label: stack.locked ? text('unlock', 'Unlock') : text('lock', 'Lock'),
      icon: () => lockIcon(),
      pressed: Boolean(stack.locked),
      run: () => engine.dispatch({
        type: 'updateStack', nodeId: stack.id, patch: { locked: stack.locked ? undefined : true },
      }),
    }],
    destroy() {},
  })
}

function lockIcon(): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', '14')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', 'M4 7h8v6H4zM6 7V5a2 2 0 014 0v2')
  svg.append(path)
  return svg
}
```

```ts
createDomRenderer({ features: [lockButton()] })
```

The lock is a property of the stack, so it is saved, can be undone and goes along into another window without
another line.

## What the hooks are for

| Hook | Called | Returns |
| --- | --- | --- |
| `update(state)` | after every change of the layout | |
| `controls(stack)` | when a header is drawn | buttons |
| `tabs(stack, strip, tabs)` | when the tabs of a stack were drawn | |
| `canDrag(drag)` | when a drag starts | `false` forbids it |
| `drop(drag)` | in every frame of a drag | a place, `null` for "not here", `undefined` for "not mine" |
| `adjustDrop(target, drag)` | when a drop goes to one of the usual places | another place, or `null` |
| `dragOver(target, drag)` | in every frame of a drag | another box to highlight |
| `dragEnd()` | after every drag | |
| `destroy()` | when the renderer is unmounted | |

The types with all details are in [`feature.ts`](../packages/dom/src/feature.ts).

## Rules that save time

- Change the layout only with `context.engine.dispatch`. It marks the command as done by the user, for undo and
  autosave. `context.appEngine` is for what your code does by itself.
- Put your elements into `context.root`, so that the theme applies and a shadow root works.
- Create elements with `createElement`, never from HTML. dockista runs with Trusted Types.
- `drop`, `dragOver` and `tabs` run often. Read sizes first, then write.
- For `drop`, the order of the list decides: the first feature with an answer wins.
- Remove everything in `destroy`, also listeners on the document.

For something without a place in the layout, such as a rule that a certain panel must not be closed, you do
not need a feature. Use `engine.intercept`, `canClose` or `dropRules()`.
