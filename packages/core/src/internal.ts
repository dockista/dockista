// Internal entry point — NOT part of the public API and NOT covered by semver.
//
// These are tree-walking primitives that @dockista/dom and @dockista/popout need across the
// package boundary. Applications should use the equivalents on the engine
// (engine.findNode / engine.getParent / engine.getPath) instead; those handle a null
// root and don't require passing the tree around.
export { findNode, isClosable, getParent, getPath, collectIds, generateId, mapNode, removeNode, heirOf, isHidden, limitsOf, splittersShown } from './tree'
export { enforceInvariants } from './invariants'
export { edgeOf, findIn, parentIn, rootsOf, stacksOf } from './surfaces'
