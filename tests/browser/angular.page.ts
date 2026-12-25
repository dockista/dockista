import 'zone.js'
import '@angular/compiler'
import { Component, Input, inject, provideZoneChangeDetection } from '@angular/core'
import { bootstrapApplication } from '@angular/platform-browser'
import { DockistaComponent, DockistaService } from '@dockista/angular'
import { createLayoutEngine } from '@dockista/core'
import { createPopout, initPopoutChild } from '@dockista/popout'
import { twoStacks } from './two-stacks'

const checks = { count: 0 }

// The host styles are what a panel often sets. They must not show an inactive tab.
@Component({
  selector: 'test-text',
  template: `
    <p>Content of {{ title }}</p>
    <input [attr.aria-label]="'Input ' + title" [value]="state.text ?? ''" (input)="setText($event)" />
  `,
  styles: ':host { display: flex; flex-direction: column }',
  host: { class: 'my-panel' },
})
class TextPanel {
  private readonly service = inject(DockistaService)
  @Input() state: { text?: string } = {}
  @Input() title = ''
  @Input() id = ''

  setText(event: Event): void {
    const { value } = event.target as HTMLInputElement
    this.service.dispatch({ type: 'setPanelState', nodeId: this.id, state: { text: value } })
  }
}

document.body.style.height = '100vh'
document.getElementById('app')!.style.height = 'auto'

const child = initPopoutChild({ container: document.body })
const engine = child?.engine ?? createLayoutEngine(twoStacks)
const renderer = child?.renderer ?? createPopout(engine).renderer
Object.assign(window, { engine, checks })

@Component({
  selector: '#app',
  imports: [DockistaComponent],
  template: `
    {{ countCheck() }}
    @if (!child) { <button (click)="add()">Add</button> }
    <dockista
      [engine]="engine" [renderer]="renderer" [mount]="!child" [panels]="panels"
      style="display: block; height: 700px"
    />
  `,
})
class App {
  readonly child = child
  readonly engine = engine
  readonly renderer = renderer
  readonly panels = { text: TextPanel }

  countCheck(): string {
    checks.count++
    return ''
  }

  add(): void {
    engine.dispatch({ type: 'addPanel', targetId: 's2', position: 'right', panel: { id: 'd', panelType: 'text', title: 'd' } })
  }
}

void bootstrapApplication(App, { providers: [provideZoneChangeDetection({ eventCoalescing: true })] })
