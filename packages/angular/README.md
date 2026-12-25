# @dockista/angular

Angular bindings for [dockista](https://github.com/dockista/dockista): panels your users can dock,
split, stack as tabs, resize and maximize. The panels are your own Angular components.

## Install

```bash
npm install @dockista/angular @dockista/core @dockista/dom @dockista/theme
```

The package works with Angular 17 to 22, with Zone.js or zoneless.

Add the styles to your global stylesheet:

```css
/* src/styles.css */
@import '@dockista/dom/base.css';
@import '@dockista/theme/dark.css';

body {
  margin: 0;
}
```

## Usage

```ts
// src/app/app.ts
import { Component, Input } from '@angular/core'
import { DockistaComponent } from '@dockista/angular'
import type { LayoutConfig } from '@dockista/core'

@Component({
  selector: 'app-chart',
  standalone: true,
  template: '<p>{{ title }} for {{ state.symbol }}</p>',
})
export class ChartPanel {
  @Input() state: { symbol?: string } = {}
  @Input() title = ''
}

@Component({
  selector: 'app-orders',
  standalone: true,
  template: '<p>No open orders</p>',
})
export class OrdersPanel {}

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [DockistaComponent],
  template: `
    <dockista
      [defaultLayout]="layout"
      [panels]="panels"
      style="display: block; height: 100vh"
    />
  `,
})
export class App {
  readonly panels = { chart: ChartPanel, orders: OrdersPanel }

  readonly layout: LayoutConfig = {
    root: {
      type: 'row',
      sizes: [2, 1],
      children: [
        {
          type: 'stack',
          children: [
            { type: 'panel', panelType: 'chart', title: 'Chart', panelState: { symbol: 'BTC' } },
            { type: 'panel', panelType: 'chart', title: 'Chart 2', panelState: { symbol: 'ETH' } },
          ],
        },
        { type: 'stack', children: [{ type: 'panel', panelType: 'orders', title: 'Orders' }] },
      ],
    },
  }
}
```

- In projects created with Angular 17 to 19, the file is `src/app/app.component.ts` and the class is
  `AppComponent`.
- `<dockista>` needs `display: block` and a height.
- A panel gets the inputs `state`, `title` and `id`, as far as it declares them. Signal inputs work
  too.
- `defaultLayout` is read once, after the view is ready. To load a saved layout, see
  [Restoring a saved layout](https://github.com/dockista/dockista/tree/main/packages/core#restoring-a-saved-layout).
- A panel that throws while it is created, or when its inputs change, is replaced by a short message
  with a "Try again" button. The other panels stay.

## Service

Every `<dockista>` has its own `DockistaService`. A panel can inject it, and also everything that
the component around `<dockista>` provides:

```ts
// src/app/symbol.ts
import { Component, Input, computed, inject } from '@angular/core'
import { DockistaService } from '@dockista/angular'

@Component({
  selector: 'app-symbol',
  standalone: true,
  template: `
    <button (click)="pick('ETH')">{{ state.symbol }}</button>
    @if (maximized()) { <p>Maximized</p> }
  `,
})
export class SymbolPanel {
  private readonly dockista = inject(DockistaService)
  @Input() state: { symbol?: string } = {}
  @Input() id = ''

  readonly maximized = computed(() => this.dockista.state()?.maximizedNodeId != null)

  pick(symbol: string): void {
    this.dockista.dispatch({ type: 'setPanelState', nodeId: this.id, state: { symbol } })
  }
}
```

The component around `<dockista>` gets the service through a view query. For a value in its own
template, use the signal query (Angular 17.2 and newer), because the layout does not exist yet when
the template is rendered for the first time:

```ts
readonly dockista = viewChild(DockistaComponent)
readonly maximized = computed(() => this.dockista()?.service.state()?.maximizedNodeId != null)
```

In event handlers, `@ViewChild(DockistaComponent) dockista!: DockistaComponent` and
`this.dockista.service` work as well. The service has:

```ts
service.state() // the layout as a signal, null before ngAfterViewInit
service.dispatch({ type: 'restore' }) // throws before ngAfterViewInit
service.engine // throws before that, too
service.renderer // same
service.isInitialized
service.registerPanel('chart', ChartPanel) // for a panel type that comes later
service.getComponentRef(panelId)
```

`state` changes with every step of a splitter drag. In a template, use `computed()` for the part you
need, as above.

All commands are listed in the
[`@dockista/core` README](https://github.com/dockista/dockista/tree/main/packages/core#commands).
`engine.subscribe` calls its listener outside the Angular zone if the change comes from the layout;
use `state` when a template depends on it.

To have the engine before the view is ready, create it yourself with `createLayoutEngine(layout)`
and pass it as `[engine]` instead of `[defaultLayout]`. You then decide when to call
`engine.destroy()`.

## Options

`[options]` takes the
[options of the DOM renderer](https://github.com/dockista/dockista/tree/main/packages/dom#options).
`features` are read once, everything else may change:

```ts
readonly options: DomRendererOptions = {
  canClose: (node) => confirm(`Close ${node.title}?`),
  onError: (panelId, error) => this.report(panelId, error),
  strings: { close: 'Schließen' },
}
```

`onError` also gets the errors of your panels. Without it, all errors go to Angular's
`ErrorHandler`.

## Features, tabs and headers

Optional parts of the renderer go into `options.features`, see
[its list](https://github.com/dockista/dockista/tree/main/packages/dom#features). Tabs, headers and the
empty state can be your own components:

```ts
import { emptyComponent, headerComponents, tabComponents } from '@dockista/angular'
import { floating } from '@dockista/dom'

const options = {
  features: [
    floating(),
    tabComponents({ price: PriceTab }), // for panels with tabType: 'price', inputs: panel, api
    headerComponents({ right: StackTools }), // inputs: stack
    emptyComponent(NoPanels), // inputs: stack, null for an empty layout
  ],
}
```

A panel can have the input `api`, an object to rename, close or activate it. `api.observe({ onVisible,
onResize, onActive, onLocation, getState })` tells what happens to it and returns a function that ends
it. The output `(layoutChange)` comes after every change of the layout.

What the user types into a panel belongs into its `panelState`. It is saved with the layout and goes along
when the panel moves to another window:

```ts
import { ChangeDetectionStrategy, Component, input } from '@angular/core'
import type { PanelApi } from '@dockista/dom'

@Component({
  selector: 'app-note',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<input aria-label="Note" #field [value]="state().text ?? ''" (input)="api().setState({ text: field.value })" />`,
})
export class NoteComponent {
  readonly state = input.required<{ text?: string }>()
  readonly api = input.required<PanelApi>()
}
```

## Panels in their own window

Install [`@dockista/popout`](https://github.com/dockista/dockista/tree/main/packages/popout) as
well. A popped-out window loads the same page and shows only its panel:

```ts
// src/app/desk.ts
import { Component } from '@angular/core'
import { DockistaComponent } from '@dockista/angular'
import { createLayoutEngine } from '@dockista/core'
import { createPopout, initPopoutChild } from '@dockista/popout'
import { layout, panels } from './layout'

document.body.style.cssText = 'margin: 0; height: 100vh'

// An object in a popped-out window, otherwise null.
const child = initPopoutChild({ container: document.body })
const engine = child?.engine ?? createLayoutEngine(layout)
const renderer = child?.renderer ?? createPopout(engine).renderer

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [DockistaComponent],
  template: `
    <dockista
      [engine]="engine"
      [renderer]="renderer"
      [mount]="!child"
      [panels]="panels"
      style="display: block; height: 100vh"
    />
  `,
})
export class Desk {
  readonly child = child
  readonly engine = engine
  readonly renderer = renderer
  readonly panels = panels
}
```

Here `layout.ts` exports `layout` and `panels` from above. The headers now have a pop-out button. In
the popped-out window `mount` is false, because `initPopoutChild` places the layout itself;
`<dockista>` then only renders the panel. Hide the rest of your page there with `@if (!child)`.

Give renderer options to `createPopout` and `initPopoutChild`, as `renderer: { canClose }`. The
`options` input has no effect on a renderer from outside, except that `onError` still gets the
errors of your panels. Save the layout with `popout.serialize()`.

## Limits

- With Angular 17 and Zone.js, `service.state` does not update a template by itself. The new value
  appears with the next change detection.
- With Zone.js, a panel whose template starts to throw later, for example after a timer, keeps the
  panels after it from being updated. Angular does the same without dockista. Apps without Zone.js
  are not affected.
- With Zone.js, a `loadLayout` from outside the Angular zone, such as a WebSocket callback, runs one
  change detection for each new panel. With
  `provideZoneChangeDetection({ eventCoalescing: true, runCoalescing: true })` it is one for all.
- On a server, `<dockista>` renders an empty element. The layout appears when the page runs. Until
  then `service.engine` throws.
- All inputs except `panels` and `options` are read once.

## License

MIT
