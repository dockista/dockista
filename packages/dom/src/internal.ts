// Internal entry point — NOT part of the public API and NOT covered by semver.
//
// Grid-template construction, drop-zone geometry, and the SVG icon builders. Exposed
// only so sibling dockista packages and the test suite can reach them.
export { sizesToGridTemplate, SPLITTER_SIZE } from './grid-layout'
export { calculateDropZones, findClosestZone } from './drop-zones'
export type { DropZone } from './drop-zones'
export { ICONS } from './icons'
export { changedOptions, liveOptions } from './options'
