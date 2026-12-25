import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { readmeModules } from '../../tests/readme.mts'

const source = (path: string) => new URL(path, import.meta.url).pathname.replace(/^\/(?=\w:)/, '')

export default defineConfig({
  plugins: [readmeModules(source('.')), vue()],
  resolve: { alias: { '@dockista/vue': source('src/index.ts') } },
  test: {
    globals: true,
    // The runners on GitHub can be several times slower than a desktop.
    testTimeout: 30_000,
    environment: 'happy-dom',
  },
})
