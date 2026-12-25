import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Component, Input } from '@angular/core'
import type { OnDestroy } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import type { LayoutConfig } from '@dockista/core'
import { DockistaService } from '../src/dockista.service'

// A real panel component: declares the state/title inputs the service feeds via
// setInput, and records destruction so we can assert ComponentRef.destroy ran on unmount.
@Component({
  selector: 'test-panel',
  template: '<span class="state">{{ state }}</span><span class="title">{{ title }}</span>',
})
class TestPanel implements OnDestroy {
  @Input() state: unknown
  @Input() title = ''
  destroyed = false
  ngOnDestroy(): void {
    this.destroyed = true
  }
}

// Two-component stack so we can remove one (unmount) while the tree stays valid.
function config(): LayoutConfig {
  return {
    root: {
      type: 'stack',
      id: 's',
      activeIndex: 0,
      children: [
        { type: 'panel', id: 'p1', panelType: 'test', panelState: { n: 1 }, title: 'Panel' },
        { type: 'panel', id: 'p2', panelType: 'test', panelState: { n: 2 }, title: 'Other' },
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

describe('DockistaService', () => {
  let service: DockistaService
  let container: HTMLElement

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [DockistaService] })
    service = TestBed.inject(DockistaService)
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    service.destroy()
    container.remove()
    TestBed.resetTestingModule()
  })

  it('instantiates the registered component and feeds state/title inputs', () => {
    service.registerPanel('test', TestPanel)
    service.initialize(container, config())

    const ref = service.getComponentRef('p1')
    expect(ref).toBeTruthy()
    const instance = ref!.instance as TestPanel
    expect(instance.state).toEqual({ n: 1 })
    expect(instance.title).toBe('Panel')
  })

  it('destroys the ComponentRef when the component unmounts', async () => {
    service.registerPanel('test', TestPanel)
    service.initialize(container, config())

    const ref = service.getComponentRef('p1')!
    const instance = ref.instance as TestPanel
    const destroySpy = vi.spyOn(ref, 'destroy')

    service.dispatch({ type: 'removeNode', nodeId: 'p1' })
    await flush()

    expect(destroySpy).toHaveBeenCalled()
    expect(instance.destroyed).toBe(true)
    expect(service.getComponentRef('p1')).toBeUndefined()
  })

  it('fills already-mounted panels when a component is registered AFTER initialize()', () => {
    // No registration yet: initialize mounts the layout, but nothing renders into it.
    service.initialize(container, config())
    expect(service.getComponentRef('p1')).toBeUndefined()

    // Registering now must catch up the panels that are already live, so registration
    // order relative to initialize() does not matter.
    service.registerPanel('test', TestPanel)

    const ref = service.getComponentRef('p1')
    expect(ref).toBeTruthy()
    expect((ref!.instance as TestPanel).title).toBe('Panel')
  })

  it('throws instead of returning null when used before initialize()', () => {
    const fresh = TestBed.inject(DockistaService)
    fresh.destroy()
    expect(fresh.isInitialized).toBe(false)
    expect(() => fresh.engine).toThrow(/not initialized/)
  })
})
