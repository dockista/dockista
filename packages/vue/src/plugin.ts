import type { App, Component } from 'vue'

// Injection keys are internal wiring between the plugin, <Dockista>, and useDockista(). They
// are not exported from the package barrel.
export const DOCKISTA_ENGINE_KEY = Symbol('dk-engine')
export const DOCKISTA_RENDERER_KEY = Symbol('dk-renderer')
export const DOCKISTA_REGISTRY_KEY = Symbol('dk-registry')
export const DOCKISTA_STATE_KEY = Symbol('dk-state')
export const DOCKISTA_PANEL_KEY = Symbol('dk-panel')

export interface DockistaPluginOptions {
  /** Map of panelType -> Vue component. */
  panels?: Record<string, Component>
}

export function createDockistaPlugin(options: DockistaPluginOptions = {}) {
  return {
    install(app: App) {
      const registry = new Map<string, Component>()

      if (options.panels) {
        for (const [panelType, component] of Object.entries(options.panels)) {
          registry.set(panelType, component)
        }
      }

      app.provide(DOCKISTA_REGISTRY_KEY, registry)
    },
  }
}
