import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'happy-dom',
    include: ['packages/*/tests/**/*.test.{ts,tsx}'],
  },
  esbuild: {
    jsx: 'automatic',
  },
})
