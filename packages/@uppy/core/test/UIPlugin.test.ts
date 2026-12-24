import type { PluginOpts } from '../lib/index.js'

import { h } from 'preact'
import { useLayoutEffect } from 'preact/hooks'
import { describe, expect, it, vi } from 'vitest'

import Core from '../lib/index.js'
import UIPlugin from '../lib/UIPlugin.js'

describe('UIPlugin', () => {
  it('passes locale changes to sources that translate their own titles', () => {
    class Example extends UIPlugin<PluginOpts, any, any> {
      override id = 'Example'
      override type = 'acquirer'
      override title = 'Files'

      override setOptions(opts: PluginOpts) {
        super.setOptions(opts)
        if (opts.locale) this.title = this.i18n('myFiles')
      }
    }

    using core = new Core().use(Example)
    core.setOptions({ locale: { strings: { myFiles: 'My library' } } })
    expect(core.getPlugin<Example>('Example')!.title).toBe('My library')
  })

  it('translates a title key declared before the first i18nInit', () => {
    class Example extends UIPlugin<any, any, any> {
      override id = 'Example'
      protected override titleLocaleKey = 'myFiles'
    }

    using core = new Core()
    const plugin = new Example(core, {
      locale: { strings: { myFiles: 'My library' } },
    })
    plugin.i18nInit()
    expect(plugin.title).toBe('My library')
  })

  it('unmounts its Preact tree when removed', () => {
    const cleanup = vi.fn()
    const target = document.createElement('div')

    function Content() {
      useLayoutEffect(() => cleanup, [])
      return h('button', null, 'Plugin content')
    }

    class Example extends UIPlugin<any, any, any> {
      override id = 'Example'
      override type = 'presenter'

      override install() {
        this.mount(target, this)
      }

      override render() {
        return h(Content, {})
      }

      override uninstall() {
        this.unmount()
      }
    }

    using core = new Core().use(Example)
    const plugin = core.getPlugin('Example')!
    expect(target.textContent).toBe('Plugin content')

    core.removePlugin(plugin)

    expect(target.childElementCount).toBe(0)
    expect(cleanup).toHaveBeenCalledOnce()
  })

  describe('getPluginState', () => {
    it('returns an empty object if no state is available', () => {
      class Example extends UIPlugin<any, any, any> {}
      const inst = new Example(new Core<any, any>(), {})

      expect(inst.getPluginState()).toEqual({})
    })
  })

  describe('setPluginState', () => {
    it('applies patches', () => {
      class Example extends UIPlugin<any, any, any> {}
      const inst = new Example(new Core(), {})

      inst.setPluginState({ a: 1 })
      expect(inst.getPluginState()).toEqual({ a: 1 })
      inst.setPluginState({ b: 2 })
      expect(inst.getPluginState()).toEqual({ a: 1, b: 2 })
    })
  })
})
