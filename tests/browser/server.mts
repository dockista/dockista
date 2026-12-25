// Serves /dom, /popout, /react, /vue and /angular for the browser tests. Each path is an empty
// page that loads <name>.page.ts(x). The packages come from their source, so no build is needed.
// Also starts the browser.
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { chromium } from '@playwright/test'
import { createViteServer } from 'vitest/node'

const root = import.meta.dirname
const packages = join(root, '../../packages')
const source = (name: string, file = 'index.ts') => join(packages, name, 'src', file)

const html = (script: string) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>dockista browser test</title>
    <style>html, body, #app { height: 100%; margin: 0 }</style>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/${script}"></script>
  </body>
</html>`

type Plugin = NonNullable<NonNullable<Parameters<typeof createViteServer>[0]>['plugins']>[number]

const pages: Plugin = {
  name: 'dockista-test-pages',
  // react, vue and @angular/* are installed in the package that needs them, not here.
  resolveId(id, importer) {
    const area = importer && /([a-z]+)\.page\.tsx?$/.exec(importer.split('?')[0])?.[1]
    if (area && /^[@a-z]/.test(id)) return this.resolve(id, source(area), { skipSelf: true })
  },
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      const path = (req.url ?? '/').split('?')[0]
      const script = ['ts', 'tsx'].map((ext) => `${path.slice(1)}.page.${ext}`).find((f) => existsSync(join(root, f)))
      if (!script) return next()
      res.setHeader('content-type', 'text/html')
      res.end(await server.transformIndexHtml(path, html(script)))
    })
  },
}

/** A port nobody uses, neither on 127.0.0.1 nor on ::1. Vite takes 0 for its default port, and
 * under "localhost" another project may answer there. */
const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject).listen(0, () => {
    const { port } = probe.address() as AddressInfo
    probe.close(() => resolve(port))
  })
})

export default async function globalSetup(): Promise<() => Promise<void>> {
  // A cache of its own, so that two runs at the same time do not get in each other's way.
  const cacheDir = mkdtempSync(join(tmpdir(), 'dockista-browser-'))
  const server = await createViteServer({
    configFile: false,
    root,
    cacheDir,
    appType: 'custom',
    logLevel: 'warn',
    plugins: [pages],
    // Vue warns on every page when these are not set.
    define: {
      __VUE_OPTIONS_API__: 'true',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
    },
    resolve: {
      alias: [
        { find: '@dockista/dom/base.css', replacement: source('dom', 'styles.css') },
        { find: /^@dockista\/theme\/(.+\.css)$/, replacement: source('theme', 'themes/$1') },
        { find: /^@dockista\/([a-z]+)\/internal$/, replacement: source('$1', 'internal.ts') },
        { find: /^@dockista\/([a-z]+)$/, replacement: source('$1') },
      ],
    },
    // Scanned up front. A dependency found later would reload the page in the middle of a test.
    optimizeDeps: { entries: ['*.page.{ts,tsx}'] },
    // No reload when a file is saved during a run.
    server: { host: '127.0.0.1', port: await freePort(), strictPort: true, hmr: false, watch: null, fs: { strict: false } },
  })
  await server.listen()
  process.env.DOCKISTA_TEST_URL = server.resolvedUrls!.local[0]

  // The installed Chrome, so there is nothing to download. One for all workers: several that
  // close at the same time can take a minute on Windows.
  const browser = await chromium.launchServer({ channel: 'chrome' })
  process.env.DOCKISTA_TEST_BROWSER = browser.wsEndpoint()

  return async () => {
    // Ends Chrome with all its processes at once.
    const gone = browser.kill()
    await server.close()
    rmSync(cacheDir, { recursive: true, force: true })
    // Until Windows has cleared it away and its profile folder is deleted. On a busy machine that
    // can take minutes, and nothing here needs it.
    await Promise.race([gone, setTimeout(10_000, undefined, { ref: false })])
  }
}
