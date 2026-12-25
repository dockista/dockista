import { defineComponent, getCurrentInstance, h, onErrorCaptured, provide, ref } from 'vue'
import type { PropType } from 'vue'
import type { PanelApi } from '@dockista/dom'
import { DOCKISTA_PANEL_KEY } from './plugin'

// Errors in setup and in the render function leave nothing to show. The text is Vue's own; a
// production build only has the number, 0 or 1. Others, for example from an event handler, leave
// the panel intact and go on to the application's error handler.
const NOTHING_TO_SHOW = /^(setup|render) function$|(^|#runtime-)[01]$/

/** Without it, a panel that throws damages the vnode tree, and later panels stay empty. */
export const PanelBoundary = defineComponent({
  name: 'DockistaPanelBoundary',
  props: {
    panelId: { type: String, required: true },
    api: Object as PropType<PanelApi>,
    /** Leaves an empty place instead of a message, where there is no room for one. */
    quiet: Boolean,
    onError: Function as PropType<(panelId: string, error: unknown) => void>,
  },
  setup(props, { slots }) {
    const failed = ref(false)
    provide(DOCKISTA_PANEL_KEY, props.api)
    const appHandler = getCurrentInstance()?.appContext.config.errorHandler

    onErrorCaptured((error, source, info) => {
      if (!NOTHING_TO_SHOW.test(String(info))) return
      failed.value = true
      if (props.onError) props.onError(props.panelId, error)
      else if (appHandler) appHandler(error, source, info)
      else console.error(error)
      return false
    })

    const retry = () => {
      failed.value = false
    }
    return () =>
      failed.value
        ? !props.quiet && h('div', { role: 'alert', style: { padding: '12px' } }, [
            h('p', 'This panel could not be shown.'),
            h('button', { type: 'button', onClick: retry }, 'Try again'),
          ])
        : slots.default?.()
  },
})
