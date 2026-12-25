// Fails when a bundle gets larger than promised in the README. Bundles the sources the way an
// app would, so it also notices when a feature that is not imported ends up in the bundle.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const root = join(import.meta.dirname, '..')
// tsup brings it along.
const esbuild = createRequire(createRequire(import.meta.url).resolve('tsup'))('esbuild')
const kB = (bytes) => Math.round(bytes / 100) / 10

async function bundle(contents) {
  const { outputFiles } = await esbuild.build({
    stdin: { contents, resolveDir: root },
    bundle: true, minify: true, write: false, format: 'esm', target: 'es2022',
    alias: {
      '@dockista/core/internal': join(root, 'packages/core/src/internal.ts'),
      '@dockista/core': join(root, 'packages/core/src/index.ts'),
      '@dockista/dom': join(root, 'packages/dom/src/index.ts'),
    },
  })
  return gzipSync(outputFiles[0].contents).length
}
async function css() {
  const { outputFiles } = await esbuild.build({ entryPoints: [join(root, 'packages/dom/src/styles.css')], bundle: true, minify: true, write: false })
  return gzipSync(outputFiles[0].contents).length
}

const LIMITS = JSON.parse(readFileSync(join(import.meta.dirname, 'size-limits.json'), 'utf8'))
const sizes = {
  base: await bundle("export { createLayoutEngine } from '@dockista/core'; export { createDomRenderer } from '@dockista/dom'"),
  everything: await bundle("export * from '@dockista/core'; export * from '@dockista/dom'"),
  css: await css(),
}
let failed = false
for (const [name, bytes] of Object.entries(sizes)) {
  const tooLarge = bytes > LIMITS[name] * 1000
  failed ||= tooLarge
  console.log(`${name.padEnd(12)} ${String(kB(bytes)).padStart(5)} kB gzip, limit ${LIMITS[name]} kB${tooLarge ? '  TOO LARGE' : ''}`)
}
process.exitCode = failed ? 1 : 0
