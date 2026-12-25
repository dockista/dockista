import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApplicationRef, ChangeDetectorRef, Component, ErrorHandler, Injectable, Input, NgZone, ViewChild, computed, inject, provideZoneChangeDetection } from '@angular/core'
import type { Type } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import type { ComponentFixture } from '@angular/core/testing'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutCommand, LayoutConfig, LayoutEngine, RowNode } from '@dockista/core'
import { createDomRenderer } from '@dockista/dom'
import type { DomRenderer, DomRendererOptions } from '@dockista/dom'
import { DockistaComponent, DockistaService } from '../src'

const panel = (id: string, panelType = 'text', panelState: unknown = {}) =>
  ({ type: 'panel', id, panelType, title: `Title ${id}`, panelState }) as const

const layout = (...panels: ReturnType<typeof panel>[]): LayoutConfig => ({
  root: { type: 'row', id: 'row', children: panels.map((p) => ({ type: 'stack', id: `s-${p.id}`, children: [p] })) },
})

@Component({ selector: 'text-panel', standalone: true, template: 'Text {{ id }}' })
class TextPanel {
  @Input() id = ''
}

/** Has no inputs. */
@Component({ selector: 'plain-panel', standalone: true, template: 'Plain' })
class PlainPanel {}

@Component({ selector: 'strict-panel', standalone: true, template: '{{ value }}' })
class StrictPanel {
  @Input() state: { bad?: boolean } = {}
  get value(): string {
    if (this.state.bad) throw new Error('no price')
    return 'Fine'
  }
}

@Injectable()
class DeskService {
  readonly name = 'desk of the host'
}

@Component({ selector: 'injecting-panel', standalone: true, template: '{{ desk.name }}, {{ count() }} panels' })
class InjectingPanel {
  readonly desk = inject(DeskService)
  readonly state = inject(DockistaService).state
  readonly count = computed(() => (this.state()?.root as RowNode).children.length)
}

@Component({
  selector: 'test-host',
  standalone: true,
  imports: [DockistaComponent],
  providers: [DeskService],
  template: `
    @if (show) {
      <dockista
        [defaultLayout]="layout" [panels]="panels" [options]="options"
        [engine]="engine" [renderer]="renderer" [mount]="mount"
      />
    }
  `,
})
class Host {
  @ViewChild(DockistaComponent) dockista!: DockistaComponent
  show = true
  layout: LayoutConfig = {}
  panels: Record<string, Type<unknown>> = {
    text: TextPanel, plain: PlainPanel, strict: StrictPanel, injecting: InjectingPanel,
  }
  options?: DomRendererOptions
  engine?: LayoutEngine
  renderer?: DomRenderer
  mount = true
}

let fixture: ComponentFixture<Host>
let element: HTMLElement
let log: ReturnType<typeof vi.spyOn>
const handleError = vi.fn()

function show(setup: Partial<Host>): Host {
  fixture = TestBed.createComponent(Host)
  Object.assign(fixture.componentInstance, setup)
  fixture.detectChanges()
  element = fixture.nativeElement
  return fixture.componentInstance
}

/** After a change to a field of the host. */
function update(): void {
  fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
  fixture.detectChanges()
}

function change(engine: LayoutEngine, command: LayoutCommand): void {
  engine.dispatch(command)
  engine.flush()
}

const content = (id: string) => element.querySelector<HTMLElement>(`[data-panel-id="${id}"]`)!

beforeEach(() => {
  handleError.mockClear()
  log = vi.spyOn(console, 'error').mockImplementation(() => {})
  TestBed.configureTestingModule({
    providers: [provideZoneChangeDetection(), { provide: ErrorHandler, useValue: { handleError } }],
  })
})
afterEach(() => {
  fixture.destroy()
  TestBed.resetTestingModule()
  log.mockRestore()
})

describe('panels', () => {
  it('come from an input, also when <dockista> is created again and for types added later', () => {
    const host = show({ layout: layout(panel('a'), panel('b', 'late')) })
    expect(content('a').textContent).toBe('Text a')
    host.panels = { ...host.panels, late: PlainPanel }
    update()
    expect(content('b').textContent).toBe('Plain')

    host.show = false
    update()
    expect(element.textContent).not.toContain('Text a')
    host.show = true
    update()
    expect(content('a').textContent).toBe('Text a')
  })

  it('can inject the service of their layout and what the host provides', () => {
    show({ layout: layout(panel('a', 'injecting'), panel('b')) })
    expect(content('a').textContent).toBe('desk of the host, 2 panels')
  })

  it('need not declare inputs', () => {
    show({ layout: layout(panel('a', 'plain')) })
    expect(content('a').textContent).toBe('Plain')
    expect(log).not.toHaveBeenCalled()
  })

  it('keep the class of the renderer when they set one on their host', () => {
    @Component({ selector: 'flex-panel', standalone: true, template: '', host: { class: 'flex' } })
    class FlexPanel {}
    show({ layout: layout(panel('a', 'flex')), panels: { flex: FlexPanel } })
    expect([...content('a').classList].sort()).toEqual(['dk-content', 'flex'])
  })
})

describe('errors in a panel', () => {
  it('replace only that panel, which can be tried again', () => {
    const engine = createLayoutEngine(layout(panel('a', 'strict', { bad: true }), panel('b')))
    show({ engine })
    expect(content('a').querySelector('[role=alert]')).toBeTruthy()
    expect(content('a').parentElement!.dataset['nodeId']).toBe('s-a')
    expect(content('b').textContent).toBe('Text b')
    expect(handleError).toHaveBeenCalledExactlyOnceWith(new Error('no price'))

    change(engine, { type: 'setPanelState', nodeId: 'a', state: {} })
    content('a').querySelector('button')!.click()
    expect(content('a').textContent).toBe('Fine')
  })

  it('after a later change do not stop the panels behind it', () => {
    const onError = vi.fn()
    const engine = createLayoutEngine(layout(panel('a', 'strict'), panel('b', 'injecting')))
    show({ engine, options: { onError } })
    change(engine, { type: 'setPanelState', nodeId: 'a', state: { bad: true } })
    expect(onError).toHaveBeenCalledExactlyOnceWith('a', new Error('no price'))

    change(engine, { type: 'addPanel', targetId: 's-b', position: 'right', panel: { id: 'c', panelType: 'text' } })
    TestBed.inject(ApplicationRef).tick()
    expect(content('b').textContent).toBe('desk of the host, 3 panels')
    expect(content('c').textContent).toBe('Text c')
    expect(handleError).not.toHaveBeenCalled()
  })
})

it('options reach the renderer', () => {
  const canClose = vi.fn(() => false)
  show({ layout: layout(panel('a')), options: { canClose, onPopout: () => {}, strings: { close: 'Schließen' } } })
  expect(element.querySelector('[aria-label="Pop out"]')).toBeTruthy()
  element.querySelector<HTMLElement>('[aria-label="Schließen Title a"]')!.click()
  expect(canClose).toHaveBeenCalledOnce()
  expect(content('a')).toBeTruthy()
})

describe('an engine and a renderer from outside', () => {
  it('are used, and the engine is still alive afterwards', () => {
    const engine = createLayoutEngine(layout(panel('a')))
    const renderer = createDomRenderer()
    const host = show({ engine, renderer })
    expect(content('a').textContent).toBe('Text a')
    expect(host.dockista.service.engine).toBe(engine)

    fixture.destroy()
    expect(renderer.getRootElement()).toBeNull()
    engine.dispatch({ type: 'removeNode', nodeId: 'a' })
    expect(engine.findNode('a')).toBeUndefined()
  })

  it('with mount=false only the panels are rendered, wherever the renderer is mounted', () => {
    const engine = createLayoutEngine(layout(panel('a')))
    const renderer = createDomRenderer()
    show({ engine, renderer, mount: false })
    expect(renderer.getRootElement()).toBeNull()
    const place = document.createElement('div')
    renderer.mount(place, engine)
    expect(place.querySelector('[data-panel-id=a]')!.textContent).toBe('Text a')
    fixture.destroy()
    expect(renderer.getRootElement()).toBeTruthy()
    renderer.unmount()
  })
})

describe('the service', () => {
  it('refuses commands before the layout exists and ignores them once it is gone', () => {
    const service = TestBed.runInInjectionContext(() => new DockistaService())
    const command: LayoutCommand = { type: 'loadLayout', config: layout(panel('a')) }
    expect(() => service.dispatch(command)).toThrow(/not initialized/)
    service.initialize(document.createElement('div'), {})
    service.dispatch(command)
    expect(service.engine.findNode('a')).toBeTruthy()
    service.destroy()
    expect(() => service.dispatch(command)).not.toThrow()
    fixture = TestBed.createComponent(Host)
  })

  it('renders outside of the Angular zone, also after a command from inside', () => {
    const { dockista } = show({ layout: layout(panel('a')), panels: {} })
    const zones: boolean[] = []
    dockista.service.renderer.registerPanel('zone', () => {
      zones.push(NgZone.isInAngularZone())
    })
    TestBed.inject(NgZone).run(() =>
      change(dockista.service.engine, {
        type: 'addPanel', targetId: 's-a', position: 'right', panel: { panelType: 'zone' },
      }),
    )
    expect(zones).toEqual([false])
  })
})

it('does nothing on a server, where there is no document', () => {
  const component = TestBed.createComponent(DockistaComponent).componentInstance
  vi.stubGlobal('document', undefined)
  try {
    component.ngAfterViewInit()
  } finally {
    vi.unstubAllGlobals()
  }
  expect(component.service.isInitialized).toBe(false)
  fixture = TestBed.createComponent(Host)
})
