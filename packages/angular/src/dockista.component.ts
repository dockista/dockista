import {
  Component,
  EventEmitter,
  Input,
  NgZone,
  Output,
  ElementRef,
  ViewChild,
  inject,
  type AfterViewInit,
  type OnDestroy,
  type Type,
} from '@angular/core'
import type { LayoutConfig, LayoutEngine, LayoutState } from '@dockista/core'
import type { DomRenderer, DomRendererOptions } from '@dockista/dom'
import { DockistaService } from './dockista.service'

/**
 * Host component for a dockista tree. Renders the container the DOM renderer mounts
 * into and drives the service lifecycle. Provides its own DockistaService, so each
 * `<dockista>` owns an isolated engine/renderer.
 */
@Component({
  selector: 'dockista',
  standalone: true,
  template: '<div #container class="dk-host" style="width: 100%; height: 100%"></div>',
  providers: [DockistaService],
})
export class DockistaComponent implements AfterViewInit, OnDestroy {
  /** The layout the engine starts from. Uncontrolled: read once, in ngAfterViewInit,
   * when the service's engine is created. Changing `defaultLayout` on a later
   * change-detection pass does NOT reload the layout. To change it after init, inject
   * DockistaService and dispatch `loadLayout`. */
  @Input() defaultLayout: LayoutConfig = {}

  /** Map of panelType -> Angular component with the inputs `state`, `title`, `id` and `api`, all
   * optional. Types that are added later fill the panels that are waiting for them. */
  @Input() set panels(panels: Record<string, Type<unknown>>) {
    for (const [panelType, component] of Object.entries(panels)) this.service.registerPanel(panelType, component)
  }

  /** Options for the DOM renderer. `features` are read once, everything else may change.
   * `onError` is also called for errors in your panels. Without it they go to Angular's
   * ErrorHandler. */
  @Input() set options(options: DomRendererOptions | undefined) {
    this.currentOptions = options
    if (this.service.isInitialized) this.service.updateOptions(options)
  }
  private currentOptions?: DomRendererOptions

  /** After every change of the layout, for example to save it with `serialize`. */
  @Output() readonly layoutChange = new EventEmitter<LayoutState>()
  private stopListening?: () => void

  /** An engine of your own instead of `defaultLayout`, to use it outside of the layout. Read
   * once. You destroy it, not this component. */
  @Input() engine?: LayoutEngine

  /** A renderer of your own, for example the one from `createPopout`. Read once. `options`
   * then only provides `onError` for the panels. */
  @Input() renderer?: DomRenderer

  /** Whether to show the layout here. False if something else mounts `renderer`, as
   * `initPopoutChild` does. This component then only renders the panels into it. */
  @Input() mount = true

  @ViewChild('container', { static: true })
  private containerRef!: ElementRef<HTMLElement>

  private readonly zone = inject(NgZone)
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement

  /**
   * This instance's service. Public because `<dockista>` provides its own, so a host with
   * more than one layout on the page cannot reach the right one by injecting from the
   * root — it has to go through the component (`@ViewChild(DockistaComponent)`).
   */
  readonly service = inject(DockistaService)

  ngAfterViewInit(): void {
    // Angular calls this on the server too. The layout appears once the page runs.
    if (typeof document === 'undefined') return
    if (!this.mount) this.host.style.display = 'none'
    this.service.initialize(this.mount ? this.containerRef.nativeElement : null, this.defaultLayout, {
      options: this.currentOptions,
      engine: this.engine,
      renderer: this.renderer,
    })
    this.stopListening = this.service.engine.subscribe((state) => {
      // Each step of a splitter drag gets here. Without a listener it must not cost a change
      // detection.
      if (this.layoutChange.observed) this.zone.run(() => this.layoutChange.emit(state))
    })
  }

  ngOnDestroy(): void {
    this.stopListening?.()
    this.service.destroy()
  }
}
