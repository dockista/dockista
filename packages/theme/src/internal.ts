// Internal entry point — NOT part of the public API and NOT covered by semver.
//
// The token <-> CSS-custom-property lookup tables. Applications should go through
// ThemeManager, which owns applying and reading tokens.
export { TOKEN_TO_CSS, CSS_TO_TOKEN } from './tokens'
