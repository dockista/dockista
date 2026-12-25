import { defineConfig } from 'tsup'
import { readFileSync, writeFileSync } from 'fs'

// One stylesheet for everything: all features together are about 2 kB gzipped, less than it
// would cost every user to find out which files they need.
const styles = () =>
  [...readFileSync('src/styles.css', 'utf8').matchAll(/@import '\.\/(.+)'/g)].map(([, file]) => readFileSync(`src/${file}`, 'utf8')).join('\n')

export default defineConfig({
  entry: ['src/index.ts', 'src/internal.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  sourcemap: true,
  onSuccess: async () => {
    writeFileSync('dist/base.css', styles())
  },
})
