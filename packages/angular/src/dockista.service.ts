import type { LayoutEngine, LayoutConfig, LayoutState, PanelNode, LayoutCommand } from '@dockista/core'
import type { DomRenderer, DomRendererOptions, PanelApi } from '@dockista/dom'
import { createLayoutEngine } from '@dockista/core'
import { createDomRenderer } from '@dockista/dom'
import { changedOptions, liveOptions } from '@dockista/dom/internal'
import { connectHost } from './components'
import type { ComponentHost } from './components'
import {
  Injectable,
  Injector,
  NgZone,
  ApplicationRef,
  EnvironmentInjector,
  ErrorHandler,
  createComponent,
  inject,
  reflectComponentType,
  signal,
  type ComponentRef,
  type Signal,
  type Type,
} from '@angular/core'

/** What initialize() uses instead of creating its own. */
export interface DockistaSetup {
  options?: DomRendererOptions
  engine?: LayoutEngine
  renderer?: DomRenderer
}

const NOT_INITIALIZED = 'DockistaService is not initialized — is it used outside a <dockista> component?'

const inputsOf = (node: PanelNode) => ({ state: node.panelState, title: node.title, id: node.id })

@Injectable()
export class DockistaService implements ComponentHost {
  private readonly environmentInjector = inject(EnvironmentInjector)
  // The one of <dockista>. Panels get it as their parent, so they can inject this service and
  // everything that the component around <dockista> provides.
  private readonly injector = inject(Injector)
  private readonly appRef = inject(ApplicationRef)
  private readonly ngZone = inject(NgZone)
  private readonly errorHandler = inject(ErrorHandler)

  private _engine: LayoutEngine | null = null
  private _renderer: DomRenderer | null = null
  private options: DomRendererOptions | undefined
  private ownsRenderer = false
  // Undoes initialize(). Null before it, and after destroy().
  private release: (() => void) | null = null
  private destroyed = false
  private readonly panelRegistry = new Map<string, Type<unknown>>()
  // Live Angular components, keyed by panel id (node identity — sacred).
  private readonly panelRefs = new Map<string, ComponentRef<unknown>>()
  private readonly _state = signal<LayoutState | null>(null)

  /** The current layout as a signal, null before initialize(). It changes with every step of a
   * splitter drag, so select what a template needs with `computed()`. */
  readonly state: Signal<LayoutState | null> = this._state.asReadonly()

  /** Register the component that renders every panel of `panelType`. Registering after
   * initialize() is fine — already-mounted panels of that type are filled immediately. */
  registerPanel(panelType: string, component: Type<unknown>): void {
    this.panelRegistry.set(panelType, component)
    this._renderer?.registerPanel(panelType, (el, node, api) => this.mountPanel(el, node, api))
  }

  /** The layout engine. Throws before initialize() or after destroy() — the same
   * contract as the React and Vue bridges, so callers are not forced to null-check
   * something that is non-null for the entire life of a mounted <dockista>. */
  get engine(): LayoutEngine {
    if (!this._engine) throw new Error(NOT_INITIALIZED)
    return this._engine
  }

  get renderer(): DomRenderer {
    if (!this._renderer) throw new Error(NOT_INITIALIZED)
    return this._renderer
  }

  /** Whether initialize() has run and destroy() has not. */
  get isInitialized(): boolean {
    return this._engine !== null
  }

  getRegisteredPanel(panelType: string): Type<unknown> | undefined {
    return this.panelRegistry.get(panelType)
  }

  /** The live ComponentRef for a mounted panel, or undefined. */
  getComponentRef(id: string): ComponentRef<unknown> | undefined {
    return this.panelRefs.get(id)
  }

  /** Creates the engine and renderer and mounts into `container`, unless that is null.
   * Uncontrolled: `defaultLayout` is applied here, once. Calling initialize again (after
   * destroy()) starts a fresh engine from that new layout — it does not reactively reload an
   * existing one. To change the layout of a live engine, dispatch `loadLayout`. */
  initialize(container: HTMLElement | null, defaultLayout: LayoutConfig, setup: DockistaSetup = {}): void {
    this.options = setup.options
    this.ownsRenderer = !setup.renderer
    const engine = setup.engine ?? createLayoutEngine(defaultLayout)
    const renderer = setup.renderer ?? createDomRenderer(liveOptions(() => ({ ...this.options, onError: this.onError })))
    this._engine = engine
    this._renderer = renderer
    this.destroyed = false
    this._state.set(engine.getState())
    const unsubscribe = engine.subscribe((state) => this._state.set(state))

    // Register a factory per already-known panelType. Each creates/updates/destroys the
    // real Angular component, re-entering the Angular zone so those schedule change
    // detection — while the renderer's render loop runs OUTSIDE the zone. That keeps a drag's
    // pointermove torrent from triggering a change-detection cycle per event.
    for (const panelType of this.panelRegistry.keys()) {
      renderer.registerPanel(panelType, (el, node, api) => this.mountPanel(el, node, api))
    }

    if (container) {
      // Also for later renders: after a command from a click handler they would run inside the
      // zone, and so would every listener of the elements they create.
      const outside: LayoutEngine = {
        ...engine,
        subscribe: (listener) =>
          engine.subscribe((state, commands) => this.ngZone.runOutsideAngular(() => listener(state, commands))),
      }
      connectHost(outside, this)
      this.ngZone.runOutsideAngular(() => renderer.mount(container, outside))
    } else {
      connectHost(engine, this)
    }

    this.release = () => {
      unsubscribe()
      if (container) renderer.unmount()
      if (!setup.engine) engine.destroy()
    }
  }

  /** Changes options of the renderer while the layout is open. `features` are fixed. */
  updateOptions(options: DomRendererOptions | undefined): void {
    const changed = changedOptions(this.options, options)
    this.options = options
    if (changed && this.ownsRenderer) this.ngZone.runOutsideAngular(() => this._renderer?.updateOptions(changed))
  }

  private readonly onError: NonNullable<DomRendererOptions['onError']> = (panelId, error) => {
    if (this.options?.onError) this.options.onError(panelId, error)
    else this.errorHandler.handleError(error)
  }

  /** Used by tabComponents, headerComponents and emptyComponent. */
  attach(id: string, el: HTMLElement, component: Type<unknown>, first: Record<string, unknown>) {
    return this.ngZone.run(() => {
      let ref: ComponentRef<unknown> | null = null
      const guard = (run: () => void): void => {
        try {
          run()
        } catch (error) {
          destroy()
          this.onError(id, error)
        }
      }
      const destroy = (): void => {
        if (!ref) return
        this.appRef.detachView(ref.hostView)
        ref.destroy()
        ref = null
      }
      guard(() => {
        ref = createComponent(component, { environmentInjector: this.environmentInjector, elementInjector: this.injector, hostElement: el })
        this.applyInputs(ref, first)
        this.appRef.attachView(ref.hostView)
      })
      return {
        update: (inputs: Record<string, unknown>) => this.ngZone.run(() => guard(() => { if (ref) this.applyInputs(ref, inputs) })),
        destroy: () => this.ngZone.run(destroy),
      }
    })
  }

  private mountPanel(el: HTMLElement, node: PanelNode, api: PanelApi) {
    let current = node
    const show = () => this.ngZone.run(() => this.instantiate(el, current, api, show))
    show()
    return {
      update: (next: PanelNode) => {
        current = next
        this.ngZone.run(() => this.update(el, next, show))
      },
      dispose: () => this.ngZone.run(() => this.teardown(node.id)),
    }
  }

  private instantiate(el: HTMLElement, node: PanelNode, api: PanelApi, retry: () => void): void {
    const cls = this.panelRegistry.get(node.panelType)
    if (!cls) return
    try {
      const ref = createComponent(cls, {
        environmentInjector: this.environmentInjector,
        elementInjector: this.injector,
        hostElement: el,
      })
      this.panelRefs.set(node.id, ref)
      // Angular replaces the class attribute if the component sets a class on its host.
      el.classList.add('dk-content')
      this.applyInputs(ref, { ...inputsOf(node), api })
      this.appRef.attachView(ref.hostView)
    } catch (error) {
      this.fail(el, node.id, error, retry)
    }
  }

  private update(el: HTMLElement, node: PanelNode, retry: () => void): void {
    // Reactive re-feed on panelState/title change; the renderer keeps the same
    // element/id, so we keep the same ComponentRef and just push new inputs.
    const ref = this.panelRefs.get(node.id)
    if (!ref) return
    try {
      this.applyInputs(ref, inputsOf(node))
    } catch (error) {
      this.fail(el, node.id, error, retry)
    }
  }

  private teardown(id: string): void {
    const ref = this.panelRefs.get(id)
    if (!ref) return
    this.panelRefs.delete(id)
    this.appRef.detachView(ref.hostView)
    ref.destroy()
  }

  /** Replaces a panel that throws. Left in place, it would stop the change detection of every
   * panel after it. */
  private fail(el: HTMLElement, id: string, error: unknown, retry: () => void): void {
    // Angular removes the host element together with the component. It is the renderer's.
    const { parentNode, nextSibling } = el
    this.teardown(id)
    parentNode?.insertBefore(el, nextSibling)

    const message = document.createElement('div')
    message.setAttribute('role', 'alert')
    message.style.padding = '12px'
    const text = document.createElement('p')
    text.textContent = 'This panel could not be shown.'
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = 'Try again'
    button.addEventListener('click', retry)
    message.append(text, button)
    el.classList.add('dk-content')
    el.replaceChildren(message)

    this.onError(id, error)
  }

  private applyInputs(ref: ComponentRef<unknown>, values: Record<string, unknown>): void {
    // Angular logs an error for an input that the component does not have.
    const inputs = reflectComponentType(ref.componentType)!.inputs
    for (const [name, value] of Object.entries(values)) {
      if (inputs.some((input) => input.templateName === name)) ref.setInput(name, value)
    }
    // Here instead of with the next change detection of the application: an error there would
    // keep all later panels from being updated.
    ref.changeDetectorRef.detectChanges()
  }

  /** Runs a layout command. Throws before initialize(), like `engine`. Does nothing after
   * destroy(), when a timer or socket may still be running. */
  dispatch(command: LayoutCommand): void {
    if (!this.destroyed) this.engine.dispatch(command)
  }

  destroy(): void {
    // Destroy every live component (detach its view first so change detection stops),
    // then drop the renderer and clear ALL registrations so nothing leaks across
    // a destroy/re-initialize cycle.
    for (const id of [...this.panelRefs.keys()]) this.teardown(id)
    this.release?.()
    this.release = null
    this.destroyed = true
    this.panelRegistry.clear()
    this._engine = null
    this._renderer = null
    this._state.set(null)
  }
}
