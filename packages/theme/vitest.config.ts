import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    // The runners on GitHub can be several times slower than a desktop.
    testTimeout: 30_000,
    environment: 'happy-dom',
    css: true,
  },
})
