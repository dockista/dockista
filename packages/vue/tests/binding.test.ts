import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, reactive, ref, vShow, withDirectives } from 'vue'
import type { App, Component, PropType } from 'vue'
import { createLayoutEngine, serialize } from '@dockista/core'
import type { LayoutConfig, LayoutEngine } from '@dockista/core'
import { createDomRenderer } from '@dockista/dom'
import type { DomRenderer } from '@dockista/dom'
import { createDockistaPlugin, Dockista, useDockista } from '../src'

const panel = (id: string, panelType = 'text', panelState: unknown = {}) =>
  ({ type: 'panel', id, panelType, title: `Title ${id}`, panelState }) as const

const layout = (...panels: ReturnType<typeof panel>[]): LayoutConfig => ({
  root: { type: 'row', id: 'row', children: panels.map((p) => ({ type: 'stack', id: `s-${p.id}`, children: [p] })) },
})

const Text = defineComponent({
  props: ['id'],
  setup: (props) => () => h('p', `Text ${props.id}`),
})

let app: App | undefined
let host: HTMLElement
let log: ReturnType<typeof vi.spyOn>
let warnings: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  log = vi.spyOn(console, 'error').mockImplementation(() => {})
  warnings = vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  app?.unmount()
  host.remove()
  expect(warnings).not.toHaveBeenCalled()
  vi.restoreAllMocks()
})

async function mount(render: () => ReturnType<typeof h>, plugin?: Record<string, Component>) {
  app = createApp({ render })
  if (plugin) app.use(createDockistaPlugin({ panels: plugin }))
  app.mount(host)
  await nextTick()
}

async function change(engine: LayoutEngine, command: Parameters<LayoutEngine['dispatch']>[0]) {
  engine.dispatch(command)
  engine.flush()
  await nextTick()
}

it('class, style, other attributes and v-show work on <Dockista>', async () => {
  const visible = ref(true)
  await mount(() =>
    withDirectives(
      h(Dockista, { defaultLayout: layout(), class: 'mine', id: 'desk', style: 'height: 100vh' }),
      [[vShow, visible.value]],
    ),
  )
  const root = host.querySelector<HTMLElement>('#desk.mine')!
  expect(root.style.height).toBe('100vh')
  expect(root.querySelector('.dk-root')).toBeTruthy()
  visible.value = false
  await nextTick()
  expect(root.style.display).toBe('none')
  visible.value = true
  await nextTick()
  expect(root.style.display).toBe('flex')
})

it('the slot stands above the layout, not inside its element', async () => {
  await mount(() => h(Dockista, { defaultLayout: layout() }, () => h('header', 'Toolbar')))
  const [toolbar, place] = host.firstElementChild!.children
  expect(toolbar.textContent).toBe('Toolbar')
  expect(place.firstElementChild!.className).toBe('dk-root')
})

describe('reactive data', () => {
  it('a layout from ref() or reactive() can be loaded', async () => {
    const config = ref(layout(panel('a', 'text', { list: [{ n: 1 }] })))
    await mount(() => h(Dockista, { defaultLayout: config.value, panels: { text: Text } }))
    expect(host.textContent).toContain('Text a')
  })

  it('panel state can be sent back, and the layout state can be saved and loaded', async () => {
    let api!: ReturnType<typeof useDockista>
    let sendBack!: () => void
    const Form = defineComponent({
      props: { id: String, state: Object as PropType<{ cols: string[]; symbol?: string }> },
      setup(props) {
        api = useDockista()
        sendBack = () =>
          api.engine.dispatch({ type: 'setPanelState', nodeId: props.id!, state: { ...props.state, symbol: 'ETH' } })
        return () => h('p', JSON.stringify(props.state))
      },
    })
    await mount(() => h(Dockista, { defaultLayout: layout(panel('a', 'form', { cols: ['bid'] })), panels: { form: Form } }))

    sendBack()
    api.engine.flush()
    await nextTick()
    expect(host.textContent).toContain('{"cols":["bid"],"symbol":"ETH"}')

    const saved = serialize(api.state.value)
    await change(api.engine, { type: 'loadLayout', config: { root: api.state.value.root } as LayoutConfig })
    expect(serialize(api.state.value).root).toEqual(saved.root)
  })
})

describe('errors in a panel', () => {
  for (const where of ['setup', 'render'] as const) {
    it(`in ${where} replace only that panel, which can be tried again`, async () => {
      let broken = true
      const fail = () => {
        if (broken) throw new Error('no price')
      }
      const Broken = defineComponent({
        setup() {
          if (where === 'setup') fail()
          return () => {
            if (where === 'render') fail()
            return h('p', 'Fine again')
          }
        },
      })
      const engine = createLayoutEngine(layout(panel('a', 'broken'), panel('b')))
      const onError = vi.fn()
      await mount(() => h(Dockista, { engine, panels: { text: Text, broken: Broken }, options: { onError } }))
      warnings.mockClear() // Vue mentions the missing render function.
      expect(onError).toHaveBeenCalledExactlyOnceWith('a', new Error('no price'))
      expect(host.textContent).toContain('Text b')

      // The layout still works.
      await change(engine, { type: 'addPanel', targetId: 's-b', position: 'right', panel: { id: 'c', panelType: 'text' } })
      expect(host.textContent).toContain('Text c')

      broken = false
      host.querySelector<HTMLElement>('[role=alert] button')!.click()
      await nextTick()
      expect(host.textContent).toContain('Fine again')
    })
  }

  it('go to the error handler of the application, or to the console', async () => {
    const Broken = () => {
      throw new Error('no price')
    }
    await mount(() => h(Dockista, { defaultLayout: layout(panel('a', 'broken')), panels: { broken: Broken } }))
    expect(log).toHaveBeenCalledWith(new Error('no price'))
    app!.unmount()
    log.mockClear()

    app = createApp({ render: () => h(Dockista, { defaultLayout: layout(panel('a', 'broken')), panels: { broken: Broken } }) })
    const handler = vi.fn()
    app.config.errorHandler = handler
    app.mount(host)
    await nextTick()
    expect(handler.mock.calls[0][0]).toEqual(new Error('no price'))
    expect(log).not.toHaveBeenCalled()
  })

  it('in an event handler leave the panel in place', async () => {
    const Clicky = () => h('button', { class: 'clicky', onClick: () => { throw new Error('click') } }, 'Click')
    app = createApp({ render: () => h(Dockista, { defaultLayout: layout(panel('a', 'clicky')), panels: { clicky: Clicky } }) })
    const handler = vi.fn()
    app.config.errorHandler = handler
    app.mount(host)
    await nextTick()
    host.querySelector<HTMLElement>('.clicky')!.click()
    await nextTick()
    expect(handler).toHaveBeenCalledOnce()
    expect(host.querySelector('.clicky')).toBeTruthy()
  })
})

it('a panel with an async setup does not hold up the others', async () => {
  let ready!: () => void
  const Slow = defineComponent({
    async setup() {
      await new Promise<void>((resolve) => { ready = resolve })
      return () => h('p', 'Loaded')
    },
  })
  await mount(() => h(Dockista, { defaultLayout: layout(panel('a', 'slow'), panel('b')), panels: { text: Text, slow: Slow } }))
  expect(host.textContent).toContain('Text b')
  ready()
  await vi.waitFor(() => expect(host.textContent).toContain('Loaded'))
})

describe('panels', () => {
  it('come from the prop, then from the plugin, and may be added later', async () => {
    const panels = ref<Record<string, Component>>({ one: () => h('p', 'One from prop') })
    await mount(
      () => h(Dockista, { defaultLayout: layout(panel('a', 'one'), panel('b', 'two'), panel('c', 'late')), panels: panels.value }),
      { one: () => h('p', 'One from plugin'), two: () => h('p', 'Two from plugin') },
    )
    expect(host.textContent).toContain('One from prop')
    expect(host.textContent).toContain('Two from plugin')
    panels.value = { ...panels.value, late: () => h('p', 'Late') }
    await nextTick()
    expect(host.textContent).toContain('Late')
  })

  it('get no HTML attributes for props that they do not declare', async () => {
    const Bare = defineComponent({ render: () => h('div', { class: 'bare', id: 'own' }) })
    const Mixed = defineComponent({
      mixins: [{ props: { title: String } }],
      render() {
        return h('div', { class: 'mixed' }, String((this as unknown as { title: string }).title))
      },
    })
    await mount(() => h(Dockista, { defaultLayout: layout(panel('a', 'bare'), panel('b', 'mixed')), panels: { bare: Bare, mixed: Mixed } }))
    expect(host.querySelector('.bare')!.getAttributeNames().sort()).toEqual(['class', 'id'])
    expect(host.querySelector('.bare')!.id).toBe('own')
    expect(host.querySelector('.mixed')!.outerHTML).toBe('<div class="mixed">Title b</div>')
  })

  it('are not rendered again when a splitter moves', async () => {
    const engine = createLayoutEngine(layout(panel('a'), panel('b')))
    const render = vi.fn(() => h('p'))
    await mount(() => h(Dockista, { engine, panels: { text: render } }))
    render.mockClear()
    await change(engine, { type: 'resizeNode', nodeId: 'row', sizes: [3, 1] })
    expect(render).not.toHaveBeenCalled()
    await change(engine, { type: 'setPanelState', nodeId: 'a', state: { n: 1 } })
    expect(render).toHaveBeenCalledOnce()
  })
})

it('options reach the renderer', async () => {
  const canClose = vi.fn(() => false)
  await mount(() =>
    h(Dockista, {
      defaultLayout: layout(panel('a')),
      options: reactive({ canClose, strings: { close: 'Schließen' }, onPopout: () => {} }),
    }),
  )
  expect(host.querySelector('[aria-label="Pop out"]')).toBeTruthy()
  host.querySelector<HTMLElement>('[aria-label="Schließen Title a"]')!.click()
  expect(canClose).toHaveBeenCalledOnce()
  expect(host.querySelector('[data-panel-id=a]')).toBeTruthy()
})

it('a template ref gives access to the engine and the renderer', async () => {
  const view = ref<{ engine: LayoutEngine; renderer: DomRenderer }>()
  await mount(() => h(Dockista, { ref: view, defaultLayout: layout(panel('a')) }))
  expect(view.value!.engine.findNode('a')).toBeTruthy()
  expect(view.value!.renderer.getRootElement()).toBe(host.querySelector('.dk-root'))
})

describe('an engine and a renderer from outside', () => {
  it('are used, and the engine is still alive after the unmount', async () => {
    const engine = createLayoutEngine(layout(panel('a')))
    const renderer = createDomRenderer()
    await mount(() => h(Dockista, { engine, renderer, panels: { text: Text } }))
    expect(host.textContent).toContain('Text a')

    app!.unmount()
    expect(renderer.getRootElement()).toBeNull()
    engine.dispatch({ type: 'removeNode', nodeId: 'a' })
    expect(engine.findNode('a')).toBeUndefined()
  })

  it('with mount=false only the panels are rendered, wherever the renderer is mounted', async () => {
    const engine = createLayoutEngine(layout(panel('a')))
    const renderer = createDomRenderer()
    const place = document.body.appendChild(document.createElement('div'))
    await mount(() => h(Dockista, { engine, renderer, mount: false, panels: { text: Text } }))
    expect(renderer.getRootElement()).toBeNull()
    renderer.mount(place, engine)
    await nextTick()
    expect(place.textContent).toContain('Text a')
    app!.unmount()
    expect(renderer.getRootElement()).toBeTruthy()
    renderer.unmount()
    place.remove()
  })
})

it('gives a template ref an engine and a renderer that are always there', () => {
  type Ref = InstanceType<typeof Dockista>
  expectTypeOf<Ref['engine']>().toEqualTypeOf<LayoutEngine>()
  expectTypeOf<Ref['renderer']>().toEqualTypeOf<DomRenderer>()
  expectTypeOf<Ref['$props']['engine']>().toEqualTypeOf<LayoutEngine | undefined>()
})
