import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Component, Input } from '@angular/core'
import type { OnDestroy } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import type { ComponentFixture } from '@angular/core/testing'
import type { LayoutConfig } from '@dockista/core'
import { DockistaComponent } from '../src/dockista.component'
import { DockistaService } from '../src/dockista.service'

// A real panel component: declares the state/title inputs the service feeds via
// setInput, and records destruction so we can assert ComponentRef.destroy ran on unmount.
@Component({
  selector: 'test-panel',
  template: '<span data-testid="panel">{{ label }}</span>',
})
class TestPanel implements OnDestroy {
  @Input() state: unknown
  @Input() title = ''
  destroyed = false
  get label(): string {
    return (this.state as { label?: string } | undefined)?.label ?? ''
  }
  ngOnDestroy(): void {
    this.destroyed = true
  }
}

// Two components so removeNode on one leaves a valid tree with the other still mounted.
function config(): LayoutConfig {
  return {
    root: {
      type: 'stack',
      id: 's',
      activeIndex: 0,
      children: [
        { type: 'panel', id: 'p1', panelType: 'test', panelState: { label: 'one' }, title: 'One' },
        { type: 'panel', id: 'p2', panelType: 'test', panelState: { label: 'two' }, title: 'Two' },
      ],
    },
  }
}

// The engine batches subscription-driven re-renders on rAF; wait for one to observe unmount.
function flush(): Promise<void> {
  return new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => queueMicrotask(resolve))),
  )
}

// mounts the real public DockistaComponent (not just the service directly) with an
// defaultLayout, proves the registered component's real output lands in the DOM inside the
// renderer-owned content element, then proves removeNode both removes that content element
// AND tears down the live Angular component instance (ComponentRef.destroy).
describe('DockistaComponent integration: render then removeNode cleanup', () => {
  let fixture: ComponentFixture<DockistaComponent>
  let service: DockistaService

  beforeEach(() => {
    TestBed.configureTestingModule({})
    fixture = TestBed.createComponent(DockistaComponent)
    service = fixture.debugElement.injector.get(DockistaService)
    // Must register BEFORE the first change detection: ngAfterViewInit calls
    // service.initialize(), which mounts the renderer and instantiates already-present
    // components synchronously.
    service.registerPanel('test', TestPanel)
    fixture.componentRef.setInput('defaultLayout', config())
  })

  afterEach(() => {
    fixture.destroy()
    TestBed.resetTestingModule()
  })

  it('mounts real panel content in the renderer-owned content element, then removeNode removes it and destroys the ComponentRef', async () => {
    fixture.detectChanges() // ngAfterViewInit -> service.initialize(container, defaultLayout)

    const hostEl: HTMLElement = fixture.nativeElement

    // The registered component's real output is in the DOM, inside the renderer-owned
    // content element for p1 — not just an empty container.
    const p1Content = hostEl.querySelector('[data-panel-id="p1"]')
    expect(p1Content?.classList.contains('dk-content')).toBe(true)
    expect(p1Content?.querySelector('[data-testid="panel"]')?.textContent).toBe('one')

    const ref = service.getComponentRef('p1')!
    const instance = ref.instance as TestPanel
    const destroySpy = vi.spyOn(ref, 'destroy')

    service.dispatch({ type: 'removeNode', nodeId: 'p1' })
    await flush()

    // The renderer's content element for p1 is gone from the DOM (cleanup)...
    expect(hostEl.querySelector('[data-panel-id="p1"]')).toBeNull()
    // ...and the Angular component instance was actually torn down, not just hidden.
    expect(destroySpy).toHaveBeenCalled()
    expect(instance.destroyed).toBe(true)
    expect(service.getComponentRef('p1')).toBeUndefined()
    // The untouched sibling is still live — proves this wasn't a full remount.
    expect(hostEl.querySelector('[data-panel-id="p2"]')).toBeTruthy()
  })
})
