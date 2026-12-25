# @dockista/vue

Vue 3 bindings for [dockista](https://github.com/dockista/dockista): panels your users can dock,
split, stack as tabs, resize and maximize. The panels are your own Vue components.

## Install

```bash
npm install @dockista/vue @dockista/core @dockista/dom @dockista/theme
```

Vue 3.3 or newer has to be in your project. The package is tested with 3.3 and 3.5.

## Usage

```vue
<!-- App.vue -->
<script setup lang="ts">
import { Dockista } from '@dockista/vue'
import type { LayoutConfig } from '@dockista/core'
import '@dockista/dom/base.css'
import '@dockista/theme/dark.css'
import Chart from './Chart.vue'
import Orders from './Orders.vue'

const panels = { chart: Chart, orders: Orders }

const layout: LayoutConfig = {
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
</script>

<template>
  <Dockista :default-layout="layout" :panels="panels" style="height: 100vh" />
</template>
```

A panel gets `state`, `title` and `id` as props, as far as it declares them:

```vue
<!-- Chart.vue -->
<script setup lang="ts">
defineProps<{ state: { symbol: string }; title: string }>()
</script>

<template>
  <p>{{ title }} for {{ state.symbol }}</p>
</template>
```

```vue
<!-- Orders.vue -->
<template>
  <p>No open orders</p>
</template>
```

- `<Dockista>` fills its parent if you do not give it a height. If the page scrolls by a few pixels,
  set `margin: 0` on `body`.
- `default-layout` is read once, when the component is created. To load a saved layout, see
  [Restoring a saved layout](https://github.com/dockista/dockista/tree/main/packages/core#restoring-a-saved-layout).
- What you put into the slot of `<Dockista>` appears above the layout, for example a toolbar.
- A panel that throws in `setup` or while rendering is replaced by a short message with a "Try
  again" button. The other panels stay.
- To use the same panels in every layout of your app, register them once, with
  `app.use(createDockistaPlugin({ panels }))`.

## useDockista

Inside a panel or the slot, `useDockista()` returns the `engine`, the `renderer` and `state`, a ref
that follows the layout:

```vue
<!-- Symbol.vue -->
<script setup lang="ts">
import { useDockista } from '@dockista/vue'

const props = defineProps<{ state: { symbol: string }; id: string }>()
const { engine } = useDockista()

function pick(symbol: string) {
  engine.dispatch({ type: 'setPanelState', nodeId: props.id, state: { ...props.state, symbol } })
}
</script>

<template>
  <button @click="pick('ETH')">{{ state.symbol }}</button>
</template>
```

All commands are listed in the
[`@dockista/core` README](https://github.com/dockista/dockista/tree/main/packages/core#commands).
The composable throws outside of a layout.

- Treat `state` as read-only and change it with the `setPanelState` command.
- The `state` prop changes one frame after a command. To change it twice in a row, put both changes
  into one command.
- The engine copies the data in a command, and Vue's proxies cannot be copied. If you keep the data
  in `reactive` or `ref`, pass `toRaw(form)` or `toRaw(form.value)`.

Outside of the layout, `<Dockista ref="desk">` gives you `desk.value.engine` and
`desk.value.renderer`. You can also create the engine yourself with `createLayoutEngine(layout)` and
pass it as `:engine` instead of `:default-layout`. You then decide when to call `engine.destroy()`.

## Options

`options` takes the
[options of the DOM renderer](https://github.com/dockista/dockista/tree/main/packages/dom#options).
`features` are read once, everything else may change:

```vue
<Dockista
  :default-layout="layout"
  :panels="panels"
  :options="{
    canClose: (node) => confirmClose(node.title),
    onError: (panelId, error) => report(panelId, error),
    strings: { close: 'Schließen' },
  }"
/>
```

`onError` also gets the errors of your panels. Without it they go to `app.config.errorHandler`, or
to the console.

## Features, tabs and headers

Optional parts of the renderer go into `options.features`, see
[its list](https://github.com/dockista/dockista/tree/main/packages/dom#features). Tabs, headers and the
empty state can be your own components:

```ts
import { emptyComponent, headerComponents, tabComponents } from '@dockista/vue'
import { floating } from '@dockista/dom'

const options = {
  features: [
    floating(),
    tabComponents({ price: PriceTab }), // for panels with tabType: 'price', props: panel, api
    headerComponents({ right: StackTools }), // props: stack
    emptyComponent(NoPanels), // props: stack, null for an empty layout
  ],
}
```

In a panel, `usePanel()` returns an object to rename, close or activate it, and
`usePanelEvents({ onVisible, onResize, onActive, onLocation, getState })` tells what happens to it. The
event `layout-change` comes after every change of the layout.

`usePanelState()` returns the `panelState` of the panel as a ref. Assign a new object to change it. It is
saved with the layout and goes along when the panel moves to another window:

```vue
<script setup lang="ts">
import { usePanelState } from '@dockista/vue'

const state = usePanelState<{ text: string }>()
</script>

<template>
  <input :value="state.text" @input="state = { ...state, text: ($event.target as HTMLInputElement).value }" />
</template>
```

## Panels in their own window

Install [`@dockista/popout`](https://github.com/dockista/dockista/tree/main/packages/popout) as
well. A popped-out window loads the same page and shows only its panel:

```ts
// main.ts
import { createApp } from 'vue'
import { createLayoutEngine } from '@dockista/core'
import { createPopout, initPopoutChild } from '@dockista/popout'
import { Dockista } from '@dockista/vue'
import '@dockista/dom/base.css'
import '@dockista/theme/dark.css'
import { layout, panels } from './desk'

document.body.style.cssText = 'margin: 0; height: 100vh'

// An object in a popped-out window, otherwise null.
const child = initPopoutChild({ container: document.body })
const engine = child?.engine ?? createLayoutEngine(layout)
const renderer = child?.renderer ?? createPopout(engine).renderer

createApp(Dockista, { engine, renderer, panels, mount: !child, style: 'height: 100vh' }).mount('#app')
```

Here `desk.ts` exports `layout` and `panels` from above. The headers now have a pop-out button. In
the popped-out window `mount` is false, because `initPopoutChild` places the layout itself;
`<Dockista>` then only renders the panel.

Give renderer options to `createPopout` and `initPopoutChild`, as `renderer: { canClose }`. The
`options` prop has no effect on a renderer from outside, except that `onError` still gets the errors
of your panels. Save the layout with `popout.serialize()`.

## Limits

- `default-layout`, `engine`, `renderer` and `mount` are read once. To replace them, give
  the component another `key`.
- Each panel is wrapped in Vue's `Suspense`, so that it can have an async `setup`. In development, Vue
  mentions in the console that this component is experimental.

## License

MIT
