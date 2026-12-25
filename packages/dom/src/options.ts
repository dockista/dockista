import type { DomRendererOptions } from './renderer'

// For the framework bindings, where options are props that may be new objects at any time.

const CALLBACKS = ['canClose', 'onError', 'onPopout'] as const

/** Options whose callbacks are always the latest ones. Inline functions of a component would
 * otherwise see the values of the first render forever. */
export function liveOptions(latest: () => DomRendererOptions | undefined): DomRendererOptions {
  const options = { ...latest() }
  for (const name of CALLBACKS) Object.defineProperty(options, name, { get: () => latest()?.[name], enumerable: true, configurable: true })
  return options
}

/** The options that have another value now, for `updateOptions`, or null. Without the callbacks,
 * which are live, and the features, which are fixed. */
export function changedOptions(before: DomRendererOptions = {}, after: DomRendererOptions = {}): Partial<DomRendererOptions> | null {
  const fixed: readonly string[] = [...CALLBACKS, 'features']
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])] as (keyof DomRendererOptions)[]
  const changed = names.filter((name) => !fixed.includes(name) && !isSame(before[name], after[name]))
  return changed.length > 0 ? Object.fromEntries(changed.map((name) => [name, after[name]])) : null
}

/** Also true for two inline objects with the same values, such as `strings`. */
function isSame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key as never], b[key as never]))
}
