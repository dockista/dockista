import { afterEach, expect, it, vi } from 'vitest'
import { ChangeDetectorRef, Component, Injectable, Input, inject } from '@angular/core'
import type { OnDestroy, OnInit, Type } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import type { ComponentFixture } from '@angular/core/testing'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutCommand, LayoutConfig, LayoutEngine, LayoutState, PanelNode, StackNode } from '@dockista/core'
import type { DomRendererOptions, PanelApi } from '@dockista/dom'
import { DockistaComponent, emptyComponent, headerComponents, tabComponents } from '../src'

const panel = (id: string, extra = {}) => ({ type: 'panel' as const, id, panelType: 'text', title: id, ...extra })
const layout = (...children: ReturnType<typeof panel>[]): LayoutConfig => ({ root: { type: 'stack', id: 's', children, keepEmpty: true } })

@Injectable()
class DeskService {
  readonly name = 'FX'
}

@Component({ selector: 'desk-tab', standalone: true, template: '<b (click)="clicks = clicks + 1">{{ desk.name }} {{ panel.title }} {{ clicks }}</b>' })
class DeskTab {
  @Input() panel!: PanelNode
  readonly desk = inject(DeskService)
  clicks = 0
}

@Component({ selector: 'stack-count', standalone: true, template: '<i>{{ stack.children.length }}</i>' })
class StackCount {
  @Input() stack!: StackNode
}

@Component({ selector: 'no-panels', standalone: true, template: '<p class="none">Nothing in {{ stack?.id }}</p>' })
class NoPanels {
  @Input() stack: StackNode | null = null
}

const seen: string[] = []
@Component({ selector: 'text-panel', standalone: true, template: '<button class="rename" (click)="api.setTitle(\'Changed\')">Rename</button>' })
class TextPanel implements OnInit, OnDestroy {
  @Input() api!: PanelApi
  private stop?: () => void
  ngOnInit() {
    this.stop = this.api.observe({ onActive: (active) => seen.push(`${this.api.id} ${active}`), getState: () => 'final' })
  }
  ngOnDestroy() {
    this.stop?.()
  }
}

@Component({
  selector: 'test-host', standalone: true, imports: [DockistaComponent], providers: [DeskService],
  template: '<dockista [engine]="engine" [panels]="panels" [options]="options" (layoutChange)="onChange($event)" />',
})
class Host {
  engine!: LayoutEngine
  options?: DomRendererOptions
  panels: Record<string, Type<unknown>> = { text: TextPanel }
  onChange = vi.fn((_state: LayoutState) => {})
}

let fixture: ComponentFixture<Host>
function mount(engine: LayoutEngine, options?: DomRendererOptions): void {
  fixture = TestBed.createComponent(Host)
  document.body.append(fixture.nativeElement)
  Object.assign(fixture.componentInstance, { engine, options })
  fixture.changeDetectorRef.markForCheck()
  fixture.detectChanges()
}
function run(engine: LayoutEngine, ...commands: LayoutCommand[]): void {
  for (const command of commands) engine.dispatch(command)
  engine.flush()
  fixture.detectChanges()
}
const text = (selector: string) => document.querySelector(selector)?.textContent
afterEach(() => {
  seen.length = 0
  fixture.destroy()
  document.body.replaceChildren()
})

it('a tab, a header part and the empty state are components that can inject, and keep their state', () => {
  const engine = createLayoutEngine(layout(panel('a', { tabType: 'mine' }), panel('b')))
  mount(engine, { features: [tabComponents({ mine: DeskTab }), headerComponents({ right: StackCount }), emptyComponent(NoPanels)] })
  expect(text('.dk-tab b')).toBe('FX a 0')
  document.querySelector<HTMLElement>('.dk-tab b')!.click()
  run(engine, { type: 'setPanelTitle', nodeId: 'a', title: 'New' }, { type: 'moveNode', sourceId: 'a', targetId: 's', position: 'tab' })
  expect(text('.dk-tab b')).toBe('FX New 1')
  expect(text('.dk-slot i')).toBe('2')
  run(engine, { type: 'removeNode', nodeId: 'a' }, { type: 'removeNode', nodeId: 'b' })
  expect(document.querySelector('.dk-tab')).toBeNull()
  expect(text('.none')).toBe('Nothing in s')
})

it('a panel controls itself with its api, and layoutChange reports every change', () => {
  const engine = createLayoutEngine(layout(panel('a')))
  mount(engine)
  run(engine, { type: 'focusPanel', nodeId: 'a' })
  expect(seen).toEqual(['a false', 'a true'])
  document.querySelector<HTMLElement>('.rename')!.click()
  run(engine)
  expect(document.querySelector('.dk-tab')!.getAttribute('aria-label')).toBe('Changed')
  document.querySelector<HTMLElement>('.dk-tab__close')!.click()
  run(engine)
  const states = fixture.componentInstance.onChange.mock.calls.flatMap(([state]) => (state.root as StackNode).children.map((c) => c.panelState))
  expect(states).toContain('final')
})

it('options may change, and callbacks are always the latest', () => {
  const engine = createLayoutEngine(layout(panel('a')))
  mount(engine, { strings: { maximize: 'Large' }, canClose: () => true })
  fixture.componentInstance.options = { strings: { maximize: 'Groß' }, canClose: () => false }
  // Of the component itself: from Angular 22 on it is OnPush by default.
  fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck()
  fixture.detectChanges()
  expect(document.querySelector('.dk-controls button[title="Groß"]')).toBeTruthy()
  document.querySelector<HTMLElement>('.dk-tab__close')!.click()
  engine.flush()
  expect(engine.findNode('a')).toBeDefined()
})
