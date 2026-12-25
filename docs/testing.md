# Testing

```bash
pnpm turbo build typecheck test lint   # everything but the browser
pnpm --filter @dockista/core test      # one package
pnpm test:browser                      # needs Chrome, about three minutes
pnpm test:browser docking -g "joins"   # one file, one test
node tests/size.mjs                    # the size of the bundles
```

## Which kind of test

| It is about | Write |
| --- | --- |
| Commands, saving, undo | a unit test in `packages/core/tests`. No DOM, milliseconds |
| Which elements exist, attributes, events | a unit test in `packages/dom/tests` with happy-dom |
| Sizes, positions, dragging, focus, iframes, windows | a browser test in `tests/browser`. happy-dom has no layout |
| The code in a README | nothing: blocks with a file name are run by `readme.test.ts` of the package |

`random-commands.test.ts` runs thousands of random commands and checks after each one what must always be true. Add
a new command there, and it is tested in combinations nobody would think of.

## Browser tests

`<area>.page.ts` puts dockista on `window`, `<area>.spec.ts` builds a layout in `page.evaluate` and uses the
mouse. The pages load the packages from their source, so no build is needed.

- Use `layout(page)` to compare a layout: `row({a*,b},{c*})` is a row of two stacks, `*` marks the open tab.
- Use `bounds(locator)` for a position, and never a fixed waiting time where `expect.poll` works.
- Fonts are wider on Linux. A test must not depend on how many tabs fit.
- An uncaught error on the page fails the test by itself.

`quality.spec.ts` holds for everything together: the accessibility rules of axe, Trusted Types and a strict policy, a
shadow root, and that a step of a splitter fits into one frame with 40 groups.

## What is not tested

Firefox, Safari, real touch devices and screen readers.
