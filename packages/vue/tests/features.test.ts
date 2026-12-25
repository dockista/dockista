import { afterEach, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, inject, nextTick, ref } from 'vue'
import type { App, Component } from 'vue'
import { createLayoutEngine } from '@dockista/core'
import type { LayoutCommand, LayoutConfig, LayoutEngine } from '@dockista/core'
import { Dockista, emptyComponent, headerComponents, tabComponents, usePanel, usePanelEvents, usePanelState } from '../src'

const panel = (id: string, extra = {}) => ({ type: 'panel' as const, id, panelType: 'text', title: id, ...extra })
const layout = (...children: ReturnType<typeof panel>[]): LayoutConfig => ({ root: { type: 'stack', id: 's', children, keepEmpty: true } })
const Text = defineComponent({ props: ['id'], setup: ({ id }) => () => h('p', `Text ${id}`) })

let app: App
async function mount(render: () => ReturnType<typeof h>, provides: Record<string, unknown> = {}): Promise<void> {
  const el = document.createElement('div')
  document.body.append(el)
  app = createApp({ render })
  for (const [key, value] of Object.entries(provides)) app.provide(key, value)
  app.mount(el)
  await nextTick()
}
async function run(engine: LayoutEngine, ...commands: LayoutCommand[]): Promise<void> {
  for (const command of commands) engine.dispatch(command)
  engine.flush()
  await nextTick()
}
const text = (selector: string) => document.querySelector(selector)?.textContent
afterEach(() => {
  app.unmount()
  document.body.replaceChildren()
})

it('a tab, a header part and the empty state are components that see the provides of the app and keep their state', async () => {
  const Tab: Component = defineComponent({
    props: ['panel', 'api'],
    setup(props) {
      const desk = inject('desk')
      const clicks = ref(0)
      return () => h('b', { onClick: () => clicks.value++ }, `${desk} ${props.panel.title} ${clicks.value}`)
    },
  })
  const Count = defineComponent({ props: ['stack'], setup: (props) => () => h('i', props.stack.children.length) })
  const Empty = defineComponent({ props: ['stack'], setup: (props) => () => h('p', { class: 'none' }, `Nothing in ${props.stack?.id}`) })
  const engine = createLayoutEngine(layout(panel('a', { tabType: 'mine' }), panel('b')))
  const options = { features: [tabComponents({ mine: Tab }), headerComponents({ right: Count }), emptyComponent(Empty)] }
  await mount(() => h(Dockista, { engine, panels: { text: Text }, options }), { desk: 'FX' })
  expect(text('.dk-tab b')).toBe('FX a 0')
  document.querySelector<HTMLElement>('.dk-tab b')!.click()
  await run(engine, { type: 'setPanelTitle', nodeId: 'a', title: 'New' }, { type: 'moveNode', sourceId: 'a', targetId: 's', position: 'tab' })
  expect(text('.dk-tab b')).toBe('FX New 1')
  expect(text('.dk-slot i')).toBe('2')
  await run(engine, { type: 'removeNode', nodeId: 'a' }, { type: 'removeNode', nodeId: 'b' })
  expect(document.querySelector('.dk-tab')).toBeNull()
  expect(text('.none')).toBe('Nothing in s')
})

it('a panel controls itself with usePanel and hears about itself with usePanelEvents', async () => {
  const seen: string[] = []
  const Panel = defineComponent(() => {
    const api = usePanel()
    usePanelEvents({ onActive: (active) => seen.push(`${api.id} ${active}`), getState: () => 'final' })
    return () => h('button', { class: 'rename', onClick: () => api.setTitle('Changed') })
  })
  const engine = createLayoutEngine(layout(panel('a')))
  const onLayoutChange = vi.fn()
  await mount(() => h(Dockista, { engine, panels: { text: Panel }, onLayoutChange }))
  await run(engine, { type: 'focusPanel', nodeId: 'a' })
  expect(seen).toEqual(['a false', 'a true'])
  document.querySelector<HTMLElement>('.rename')!.click()
  await run(engine)
  expect(document.querySelector('.dk-tab')!.getAttribute('aria-label')).toBe('Changed')
  document.querySelector<HTMLElement>('.dk-tab__close')!.click()
  await run(engine)
  expect(onLayoutChange.mock.calls.flatMap(([state]) => state.root.children.map((c: { panelState: unknown }) => c.panelState))).toContain('final')
})

it('options may change, and callbacks are always the latest', async () => {
  const label = ref('Large')
  const asked: string[] = []
  const engine = createLayoutEngine(layout(panel('a')))
  await mount(() => h(Dockista, {
    engine, panels: { text: Text },
    options: { strings: { maximize: label.value }, canClose: () => { asked.push(label.value); return false } },
  }))
  const tab = document.querySelector('.dk-tab')
  label.value = 'Groß'
  await nextTick()
  expect(document.querySelector('.dk-controls button[title="Groß"]')).toBeTruthy()
  expect(document.querySelector('.dk-tab')).not.toBe(tab)
  document.querySelector<HTMLElement>('.dk-tab__close')!.click()
  expect(asked).toEqual(['Groß'])
})

it('usePanelState has the new value at once and follows changes from outside', async () => {
  const engine = createLayoutEngine(layout(panel('a', { panelState: { text: 'old' } })))
  let state!: ReturnType<typeof usePanelState<{ text: string }>>
  const Form = defineComponent({
    setup() {
      state = usePanelState<{ text: string }>()
      return () => h('p', state.value.text)
    },
  })
  await mount(() => h(Dockista, { engine, panels: { text: Form } }))
  state.value = { ...state.value, text: 'typed' }
  expect(state.value.text).toBe('typed')
  await nextTick()
  expect(text('p')).toBe('typed')
  await run(engine, { type: 'setPanelState', nodeId: 'a', state: { text: 'outside' } })
  expect(text('p')).toBe('outside')
  await run(engine, { type: 'removeNode', nodeId: 'a' })
  expect(state.value.text).toBe('outside')
})
