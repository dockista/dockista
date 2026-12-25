import type { LayoutEngine, Unsubscribe } from './types'
import { repairLayout, serialize } from './serialization'
import type { SerializeOptions } from './serialization'

/** `localStorage` and `sessionStorage` fit. */
export interface LayoutStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface LayoutStoreOptions extends SerializeOptions {
  storage: LayoutStorage
  /** Everything is kept under this one key. Default 'dockista'. */
  key?: string
  /** Storage is full or blocked, or a saved layout was damaged. Default: console.warn. */
  onProblem?: (problem: unknown) => void
}

export interface LayoutStore {
  names(): string[]
  /** Saves the current layout under a name the user gave it. False if storage refused it. */
  save(name: string): boolean
  /** False if there is no such layout. A damaged one is loaded as far as it can be rescued. */
  load(name: string): boolean
  remove(name: string): void
  /** Keeps the current layout saved from now on, so `restore` finds it after a reload. */
  autosave(delayMs?: number): Unsubscribe
  /** Loads what `autosave` saved last. False if there is nothing. */
  restore(): boolean
}

interface Saved {
  current?: unknown
  named: Map<string, unknown>
}

/** Named layouts and autosave on top of `serialize` and `loadLayout`. */
export function createLayoutStore(engine: LayoutEngine, options: LayoutStoreOptions): LayoutStore {
  const { storage, key = 'dockista' } = options
  const report = options.onProblem ?? ((problem) => console.warn('[dockista] saved layouts:', problem))

  // Read again every time: another tab of the same app may have written in between.
  function read(): Saved {
    try {
      const saved = JSON.parse(storage.getItem(key) ?? '{}') as { current?: unknown; named?: Record<string, unknown> } | null
      return { current: saved?.current, named: new Map(Object.entries(saved?.named ?? {})) }
    } catch (err) {
      report(err)
      return { named: new Map() }
    }
  }

  function write(saved: Saved): boolean {
    try {
      storage.setItem(key, JSON.stringify({ current: saved.current, named: Object.fromEntries(saved.named) }))
      return true
    } catch (err) {
      report(err)
      return false
    }
  }

  function apply(layout: unknown): boolean {
    if (!layout) return false
    const { config, problems } = repairLayout(layout)
    if (problems.length > 0) report(problems)
    // Nothing usable in it: the layout on the screen is better than an empty one.
    if (problems.length > 0 && !config.root && !config.floating && !config.edges) return false
    engine.dispatch({ type: 'loadLayout', config })
    return true
  }

  return {
    names: () => [...read().named.keys()],
    save(name) {
      const saved = read()
      saved.named.set(name, serialize(engine.getState(), options))
      return write(saved)
    },
    load: (name) => apply(read().named.get(name)),
    remove(name) {
      const saved = read()
      if (saved.named.delete(name)) write(saved)
    },
    autosave(delayMs = 500) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const saveNow = (): void => {
        if (timer === undefined) return
        clearTimeout(timer)
        timer = undefined
        write({ ...read(), current: serialize(engine.getState(), options) })
      }
      const unsubscribe = engine.subscribe(() => {
        // Not restarted by later changes: under constant updates it would never fire.
        timer ??= setTimeout(saveNow, delayMs)
      })
      const onLeave = (): void => {
        engine.flush()
        saveNow()
      }
      const page = typeof window === 'undefined' ? undefined : window
      page?.addEventListener('pagehide', onLeave)
      return () => {
        onLeave()
        unsubscribe()
        page?.removeEventListener('pagehide', onLeave)
      }
    },
    restore: () => apply(read().current),
  }
}
