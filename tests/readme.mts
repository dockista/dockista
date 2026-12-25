// Runs the code of a package README in the unit tests, so that it works as written.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Vite plugin. `import('readme:App.tsx')` loads the README code block whose first line is a
 * comment with that file name. Blocks can import each other. Stylesheets are empty.
 */
export function readmeModules(packageDir: string) {
  const dir = join(packageDir, 'readme').replaceAll('\\', '/') + '/'
  const files = new Map<string, string>()
  const text = readFileSync(join(packageDir, 'README.md'), 'utf8').replaceAll('\r\n', '\n')
  for (const [, code] of text.matchAll(/^```\w+\n([\s\S]*?)^```$/gm)) {
    const name = /^(?:\/\/|<!--) (?:[\w-]+\/)*([\w-]+\.\w+)/.exec(code)?.[1]
    if (name && files.has(name)) throw new Error(`The README has two blocks for ${name}`)
    if (name) files.set(name, code)
  }
  const find = (name: string) => ['', '.ts', '.tsx'].map((ext) => name + ext).find((file) => files.has(file))

  return {
    name: 'readme-modules',
    enforce: 'pre' as const,
    resolveId(id: string, importer?: string) {
      if (id.startsWith('readme:')) return dir + id.slice('readme:'.length)
      if (id.endsWith('.css')) return '\0empty'
      const file = importer?.startsWith(dir) && id.startsWith('./') && find(id.slice(2))
      if (file) return dir + file
    },
    load(id: string) {
      if (id === '\0empty') return ''
      if (id.startsWith(dir)) return files.get(id.slice(dir.length))
    },
  }
}
