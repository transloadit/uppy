import type { PluginOpts } from '@uppy/core'

import type { StoreUploadsOptions } from '../lib/index.js'

import Uppy from '@uppy/core'
import Transloadit from '@uppy/transloadit'
import { describe, expect, it, vi } from 'vitest'

import TransloaditStorage, { createStoreAssemblyOptions } from '../lib/index.js'

const options = { companionUrl: 'https://example.test', autoConnect: false }
const storeUploads: StoreUploadsOptions = {
  signAssembly: async (params) => ({ params, signature: 'test' }),
}

function install(uppy: Uppy, locale?: PluginOpts['locale']) {
  uppy.use(Transloadit, { locale })
  uppy.use(TransloaditStorage, { ...options, storeUploads })
  return {
    uploader: uppy.getPlugin('Transloadit')!,
    storage: uppy.getPlugin('TransloaditStorage')!,
  }
}

describe('storeUploads progress messages', () => {
  it('uses the global storing string, then encoding, then the built-in storage label', () => {
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    expect(uploader.i18n('encoding')).toBe('Storing…')

    uppy.setOptions({
      locale: { strings: { storing: 'Saving', encoding: 'Processing' } },
    })
    expect(storage.i18n('storing')).toBe('Saving')
    expect(uploader.i18n('encoding')).toBe('Saving')
    uppy.setOptions({ locale: { strings: { encoding: 'Codificando' } } })
    expect(uploader.i18n('encoding')).toBe('Codificando')
    uppy.setOptions({ locale: { strings: {} } })
    expect(uploader.i18n('encoding')).toBe('Storing…')
    uppy.setOptions({ locale: { strings: { storing: 'Saving' } } })
    uppy.setOptions({ locale: undefined })
    expect(uploader.i18n('encoding')).toBe('Storing…')
  })

  it('uses the current Storage override until cleared', () => {
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    storage.setOptions({ locale: { strings: { storing: 'Store here' } } })
    uppy.setOptions({ locale: { strings: { storing: 'Saving' } } })
    expect(uploader.i18n('encoding')).toBe('Store here')
    storage.setOptions({ locale: undefined })
    expect(uploader.i18n('encoding')).toBe('Saving')
    storage.setOptions({ locale: { strings: { storing: 'Again' } } })
    expect(uploader.i18n('encoding')).toBe('Again')
    storage.setOptions({ locale: { strings: {} } })
    expect(uploader.i18n('encoding')).toBe('Saving')
    storage.setOptions({ locale: { strings: { storing: undefined } } })
    expect(uploader.i18n('encoding')).toBe('Saving')
  })

  it('treats undefined translations from partial language packs as absent', () => {
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    uppy.setOptions({
      // @ts-expect-error JavaScript callers can supply undefined translations.
      locale: { strings: { storing: undefined, encoding: 'Processing' } },
    })
    expect(uploader.i18n('encoding')).toBe('Processing')
    // @ts-expect-error JavaScript callers can supply undefined translations.
    uppy.setOptions({ locale: { strings: { encoding: undefined } } })
    expect(uploader.i18n('encoding')).toBe('Storing…')
    // @ts-expect-error JavaScript callers can supply undefined translations.
    uploader.setOptions({ locale: { strings: { encoding: undefined } } })
    expect(uploader.i18n('encoding')).toBe('Storing…')
    uppy.setOptions({ locale: { strings: { encoding: 'Processing' } } })
    uppy.removePlugin(storage)
    expect(uploader.i18n('encoding')).toBe('Processing')
  })

  it('preserves an initial uploader override across updates, removal and reinstall', () => {
    using uppy = new Uppy()
    const locale = { strings: { encoding: 'Custom' } }
    const { uploader, storage } = install(uppy, locale)
    expect(uploader.i18n('encoding')).toBe('Custom')
    uppy.setOptions({ locale: { strings: { storing: 'Saving' } } })
    storage.setOptions({ locale: { strings: { storing: 'Saving here' } } })
    expect(uploader.i18n('encoding')).toBe('Custom')
    uppy.removePlugin(storage)
    expect(uploader.opts.locale).toBe(locale)
    uppy.use(TransloaditStorage, { ...options, storeUploads })
    expect(uploader.i18n('encoding')).toBe('Custom')
  })

  it.each(['App label', 'Storing…', ''])(
    'keeps a later uploader override of "%s" even when it matches the generated label',
    (encoding) => {
      using uppy = new Uppy()
      const { uploader, storage } = install(uppy)
      const locale = { strings: { encoding } }
      uploader.setOptions({ locale })
      uppy.setOptions({ locale: { strings: { storing: 'Global' } } })
      storage.setOptions({ locale: { strings: { storing: 'Local' } } })
      expect(uploader.i18n('encoding')).toBe(encoding)
      uppy.removePlugin(storage)
      expect(uploader.opts.locale).toBe(locale)
      expect(uploader.i18n('encoding')).toBe(encoding)
    },
  )

  it('resumes generation immediately when the app clears or replaces the uploader locale', () => {
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy, {
      strings: { encoding: 'Custom' },
    })
    uploader.setOptions({ locale: undefined })
    expect(uploader.i18n('encoding')).toBe('Storing…')
    uploader.setOptions({ locale: { strings: { encoding: 'Another' } } })
    uploader.setOptions({ locale: { strings: {} } })
    expect(uploader.i18n('encoding')).toBe('Storing…')

    const locale = {
      strings: { other: { 0: 'One', 1: 'Many' } },
      pluralize: () => 0,
    }
    uploader.setOptions({ locale })
    expect(uploader.i18n('encoding')).toBe('Storing…')
    uppy.setOptions({
      locale: { strings: { storing: 'Saving', encoding: 'Processing' } },
    })
    expect(uploader.i18n('encoding')).toBe('Saving')
    expect(uploader.i18n('other', { smart_count: 2 })).toBe('One')
    uppy.removePlugin(storage)
    expect(uploader.opts.locale).toBe(locale)
    expect(uploader.i18n('encoding')).toBe('Processing')
  })

  it('removes its own options and picks up the current language on reinstall', () => {
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    const build = uploader.opts.assemblyOptions
    uppy.setOptions({ locale: { strings: { storing: 'Saving' } } })
    expect(uploader.opts.assemblyOptions).toBe(build)
    uppy.removePlugin(storage)
    expect(uploader.opts.locale).toBeUndefined()
    expect(uploader.opts.waitForEncoding).toBe(false)
    expect(uploader.opts.assemblyOptions).toBeUndefined()
    expect(uploader.i18n('encoding')).toBe('Encoding...')
    uppy.use(TransloaditStorage, { ...options, storeUploads })
    expect(uploader.i18n('encoding')).toBe('Saving')
    expect(uploader.opts.assemblyOptions).toBeTypeOf('function')
  })

  it('leaves app-owned Assembly options and locale intact on removal', () => {
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    const assemblyOptions = { params: { template_id: 'custom' } }
    const locale = { strings: { encoding: 'Mine' } }
    uploader.setOptions({ assemblyOptions, waitForEncoding: false, locale })
    uppy.removePlugin(storage)
    expect(uploader.opts.assemblyOptions).toBe(assemblyOptions)
    expect(uploader.opts.waitForEncoding).toBe(false)
    expect(uploader.opts.locale).toBe(locale)
  })

  it('supports enabling uploads after Storage and disabling them again', () => {
    using uppy = new Uppy()
    uppy.use(TransloaditStorage, options).use(Transloadit, {})
    const uploader = uppy.getPlugin('Transloadit')!
    const storage = uppy.getPlugin('TransloaditStorage')!
    expect(uploader.i18n('encoding')).toBe('Encoding...')
    storage.setOptions({ storeUploads })
    expect(uploader.i18n('encoding')).toBe('Storing…')
    uppy.setOptions({
      locale: { strings: { storing: 'Saving', encoding: 'Processing' } },
    })
    expect(uploader.i18n('encoding')).toBe('Saving')
    storage.setOptions({ storeUploads: false })
    expect(uploader.i18n('encoding')).toBe('Processing')
    expect(uploader.opts.assemblyOptions).toBeUndefined()
    expect(storage.acceptsFileDrops).toBe(true)
    uppy.setOptions({ locale: { strings: {} } })
    expect(uploader.i18n('encoding')).toBe('Encoding...')
  })

  it('requires an installed uploader before enabling storeUploads', () => {
    using uppy = new Uppy()
    expect(() =>
      uppy.use(TransloaditStorage, { ...options, storeUploads }),
    ).toThrow('Install @uppy/transloadit')
    uppy.use(TransloaditStorage, { ...options, storeUploads: false })
    const storage = uppy.getPlugin('TransloaditStorage')!
    expect(() => storage.setOptions({ storeUploads })).toThrow(
      'Install @uppy/transloadit',
    )
    expect(storage.opts.storeUploads).toBe(false)
  })

  it('can reapply the same settings to a replacement uploader', () => {
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    uppy.removePlugin(uploader)
    uppy.use(Transloadit, { importFromUploadURLs: true, waitForEncoding: true })
    const replacement = uppy.getPlugin('Transloadit')!
    storage.setOptions({ storeUploads })
    storage.setOptions({ locale: { strings: { storing: 'Saving' } } })
    expect(replacement.i18n('encoding')).toBe('Saving')
    expect(uploader.opts.locale).toBeUndefined()
    uppy.removePlugin(storage)
    expect(replacement.opts.waitForEncoding).toBe(true)
  })

  it('does not reconfigure the uploader on ordinary progress updates', () => {
    using uppy = new Uppy()
    const { uploader } = install(uppy)
    const setOptions = vi.spyOn(uploader, 'setOptions')
    uppy.setState({ totalProgress: 50 })
    expect(setOptions).not.toHaveBeenCalled()
  })

  it('does not configure uploaders using the manual Assembly helper', () => {
    using uppy = new Uppy()
    createStoreAssemblyOptions(uppy, storeUploads)
    uppy.use(Transloadit, {}).use(TransloaditStorage, options)
    const uploader = uppy.getPlugin('Transloadit')!
    uppy.setOptions({
      locale: { strings: { storing: 'Saving', encoding: 'Processing' } },
    })
    expect(uploader.i18n('encoding')).toBe('Processing')
    expect(uploader.opts.assemblyOptions).toBeUndefined()
    expect(uppy.getPlugin('TransloaditStorage')!.acceptsFileDrops).toBe(false)
  })

  it('moves the generated settings to the selected uploader only', async () => {
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    uppy.use(Transloadit, { id: 'Other', importFromUploadURLs: true })
    const other = uppy.getPlugin('Other')!
    const signAssembly = vi.fn(storeUploads.signAssembly)
    storage.setOptions({
      storeUploads: { transloaditPluginId: 'Other', signAssembly },
    })
    expect(uploader.i18n('encoding')).toBe('Encoding...')
    expect(uploader.opts.assemblyOptions).toBeUndefined()
    expect(other.i18n('encoding')).toBe('Storing…')
    vi.spyOn(storage, 'openFolderPath').mockResolvedValue(true)
    await other.opts.assemblyOptions()
    expect(signAssembly).toHaveBeenCalledOnce()
  })
})
