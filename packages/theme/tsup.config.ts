import { defineConfig } from 'tsup'
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { autoCss } from './src/auto-css'

export default defineConfig({
  entry: ['src/index.ts', 'src/internal.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  sourcemap: true,
  onSuccess: async () => {
    for (const file of readdirSync('src/themes')) copyFileSync(`src/themes/${file}`, `dist/${file}`)
    writeFileSync('dist/auto.css', autoCss(readFileSync('src/themes/dark.css', 'utf8'), readFileSync('src/themes/light.css', 'utf8')))
  },
})
