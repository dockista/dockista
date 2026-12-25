import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  external: ['react', 'react-dom', '@dockista/core', '@dockista/dom'],
  // Lets a React Server Component import the package. esbuild drops the directive when it is
  // written in a source file.
  banner: { js: '"use client";' },
  esbuildOptions(options) {
    options.jsx = 'automatic'
  },
})
