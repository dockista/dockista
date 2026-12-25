import { defineConfig } from 'vitest/config'
import { readmeModules } from '../../tests/readme.mts'

const source = (path: string) => new URL(path, import.meta.url).pathname.replace(/^\/(?=\w:)/, '')

export default defineConfig({
  plugins: [readmeModules(source('.'))],
  resolve: { alias: { '@dockista/angular': source('src/index.ts') } },
  test: {
    globals: true,
    // The runners on GitHub can be several times slower than a desktop.
    testTimeout: 30_000,
    environment: 'happy-dom',
    // zone.js + Angular JIT are loaded here only, keeping them out of other packages' runs.
    setupFiles: ['./tests/setup.ts'],
  },
})
