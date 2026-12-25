// Ambient typing for Vite's built-in `?raw` import suffix (vitest runs on Vite,
// which natively supports this — no plugin/config needed). Scoped to tests/ only,
// so it doesn't leak into the published src/ typings.
declare module '*.css?raw' {
  const content: string
  export default content
}
