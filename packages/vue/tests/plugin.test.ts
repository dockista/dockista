import { describe, it, expect } from 'vitest'
import { createDockistaPlugin } from '../src/plugin'
import { defineComponent, h } from 'vue'

describe('createDockistaPlugin', () => {
  it('creates a plugin object with install method', () => {
    const plugin = createDockistaPlugin()
    expect(plugin.install).toBeTypeOf('function')
  })

  it('accepts component registrations', () => {
    const TestComp = defineComponent({ render: () => h('div') })
    const plugin = createDockistaPlugin({
      panels: { test: TestComp },
    })
    expect(plugin).toBeTruthy()
  })
})
