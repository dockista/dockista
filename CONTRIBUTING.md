# Contributing

Bug reports and pull requests are welcome. For a larger change, please open an issue first, so we
can agree on the direction before you spend time on it.

A good bug report has the package and its version, the browser, and the smallest layout that shows
the problem.

## Setup

You need Node.js 24 and pnpm 10.

```bash
pnpm install
pnpm build
```

The packages are in `packages/`. `core` has no DOM code, `dom` renders it, and
the React, Vue and Angular packages are thin layers on top. Run `pnpm build` again after changing a
package, because the others use its built files. [docs/architecture.md](docs/architecture.md) explains how it
fits together, [docs/testing.md](docs/testing.md) which kind of test to write.

To see a change in a real app, clone one of the [demos](README.md#demos) next to this repository, run
`pnpm build` here and `pnpm link ../dockista/packages/dom` there. `pnpm install --force` goes back to npm.

## Before you open a pull request

```bash
pnpm turbo build typecheck test lint
pnpm test:browser   # needs Chrome
```

The browser tests are in `tests/browser`: `<area>.page.ts` is the page, `<area>.spec.ts` the tests.
Use them for what needs real layout, mouse or keyboard events; run one with `pnpm test:browser dom`.
They load the packages from their source.

- Add a test for a bug you fix or a feature you add.
- If users will notice the change, add a line to `CHANGELOG.md` and update the README of the
  package.
- Do not add runtime dependencies.
- By contributing you agree that your work is published under the [MIT license](LICENSE).

Report security problems as described in [SECURITY.md](SECURITY.md), not in a public issue.
