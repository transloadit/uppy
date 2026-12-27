import '@uppy-dev/msw-setup'

import type { PluginOpts } from '@uppy/core'

import type { StoreUploadsOptions } from '../lib/index.js'

import { network } from 'virtual:msw'
import Uppy from '@uppy/core'
import Transloadit, { Assembly } from '@uppy/transloadit'
import { HttpResponse, http } from 'msw'
import { describe, expect, it, vi } from 'vitest'

import TransloaditStorage, { createStoreAssemblyOptions } from '../lib/index.js'

const options = { companionUrl: 'https://example.test', autoConnect: false }
const storeUploads: StoreUploadsOptions = {
  signAssembly: async (params) => ({
    params: { ...params, auth: { key: 'test' } },
    signature: 'test',
  }),
}

// Exercise the real Tus transfer and Assembly watcher. The test drives the
// Assembly events so it can change plugins between upload and processing.
function mockAssembly() {
  const url = 'https://example.test/tus/'
  network.use(
    http.post('https://api2.transloadit.com/assemblies', () =>
      HttpResponse.json({
        ok: 'ASSEMBLY_UPLOADING',
        assembly_id: 'storage',
        assembly_ssl_url: 'https://example.test/assemblies/storage',
        tus_url: url,
      }),
    ),
    http.post(
      url,
      () =>
        new HttpResponse(null, {
          status: 201,
          headers: { Location: `${url}file`, 'Upload-Offset': '0' },
        }),
    ),
    http.patch(
      `${url}file`,
      async ({ request }) =>
        new HttpResponse(null, {
          status: 204,
          headers: {
            'Upload-Offset': String((await request.arrayBuffer()).byteLength),
          },
        }),
    ),
    http.post('https://transloaditstatus.com/client_error', () =>
      HttpResponse.json({ ok: true }),
    ),
    http.delete(
      'https://example.test/assemblies/storage',
      () => new HttpResponse(null),
    ),
  )
  return vi.spyOn(Assembly.prototype, 'connect').mockImplementation(() => {})
}

async function startUpload(uppy: Uppy) {
  const storage = uppy.getPlugin('TransloaditStorage')!
  vi.spyOn(storage, 'openFolderPath').mockResolvedValue(true)
  const id = uppy.addFile({
    name: 'one.txt',
    data: new File(['one'], 'one.txt'),
  })
  const processing = Promise.withResolvers<void>()
  uppy.once('postprocess-progress', () => processing.resolve())
  const upload = uppy.upload()
  await Promise.race([processing.promise, upload])
  const uploader = uppy.getPlugin('Transloadit')!
  expect(uploader.assembly, 'must wait for Assembly processing').toBeDefined()
  return { id, upload, assembly: uploader.assembly! }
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

  it('leaves the uploader alone when Storage is installed first without storeUploads', () => {
    using uppy = new Uppy()
    uppy.use(TransloaditStorage, options).use(Transloadit, {})
    const uploader = uppy.getPlugin('Transloadit')!
    uppy.setOptions({
      locale: { strings: { storing: 'Saving', encoding: 'Processing' } },
    })
    expect(uploader.i18n('encoding')).toBe('Processing')
    expect(uploader.opts.assemblyOptions).toBeUndefined()
    expect(uploader.opts.waitForEncoding).toBe(false)
  })

  it('requires an installed uploader before enabling storeUploads', () => {
    using uppy = new Uppy()
    expect(() =>
      uppy.use(TransloaditStorage, { ...options, storeUploads }),
    ).toThrow('Install @uppy/transloadit')
  })

  it('detaches when the uploader is removed first', () => {
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    uppy.removePlugin(uploader)
    storage.setOptions({ locale: { strings: { storing: 'Saving' } } })
    expect(uploader.opts.locale).toBeUndefined()
    expect(uploader.opts.assemblyOptions).toBeUndefined()
    expect(uploader.opts.waitForEncoding).toBe(false)
  })

  it('does not reconfigure the uploader on ordinary progress updates', () => {
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    using setOptions = vi.spyOn(uploader, 'setOptions')
    uppy.setState({ totalProgress: 50 })
    expect(setOptions).not.toHaveBeenCalled()
    uppy.removePlugin(storage)
    expect(uploader.opts.waitForEncoding).toBe(false)
    expect(uploader.setOptions).toBe(setOptions)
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

  it('detaches the storage settings as soon as the app replaces assemblyOptions', () => {
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    const canWrite = vi.spyOn(storage, 'canWrite', 'get').mockReturnValue(true)
    storage.setOptions({})
    const offersUpload = () =>
      storage.view.opts.toolbarActions?.some(
        (action) => action.id === 'transloadit:uploadFiles',
      )
    expect(offersUpload()).toBe(true)
    const assemblyOptions = { params: { auth: { key: 'app' } } }
    uploader.setOptions({ assemblyOptions })
    expect(uploader.opts.waitForEncoding).toBe(false)
    expect(uploader.opts.locale).toBeUndefined()
    expect(offersUpload()).toBe(false)
    canWrite.mockRestore()
    expect(storage.acceptsFileDrops).toBe(true)
    uppy.setOptions({
      locale: { strings: { storing: 'Saving', encoding: 'Processing' } },
    })
    expect(uploader.i18n('encoding')).toBe('Processing')
    uppy.removePlugin(storage)
    expect(uploader.opts.assemblyOptions).toBe(assemblyOptions)
  })

  it('keeps an explicit waitForEncoding even if it matches the generated value', () => {
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    uploader.setOptions({ waitForEncoding: true })
    uppy.removePlugin(storage)
    expect(uploader.opts.waitForEncoding).toBe(true)
  })

  it('respects explicit wait settings after an app takes over a running upload', async () => {
    using _connect = mockAssembly()
    using uppy = new Uppy()
    const { uploader } = install(uppy)
    const { upload, assembly } = await startUpload(uppy)
    const assemblyOptions = { params: { auth: { key: 'app' } } }
    uploader.setOptions({ assemblyOptions })
    expect(uploader.opts.locale).toBeUndefined()
    expect(uploader.opts.waitForEncoding).toBe(true)
    uploader.setOptions({ waitForEncoding: true })
    uppy.emit('transloadit:complete', assembly.status)
    await upload
    expect(uploader.opts.assemblyOptions).toBe(assemblyOptions)
    expect(uploader.opts.waitForEncoding).toBe(true)
  })

  it('restores waitForEncoding on cancellation without waiting for a complete event', async () => {
    using _connect = mockAssembly()
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    const { upload } = await startUpload(uppy)
    uppy.removePlugin(storage)
    expect(uploader.opts.waitForEncoding).toBe(true)
    uppy.cancelAll()
    await upload
    expect(uploader.opts.waitForEncoding).toBe(false)
  })

  it('waits for a late Assembly failure when Storage is removed during transfer', async () => {
    using _connect = mockAssembly()
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    uppy.once('upload-success', () => uppy.removePlugin(storage))
    const { upload, assembly, id } = await startUpload(uppy)
    expect(uploader.opts.waitForEncoding).toBe(true)
    assembly.emit('error', new Error('Storage failed'))
    const result = await upload
    expect(result?.successful).toEqual([])
    expect(result?.failed?.map((file) => file.id)).toEqual([id])
    expect(uploader.opts.waitForEncoding).toBe(false)
  })

  it('keeps waiting through a reinstall and restores the original setting after removal', async () => {
    using _connect = mockAssembly()
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    const { upload, assembly } = await startUpload(uppy)
    uppy.removePlugin(storage)
    expect(uploader.opts.waitForEncoding).toBe(true)
    uppy.use(TransloaditStorage, { ...options, storeUploads })
    uppy.emit('transloadit:complete', assembly.status)
    await upload
    expect(uploader.opts.waitForEncoding).toBe(true)
    uppy.removePlugin(uppy.getPlugin('TransloaditStorage')!)
    expect(uploader.opts.waitForEncoding).toBe(false)
  })

  it('keeps the installed signer after reinstall if setOptions passes storeUploads: undefined', async () => {
    using _connect = mockAssembly()
    using uppy = new Uppy()
    const { storage } = install(uppy)
    uppy.removePlugin(storage)
    uppy.use(TransloaditStorage, { ...options, storeUploads })
    const replacement = uppy.getPlugin('TransloaditStorage')!
    // @ts-expect-error JavaScript callers can pass install-time options here.
    replacement.setOptions({ storeUploads: undefined })
    const { upload, assembly, id } = await startUpload(uppy)
    uppy.emit('transloadit:complete', assembly.status)
    const result = await upload
    expect(result?.successful?.map((file) => file.id)).toEqual([id])
  })

  it('updates active processing messages without resetting progress or custom labels', async () => {
    using _connect = mockAssembly()
    using uppy = new Uppy()
    const { storage, uploader } = install(uppy)
    const other = uppy.addFile({
      name: 'two.txt',
      data: new File(['two'], 'two.txt'),
    })
    const { upload, assembly, id } = await startUpload(uppy)
    const progress = () => uppy.getFile(id).progress.postprocess
    expect(progress()).toEqual({ mode: 'indeterminate', message: 'Storing…' })
    assembly.emit('execution-progress', { progress_combined: 65 })
    const custom = { mode: 'indeterminate' as const, message: 'Custom' }
    uppy.emit('postprocess-progress', uppy.getFile(other), custom)
    uppy.setOptions({ locale: { strings: { storing: 'Saving' } } })
    expect(progress()).toEqual({
      mode: 'determinate',
      value: 0.65,
      message: 'Saving',
    })
    storage.setOptions({ locale: { strings: { storing: 'Saving here' } } })
    expect(progress()?.message).toBe('Saving here')
    uploader.setOptions({ locale: { strings: { encoding: 'Custom label' } } })
    expect(progress()?.message).toBe('Custom label')
    uploader.setOptions({ locale: { strings: { encoding: 'Second label' } } })
    expect(progress()?.message).toBe('Second label')
    uploader.setOptions({ locale: undefined })
    expect(progress()?.message).toBe('Saving here')
    expect(uppy.getFile(other).progress.postprocess).toEqual(custom)
    uppy.emit('transloadit:complete', assembly.status)
    await upload
  })

  it('snapshots storeUploads options at installation time', async () => {
    using _connect = mockAssembly()
    using uppy = new Uppy()
    const firstSigner = vi.fn(storeUploads.signAssembly)
    const secondSigner = vi.fn(storeUploads.signAssembly)
    const mutable = { ...storeUploads, signAssembly: firstSigner }
    uppy.use(Transloadit)
    uppy.use(TransloaditStorage, { ...options, storeUploads: mutable })
    mutable.signAssembly = secondSigner

    const { upload, assembly } = await startUpload(uppy)
    expect(firstSigner).toHaveBeenCalledTimes(1)
    expect(secondSigner).not.toHaveBeenCalled()
    uppy.emit('transloadit:complete', assembly.status)
    await upload
  })

  it('restores waitForEncoding without recreating plugin state when removing an active uploader', async () => {
    using _connect = mockAssembly()
    using uppy = new Uppy()
    const { uploader } = install(uppy)
    const { upload } = await startUpload(uppy)
    void upload.catch(() => {})

    uppy.removePlugin(uploader)
    expect(uploader.opts.waitForEncoding).toBe(false)
    expect(uppy.getState().plugins[uploader.id]).toBeUndefined()

    uppy.cancelAll()
    expect(uppy.getState().plugins[uploader.id]).toBeUndefined()
  })

  it('restores waitForEncoding when removing uploader after removing active Storage', async () => {
    using _connect = mockAssembly()
    using uppy = new Uppy()
    const { uploader, storage } = install(uppy)
    const { upload } = await startUpload(uppy)
    void upload.catch(() => {})

    uppy.removePlugin(storage)
    expect(uploader.opts.waitForEncoding).toBe(true)
    uppy.removePlugin(uploader)
    expect(uploader.opts.waitForEncoding).toBe(false)
    expect(uppy.getState().plugins[uploader.id]).toBeUndefined()

    uppy.cancelAll()
    expect(uppy.getState().plugins[uploader.id]).toBeUndefined()
  })
})
