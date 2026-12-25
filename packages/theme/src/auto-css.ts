/** The content of auto.css: the light theme, and the dark one if the system is set to that.
 * Made by the build from the two files, so that nobody has to keep a third copy of the values. */
export function autoCss(dark: string, light: string): string {
  const rule = (css: string): string =>
    `.dk-root,\n.dk-root.dk-theme-auto ${css.slice(css.indexOf('{'), css.lastIndexOf('}') + 1)}\n`
  return `/* Light or dark, as the system is set. Import it in place of dark.css. */\n${rule(light)}@media (prefers-color-scheme: dark) {\n${rule(dark)}}\n`
}
