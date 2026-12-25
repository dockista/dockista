import { createApp, defineComponent, h, ref, vShow, withDirectives } from 'vue'
import { Dockista } from '@dockista/vue'
import { createLayoutEngine } from '@dockista/core'
import { createPopout, initPopoutChild } from '@dockista/popout'
import { twoStacks } from './two-stacks'

const Text = defineComponent({
  props: ['id', 'title', 'state'],
  setup(props) {
    const setText = (event: Event) =>
      engine.dispatch({
        type: 'setPanelState',
        nodeId: props.id,
        state: { ...props.state, text: (event.target as HTMLInputElement).value },
      })
    return () => [
      h('p', `Content of ${props.title}`),
      h('input', { 'aria-label': `Input ${props.title}`, value: props.state.text ?? '', onInput: setText }),
    ]
  },
})

document.body.style.height = '100vh'
document.getElementById('app')!.style.height = 'auto'

const child = initPopoutChild({ container: document.body })
const engine = child?.engine ?? createLayoutEngine(twoStacks)
const renderer = child?.renderer ?? createPopout(engine).renderer
const visible = ref(true)
Object.assign(window, { engine, visible })

createApp({
  render: () =>
    withDirectives(
      h(Dockista, { engine, renderer, panels: { text: Text }, mount: !child, style: 'height: 100vh' }, () =>
        h('header', { style: 'height: 40px' }, 'Toolbar'),
      ),
      child ? [] : [[vShow, visible.value]],
    ),
}).mount('#app')
