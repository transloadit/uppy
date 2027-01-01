import '@uppy-dev/msw-setup'

import { network } from 'virtual:msw'
import Core from '@uppy/core'
import {
  filterFilesToUpload,
  NetworkError,
  RateLimitedQueue,
} from '@uppy/core/utils'
import Transloadit from '@uppy/transloadit'
import { HttpResponse, http } from 'msw'
import { describe, expect, it, vi } from 'vitest'

import Assembly from '../lib/Assembly.js'

// Transloadit reports client-side upload failures to this endpoint. Several
// tests deliberately fail an upload, so mock it for every test to keep the
// beacon from reaching the real service.
network.resetHandlers(
  http.post('https://transloaditstatus.com/client_error', () =>
    HttpResponse.json({ ok: true }),
  ),
)

describe('Transloadit', () => {
  it('keeps files retryable without lingering progress if getAssemblyOptions fails', async () => {
    const error = new Error('expected failure')
    const assemblyOptions = vi.fn(() => Promise.reject(error))
    using uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions,
    })

    uppy.addFile({
      source: 'test',
      name: 'abc',
      data: new Uint8Array(100),
    })

    await expect(uppy.upload()).rejects.toBe(error)

    const fileID = Object.keys(uppy.getState().files)[0]

    expect(uppy.getFile(fileID).progress.uploadStarted).toBe(null)
    expect(uppy.getFile(fileID).error).toBe('expected failure')
    await expect(uppy.retryAll()).rejects.toBe(error)
    expect(assemblyOptions).toHaveBeenCalledTimes(2)
    expect(uppy.getFiles()).toHaveLength(1)
  })

  it('Does not leave lingering progress if creating assembly fails', async () => {
    using uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: {
        params: {
          auth: { key: 'some auth key string' },
          template_id: 'some template id string',
        },
      },
    })

    uppy.getPlugin('Transloadit').client.createAssembly = () =>
      Promise.reject(new Error('VIDEO_ENCODE_VALIDATION'))

    uppy.addFile({
      source: 'test',
      name: 'abc',
      data: new Uint8Array(100),
    })

    await expect(uppy.upload()).rejects.toThrow(
      'Transloadit: Could not create Assembly: VIDEO_ENCODE_VALIDATION',
    )

    const fileID = Object.keys(uppy.getState().files)[0]

    expect(uppy.getFile(fileID).progress.uploadStarted).toBe(null)
  })

  it('translates a network error while creating the assembly', async () => {
    using uppy = new Core({
      locale: {
        strings: { networkError: 'translated network error' },
        pluralize: () => 0,
      },
    })
    uppy.use(Transloadit, {
      assemblyOptions: {
        params: {
          auth: { key: 'some auth key string' },
          template_id: 'some template id string',
        },
      },
    })

    uppy.getPlugin('Transloadit').client.createAssembly = () =>
      Promise.reject(new NetworkError(new Error('Failed to fetch')))

    uppy.addFile({
      source: 'test',
      name: 'abc',
      data: new Uint8Array(100),
    })

    await expect(uppy.upload()).rejects.toThrow(
      'Transloadit: Could not create Assembly: translated network error',
    )
  })

  it.each([
    [
      'uses the plugin locale for the network error',
      new NetworkError(new Error('Failed to fetch')),
      'plugin network error',
    ],
    [
      'keeps a network error message that was customized',
      Object.assign(new Error('Proxy refused the request'), {
        isNetworkError: true,
      }),
      'Proxy refused the request',
    ],
  ])('%s', async (_, error, expected) => {
    using uppy = new Core({
      locale: {
        strings: { networkError: 'core network error' },
        pluralize: () => 0,
      },
    })
    uppy.use(Transloadit, {
      assemblyOptions: {
        params: {
          auth: { key: 'some auth key string' },
          template_id: 'some template id string',
        },
      },
      locale: { strings: { networkError: 'plugin network error' } },
    })

    uppy.getPlugin('Transloadit').client.createAssembly = () =>
      Promise.reject(error)

    uppy.addFile({ source: 'test', name: 'abc', data: new Uint8Array(100) })

    await expect(uppy.upload()).rejects.toThrow(
      `Transloadit: Could not create Assembly: ${expected}`,
    )
  })

  it('should complete when resuming after pause', async () => {
    const assemblyStatusBase = {
      assembly_id: 'test-assembly-id',
      websocket_url: 'ws://localhost:8080',
      tus_url: 'http://localhost/resumable/files/',
      assembly_ssl_url:
        'https://api2.transloadit.com/assemblies/test-assembly-id',
    }

    const tusUploads = new Map()
    let uploadIndex = 0
    const tusBaseUrl = 'http://localhost/resumable/files/'

    network.use(
      http.options('http://localhost/resumable/files*', () => {
        return new HttpResponse(null, {
          status: 204,
          headers: {
            'Tus-Resumable': '1.0.0',
            'Tus-Version': '1.0.0',
            'Tus-Extension': 'creation,creation-defer-length',
          },
        })
      }),
      http.post('http://localhost/resumable/files*', ({ request }) => {
        const uploadLengthHeader = request.headers.get('upload-length')
        const uploadLength = uploadLengthHeader ? Number(uploadLengthHeader) : 0
        const uploadId = `test-upload-${uploadIndex++}`
        tusUploads.set(uploadId, {
          length: Number.isNaN(uploadLength) ? 0 : uploadLength,
          offset: 0,
        })

        return new HttpResponse(null, {
          status: 201,
          headers: {
            Location: `${tusBaseUrl}${uploadId}`,
            'Upload-Offset': '0',
            'Tus-Resumable': '1.0.0',
          },
        })
      }),
      http.head('http://localhost/resumable/files/:uploadId', ({ params }) => {
        const upload = tusUploads.get(params.uploadId)
        if (!upload) {
          return new HttpResponse(null, { status: 404 })
        }
        return new HttpResponse(null, {
          status: 200,
          headers: {
            'Upload-Offset': String(upload.offset),
            'Upload-Length': String(upload.length),
            'Tus-Resumable': '1.0.0',
          },
        })
      }),
      http.patch(
        'http://localhost/resumable/files/:uploadId',
        async ({ request, params }) => {
          const upload = tusUploads.get(params.uploadId)
          if (!upload) {
            return new HttpResponse(null, { status: 404 })
          }
          if (upload.offset === 0) {
            await new Promise((resolve) => setTimeout(resolve, 200))
          }
          const body = await request.arrayBuffer()
          const offsetHeader = request.headers.get('upload-offset')
          const baseOffset = offsetHeader ? Number(offsetHeader) : upload.offset
          const nextOffset = baseOffset + body.byteLength
          upload.offset = nextOffset

          return new HttpResponse(null, {
            status: 204,
            headers: {
              'Upload-Offset': String(nextOffset),
              'Tus-Resumable': '1.0.0',
            },
          })
        },
      ),
      http.post('https://api2.transloadit.com/assemblies', () => {
        return HttpResponse.json({
          ...assemblyStatusBase,
          ok: 'ASSEMBLY_EXECUTING',
        })
      }),
      http.get('https://api2.transloadit.com/assemblies/*', () => {
        return HttpResponse.json({
          ...assemblyStatusBase,
          ok: 'ASSEMBLY_COMPLETED',
          results: {},
        })
      }),
    )

    using uppy = new Core()
    const successSpy = vi.fn()
    uppy.on('complete', successSpy)
    uppy.use(Transloadit, {
      assemblyOptions: {
        params: {
          auth: { key: 'test-auth-key' },
          template_id: 'test-template-id',
        },
      },
    })

    // Plugin state should start empty; track every distinct `ok` that lands in
    // it so we can verify the assembly lifecycle is reflected.
    expect(uppy.getState().plugins.Transloadit.assemblyStatus).toBeUndefined()
    const okHistory = []
    const unsubscribe = uppy.store.subscribe((_prev, next) => {
      const ok = next.plugins.Transloadit.assemblyStatus?.ok
      if (ok && ok !== okHistory.at(-1)) okHistory.push(ok)
    })

    uppy.addFile({
      source: 'test',
      name: 'cat.jpg',
      data: new File([new Uint8Array([1, 2, 3, 4, 5])], 'cat.jpg', {
        type: 'image/jpeg',
      }),
    })
    uppy.addFile({
      source: 'test',
      name: 'traffic.jpg',
      data: new File([new Uint8Array([6, 7, 8, 9, 10, 11])], 'traffic.jpg', {
        type: 'image/jpeg',
      }),
    })

    // Initially should be true
    expect(uppy.getState().allowNewUpload).toBe(true)

    const uploadPromise = uppy.upload()

    // Should be set to false during upload
    expect(uppy.getState().allowNewUpload).toBe(false)

    // Trying to add a new file during upload with Transloadit should not be possible
    expect(() =>
      uppy.addFile({
        source: 'test',
        name: 'additionalFile.jpg',
        data: new File([new Uint8Array([0])], 'additionalFile.jpg', {
          type: 'image/jpeg',
        }),
      }),
    ).toThrowError('Cannot add more files')

    await new Promise((resolve) => setTimeout(resolve, 100))
    uppy.pauseAll()
    uppy.resumeAll()

    await uploadPromise
    unsubscribe()

    expect(successSpy).toHaveBeenCalled()

    // Should be reset to true after upload completes
    expect(uppy.getState().allowNewUpload).toBe(true)

    // The createAssembly mock returned ASSEMBLY_EXECUTING and the assembly
    // setter forwarded that status into plugin state during the upload.
    expect(okHistory).toContain('ASSEMBLY_EXECUTING')
    // `assemblyStatus` is the live slot — it clears when `this.assembly`
    // becomes undefined at the end of `#afterUpload`. `lastAssembly` is
    // intentionally not populated here because no terminal event fires in
    // this mocked flow (the server keeps returning ASSEMBLY_EXECUTING).
    expect(uppy.getState().plugins.Transloadit.assemblyStatus).toBeUndefined()
  })

  it('resets allowNewUpload to true on preprocessor error', async () => {
    using uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: {
        params: {
          auth: { key: 'test-auth-key' },
          template_id: 'test-template-id',
        },
      },
    })

    // Mock createAssembly to throw an error
    uppy.getPlugin('Transloadit').client.createAssembly = () =>
      Promise.reject(new Error('Assembly creation failed'))

    uppy.addFile({
      source: 'test',
      name: 'test.jpg',
      data: new Blob(['test file content']),
    })

    // Initially should be true
    expect(uppy.getState().allowNewUpload).toBe(true)

    try {
      await uppy.upload()
    } catch {
      // Expected to fail
    }

    // Should be reset to true after error
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  it('resets allowNewUpload to true on cancel-all', () => {
    using uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: {
        params: {
          auth: { key: 'test-auth-key' },
          template_id: 'test-template-id',
        },
      },
    })

    // Manually set allowNewUpload to false to simulate an upload in progress
    uppy.setState({ allowNewUpload: false })
    expect(uppy.getState().allowNewUpload).toBe(false)

    // Simulate cancel-all
    uppy.cancelAll()

    // Should be reset to true
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  it('resets allowNewUpload to true on error event', () => {
    using uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: {
        params: {
          auth: { key: 'test-auth-key' },
          template_id: 'test-template-id',
        },
      },
    })

    // Manually set allowNewUpload to false to simulate an upload in progress
    uppy.setState({ allowNewUpload: false })
    expect(uppy.getState().allowNewUpload).toBe(false)

    // Trigger error event
    uppy.emit('error', {
      name: 'TestError',
      message: 'Test error message',
    })

    // Should be reset to true
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  it('closes the assembly and clears state as soon as cancel-all fires', async () => {
    const uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: {
        params: { auth: { key: 'test-auth-key' }, template_id: 'test' },
      },
    })
    const plugin = uppy.getPlugin('Transloadit')
    const cancelRequest = vi.fn(() => Promise.reject(new Error('offline')))
    plugin.client.cancelAssembly = cancelRequest
    const assembly = new Assembly(
      {
        assembly_id: 'test-assembly-id',
        assembly_ssl_url:
          'https://api2.transloadit.com/assemblies/test-assembly-id',
        ok: 'ASSEMBLY_EXECUTING',
      },
      new RateLimitedQueue(),
    )
    plugin.assembly = assembly
    plugin.setPluginState({ error: new Error('from a previous run') })
    const cancelSpy = vi.fn()
    uppy.on('transloadit:assembly-cancel', cancelSpy)
    expect(uppy.getState().plugins.Transloadit.assemblyStatus?.ok).toBe(
      'ASSEMBLY_EXECUTING',
    )

    uppy.cancelAll()

    // Synchronously, before the (failing) cancel request has settled.
    expect(assembly.closed).toBe(true)
    expect(uppy.getState().plugins.Transloadit.error).toBeUndefined()
    // This is what lets the AssemblyWatcher, and so `uppy.upload()`, settle.
    expect(cancelSpy).toHaveBeenCalledTimes(1)
    expect(cancelSpy.mock.calls[0][0].assembly_id).toBe('test-assembly-id')
    expect(uppy.getState().plugins.Transloadit.assemblyStatus).toBeUndefined()
    expect(uppy.getState().plugins.Transloadit.lastAssemblyStatus?.ok).toBe(
      'ASSEMBLY_EXECUTING',
    )

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(cancelRequest).toHaveBeenCalledTimes(1)
    expect(uppy.getState().plugins.Transloadit.assemblyStatus).toBeUndefined()
  })

  // `assembly_finished` only says the assembly ended: the API sends it after a
  // cancellation and after a failure too. These cover both, plus the case where
  // the assembly is cancelled while the final-status request is in flight.
  const finishedStatus = {
    assembly_id: 'test-assembly-id',
    assembly_ssl_url:
      'https://api2.transloadit.com/assemblies/test-assembly-id',
    websocket_url: 'ws://localhost:8080',
    ok: 'ASSEMBLY_EXECUTING',
    uploads: [],
    results: {},
  }

  async function restoreConnectedAssembly(
    getStatus,
    { opts = { waitForEncoding: true }, saved = finishedStatus } = {},
  ) {
    network.use(
      http.get('https://api2.transloadit.com/assemblies/*', () =>
        HttpResponse.json(getStatus()),
      ),
    )
    const uppy = new Core()
    uppy.use(Transloadit, {
      ...opts,
      assemblyOptions: {
        params: { auth: { key: 'test-auth-key' }, template_id: 'test' },
      },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.cancelAssembly = () => Promise.resolve()
    uppy.emit('restored', {
      Transloadit: { assemblyResponse: saved },
    })
    await plugin.restored
    return { uppy, plugin, assembly: plugin.assembly }
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

  it('does not emit complete for an assembly cancelled mid-request', async () => {
    const status = { ...finishedStatus, ok: 'ASSEMBLY_COMPLETED' }
    const { uppy, assembly } = await restoreConnectedAssembly(() => status)
    const events = []
    uppy.on('transloadit:complete', () => events.push('complete'))

    uppy.cancelAll()
    assembly.emit('finished')
    await settle()

    expect(events).toEqual([])
  })

  it('completes a restored waitForMetadata upload saved as executing', async () => {
    // SSE advances `ok` to EXECUTING before the metadata is extracted, and
    // that status is what gets saved. After a reload the refetch must still
    // produce 'metadata', which is all `waitForMetadata` completes off.
    const completed = []
    const { uppy } = await restoreConnectedAssembly(() => finishedStatus, {
      opts: { waitForMetadata: true },
    })
    uppy.on('transloadit:complete', (a) => completed.push(a.ok))
    await settle()

    expect(completed).toEqual(['ASSEMBLY_EXECUTING'])
  })

  it('skips reserved files that have no id when restoring', async () => {
    const saved = {
      ...finishedStatus,
      uploads: [{ original_id: 'reserved', is_tus_file: true }],
    }
    const { plugin } = await restoreConnectedAssembly(() => saved, { saved })

    expect(plugin.getPluginState().files).toEqual({})
  })

  it('reports an error when the final-status request fails', async () => {
    // Without a terminal event the AssemblyWatcher never settles, and
    // `uppy.upload()` hangs.
    const { uppy, plugin, assembly } = await restoreConnectedAssembly(
      () => finishedStatus,
    )
    plugin.client.getAssemblyStatus = () => Promise.reject(new Error('offline'))
    const errors = []
    uppy.on('transloadit:assembly-error', (_status, error) =>
      errors.push(error.message),
    )

    assembly.emit('finished')
    await settle()

    expect(errors).toEqual(['offline'])
    expect(uppy.getState().plugins.Transloadit.error?.message).toBe('offline')
  })

  it('still emits complete when the assembly ended by cancellation', async () => {
    // `transloadit:complete` mirrors `assembly_finished`, which the API sends
    // on cancellation and failure too. Narrowing it to successes only would
    // silently strip terminal notifications from existing consumers, so the
    // event keeps firing and hands over the status to inspect.
    let status = { ...finishedStatus }
    const { uppy, assembly } = await restoreConnectedAssembly(() => status)
    const completed = []
    uppy.on('transloadit:complete', (a) => completed.push(a.ok))

    status = { ...finishedStatus, ok: 'ASSEMBLY_CANCELED' }
    assembly.emit('finished')
    await settle()

    expect(completed).toEqual(['ASSEMBLY_CANCELED'])
  })

  it('settles a metadata-only Assembly cancelled before metadata arrives', async () => {
    let status = { ...finishedStatus, ok: 'ASSEMBLY_UPLOADING' }
    const { uppy, plugin, assembly } = await restoreConnectedAssembly(
      () => status,
      {
        opts: { waitForMetadata: true },
        saved: status,
      },
    )
    const completed = vi.fn()
    uppy.on('transloadit:complete', completed)
    plugin.client.getAssemblyStatus = vi
      .fn()
      .mockRejectedValue(new Error('Unavailable'))

    status = { ...status, ok: 'ASSEMBLY_CANCELED' }
    assembly.updateStatus(status)

    await expect.poll(() => completed.mock.calls.length).toBe(1)
    expect(completed.mock.calls[0][0]).toEqual(status)
    expect(plugin.client.getAssemblyStatus).not.toHaveBeenCalled()
  })

  it('ignores status from an assembly that was replaced', async () => {
    const {
      uppy,
      plugin,
      assembly: first,
    } = await restoreConnectedAssembly(() => ({ ...finishedStatus }))

    const second = new Assembly(
      { ...finishedStatus, assembly_id: 'second-assembly' },
      new RateLimitedQueue(),
    )
    plugin.assembly = second
    expect(
      uppy.getState().plugins.Transloadit.assemblyStatus?.assembly_id,
    ).toBe('second-assembly')

    // The superseded assembly fails. Its status must not reach plugin state,
    // which is what happened while the setter only detached on clear.
    first.status = {
      ...finishedStatus,
      error: 'ASSEMBLY_CRASHED',
      message: 'boom',
    }

    const state = uppy.getState().plugins.Transloadit
    expect(state.assemblyStatus?.assembly_id).toBe('second-assembly')
    expect(state.lastAssemblyStatus?.error).toBeUndefined()
  })

  it('ignores the error of an assembly that is no longer current', async () => {
    const status = {
      assembly_id: 'test-assembly-id',
      assembly_ssl_url:
        'https://api2.transloadit.com/assemblies/test-assembly-id',
      websocket_url: 'ws://localhost:8080',
      ok: 'ASSEMBLY_EXECUTING',
      uploads: [],
      results: {},
    }
    network.use(
      http.get('https://api2.transloadit.com/assemblies/*', () =>
        HttpResponse.json(status),
      ),
    )

    const uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: {
        params: { auth: { key: 'test-auth-key' }, template_id: 'test' },
      },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.cancelAssembly = () => Promise.resolve()

    // Restoring is the cheapest way to get a fully connected assembly.
    uppy.emit('restored', { Transloadit: { assemblyResponse: status } })
    await plugin.restored
    const assembly = plugin.assembly
    expect(assembly).toBeDefined()

    uppy.cancelAll()
    expect(plugin.assembly).toBeUndefined()

    const errorEvents = []
    uppy.on('transloadit:assembly-error', () => errorEvents.push('error'))
    assembly.emit(
      'error',
      Object.assign(new Error('late failure'), { error: 'LATE' }),
    )

    // The stale assembly must not write over the cleared state, but the
    // event still has to fire so AssemblyWatcher can settle.
    expect(uppy.getState().plugins.Transloadit.error).toBeUndefined()
    expect(errorEvents).toEqual(['error'])
  })

  it('exposes the assembly error in plugin state', async () => {
    const status = {
      assembly_id: 'test-assembly-id',
      assembly_ssl_url:
        'https://api2.transloadit.com/assemblies/test-assembly-id',
      websocket_url: 'ws://localhost:8080',
      ok: 'ASSEMBLY_EXECUTING',
      uploads: [],
      results: {},
    }
    network.use(
      http.get('https://api2.transloadit.com/assemblies/*', () =>
        HttpResponse.json({
          ...status,
          ok: undefined,
          error: 'INVALID_FILE_META_DATA',
          message: 'One of the files is broken',
        }),
      ),
    )

    const uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: {
        params: { auth: { key: 'test-auth-key' }, template_id: 'test' },
      },
    })
    const plugin = uppy.getPlugin('Transloadit')
    expect(uppy.getState().plugins.Transloadit.error).toBeUndefined()

    // Restoring reconnects to the assembly and refetches its status, which
    // is the polling error path.
    uppy.emit('restored', { Transloadit: { assemblyResponse: status } })
    await plugin.restored

    const state = uppy.getState().plugins.Transloadit
    expect(state.error?.message).toBe('One of the files is broken')
    expect(state.error?.error).toBe('INVALID_FILE_META_DATA')
    // The live slot is gone; the error keeps the failure until a new
    // assembly starts.
    expect(state.assemblyStatus).toBeUndefined()

    plugin.assembly = new Assembly(status, new RateLimitedQueue())
    expect(uppy.getState().plugins.Transloadit.error).toBeUndefined()
  })

  it.each([
    [
      'http://api2.transloadit.com/companion',
      'https://api2.transloadit.com/companion',
    ],
    [
      'https://api2.transloadit.com.evil.example/companion',
      'https://api2.transloadit.com/companion',
    ],
    [
      'https://evil.example/companion',
      'https://api2.transloadit.com/companion',
    ],
    [
      'https://api2-hu123ab.transloadit.com/companion',
      'https://api2-hu123ab.transloadit.com/companion',
    ],
    [
      'https://api2-us-east-1.transloadit.com/companion/',
      'https://api2-us-east-1.transloadit.com/companion',
    ],
    [
      'https://api2-eu-west-1.transloadit.com/companion',
      'https://api2-eu-west-1.transloadit.com/companion',
      'https://api2-us-east-1.transloadit.com/companion',
    ],
    [
      'https://api2-eu-west-1.transloadit.com/companion/',
      'https://api2-eu-west-1.transloadit.com/companion',
      'https://api2-us-east-1.transloadit.com/companion/',
    ],
  ])(
    "reroutes remote files to companion_url %s only if it is Transloadit's",
    async (companionUrl, expected, startUrl = 'https://api2.transloadit.com/companion') => {
      // Keep the Assembly offline: no EventSource, status polling or error beacon
      using _connect = vi
        .spyOn(Assembly.prototype, 'connect')
        .mockImplementation(() => {})
      using uppy = new Core()
      uppy.use(Transloadit, {
        assemblyOptions: {
          params: { auth: { key: 'key' }, template_id: 'id' },
        },
      })
      uppy.registerRequestClient('companion', {
        uploadRemoteFile: () => new Promise(() => {}),
      })
      uppy.getPlugin('Transloadit').client.createAssembly = () =>
        Promise.resolve({
          ok: 'ASSEMBLY_UPLOADING',
          assembly_id: 'a1',
          assembly_ssl_url: 'https://api2.transloadit.com/assemblies/a1',
          tus_url: 'https://api2.transloadit.com/resumable/files/',
          companion_url: companionUrl,
        })
      uppy.getPlugin('Transloadit').client.cancelAssembly = () =>
        Promise.resolve()
      const id = uppy.addFile({
        source: 'Dropbox',
        name: 'remote.txt',
        data: { size: 1 },
        isRemote: true,
        remote: {
          requestClientId: 'companion',
          companionUrl: startUrl,
          url: `${startUrl.replace(/\/$/, '')}/dropbox/get/x`,
        },
      })

      // Fires right before #prepareUpload stores and connects the Assembly, so
      // cancelAll() below sees it.
      const prepared = new Promise((resolve) =>
        uppy.once('preprocess-complete', resolve),
      )
      uppy.upload().catch(() => {})
      await prepared

      const { remote } = uppy.getFile(id)
      expect(remote.companionUrl).toBe(expected)
      expect(remote.url).toBe(`${expected}/dropbox/get/x`)
      uppy.cancelAll()
    },
  )

  it('clears stale tus uploadUrl when retrying into a new Assembly (#7047)', async () => {
    using _connect = vi
      .spyOn(Assembly.prototype, 'connect')
      .mockImplementation(() => {})

    let assemblyCount = 0
    const requests = []

    network.use(
      http.post('https://api2.transloadit.com/assemblies', () => {
        assemblyCount += 1
        const id = `assembly-${assemblyCount}`
        return HttpResponse.json({
          ok: 'ASSEMBLY_UPLOADING',
          assembly_id: id,
          assembly_url: `http://api2.transloadit.com/assemblies/${id}`,
          assembly_ssl_url: `https://api2.transloadit.com/assemblies/${id}`,
          websocket_url: 'ws://localhost:8080',
          tus_url: `http://tus-${assemblyCount}.example/resumable/files/`,
        })
      }),
      http.post('http://tus-1.example/resumable/files/', () => {
        requests.push('POST tus-1')
        return new HttpResponse(null, {
          status: 201,
          headers: {
            Location: 'http://tus-1.example/resumable/files/upload-1',
            'Upload-Offset': '0',
            'Tus-Resumable': '1.0.0',
          },
        })
      }),
      http.head('http://tus-1.example/resumable/files/upload-1', () => {
        requests.push('HEAD tus-1/upload-1')
        return new HttpResponse(null, {
          status: 200,
          headers: {
            'Upload-Offset': '0',
            'Upload-Length': '5',
            'Tus-Resumable': '1.0.0',
          },
        })
      }),
      http.patch('http://tus-1.example/resumable/files/upload-1', () => {
        requests.push('PATCH tus-1/upload-1')
        // 400 fails immediately without tus-js-client internal retries
        return new HttpResponse('bad request', { status: 400 })
      }),
      http.post('http://tus-2.example/resumable/files/', () => {
        requests.push('POST tus-2')
        return new HttpResponse(null, {
          status: 201,
          headers: {
            Location: 'http://tus-2.example/resumable/files/upload-2',
            'Upload-Offset': '0',
            'Tus-Resumable': '1.0.0',
          },
        })
      }),
      http.patch(
        'http://tus-2.example/resumable/files/upload-2',
        async ({ request }) => {
          requests.push('PATCH tus-2/upload-2')
          const body = await request.arrayBuffer()
          return new HttpResponse(null, {
            status: 204,
            headers: {
              'Upload-Offset': String(body.byteLength),
              'Tus-Resumable': '1.0.0',
            },
          })
        },
      ),
    )

    using uppy = new Core()
    uppy.use(Transloadit, {
      waitForEncoding: false,
      waitForMetadata: false,
      retryDelays: [],
      assemblyOptions: {
        params: { auth: { key: 'test-key' }, template_id: 'test-template' },
      },
    })

    const fileId = uppy.addFile({
      source: 'test',
      name: 'photo.jpg',
      data: new File([new Uint8Array([1, 2, 3, 4, 5])], 'photo.jpg', {
        type: 'image/jpeg',
      }),
    })

    // First attempt creates upload-1 on Assembly 1 and fails on PATCH
    const firstResult = await uppy.upload()
    expect(firstResult?.failed).toHaveLength(1)
    expect(uppy.getFile(fileId).tus?.uploadUrl).toBe(
      'http://tus-1.example/resumable/files/upload-1',
    )

    // Retry creates Assembly 2 and must start a fresh tus upload at tus-2
    const retryResult = await uppy.retryAll()
    expect(retryResult?.successful).toHaveLength(1)
    expect(retryResult?.failed).toHaveLength(0)
    expect(requests).toEqual([
      'POST tus-1',
      'PATCH tus-1/upload-1',
      'POST tus-2',
      'PATCH tus-2/upload-2',
    ])
    expect(uppy.getFile(fileId).tus?.uploadUrl).toBe(
      'http://tus-2.example/resumable/files/upload-2',
    )
  })

  it('preserves tus uploadUrl when restoring an existing Assembly via Golden Retriever', async () => {
    using _connect = vi
      .spyOn(Assembly.prototype, 'connect')
      .mockImplementation(() => {})
    using _update = vi
      .spyOn(Assembly.prototype, 'update')
      .mockImplementation(() => Promise.resolve())

    const requests = []
    network.use(
      http.head('http://tus-restored.example/resumable/files/saved-1', () => {
        requests.push('HEAD tus-restored/saved-1')
        return new HttpResponse(null, {
          status: 200,
          headers: {
            'Upload-Offset': '2',
            'Upload-Length': '5',
            'Tus-Resumable': '1.0.0',
          },
        })
      }),
      http.patch(
        'http://tus-restored.example/resumable/files/saved-1',
        async ({ request }) => {
          requests.push('PATCH tus-restored/saved-1')
          const body = await request.arrayBuffer()
          return new HttpResponse(null, {
            status: 204,
            headers: {
              'Upload-Offset': String(2 + body.byteLength),
              'Tus-Resumable': '1.0.0',
            },
          })
        },
      ),
    )

    using uppy = new Core()
    uppy.use(Transloadit, {
      waitForEncoding: false,
      waitForMetadata: false,
      retryDelays: [],
      assemblyOptions: {
        params: { auth: { key: 'test-key' }, template_id: 'test-template' },
      },
    })

    const fileId = uppy.addFile({
      source: 'test',
      name: 'photo.jpg',
      data: new File([new Uint8Array([1, 2, 3, 4, 5])], 'photo.jpg', {
        type: 'image/jpeg',
      }),
    })
    uppy.setFileState(fileId, {
      tus: {
        endpoint: 'http://tus-restored.example/resumable/files/',
        uploadUrl: 'http://tus-restored.example/resumable/files/saved-1',
      },
    })

    // Simulate Golden Retriever restoring the previous Assembly
    uppy.emit('restored', {
      Transloadit: {
        assemblyResponse: {
          ok: 'ASSEMBLY_UPLOADING',
          assembly_id: 'restored-assembly',
          assembly_url:
            'http://api2.transloadit.com/assemblies/restored-assembly',
          assembly_ssl_url:
            'https://api2.transloadit.com/assemblies/restored-assembly',
          websocket_url: 'ws://localhost:8080',
          tus_url: 'http://tus-restored.example/resumable/files/',
        },
      },
    })

    const result = await uppy.upload()
    expect(result?.successful).toHaveLength(1)
    expect(requests).toEqual([
      'HEAD tus-restored/saved-1',
      'PATCH tus-restored/saved-1',
    ])
  })

  it('matches a non-tus Assembly upload without tus_upload_url by name and size', async () => {
    using _connect = vi
      .spyOn(Assembly.prototype, 'connect')
      .mockImplementation(() => {})

    let releaseTus
    const tusHold = new Promise((resolve) => {
      releaseTus = resolve
    })
    network.use(
      http.post('http://tus-nontus.example/resumable/files/', async () => {
        await tusHold
        return new HttpResponse('stopped', { status: 400 })
      }),
    )

    using uppy = new Core()
    uppy.use(Transloadit, {
      waitForEncoding: false,
      waitForMetadata: false,
      retryDelays: [],
      assemblyOptions: {
        params: { auth: { key: 'test-key' }, template_id: 'test-template' },
      },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = () =>
      Promise.resolve({
        ok: 'ASSEMBLY_UPLOADING',
        assembly_id: 'a-nontus',
        assembly_url: 'http://api2.transloadit.com/assemblies/a-nontus',
        assembly_ssl_url: 'https://api2.transloadit.com/assemblies/a-nontus',
        tus_url: 'http://tus-nontus.example/resumable/files/',
      })
    plugin.client.cancelAssembly = () => Promise.resolve()

    const firstId = uppy.addFile({
      source: 'test',
      name: 'first.jpg',
      data: new File([new Uint8Array(3)], 'first.jpg', { type: 'image/jpeg' }),
    })
    const secondId = uppy.addFile({
      source: 'test',
      name: 'second.jpg',
      data: new File([new Uint8Array(5)], 'second.jpg', { type: 'image/jpeg' }),
    })

    const started = new Promise((resolve) => uppy.once('upload-start', resolve))
    const uploadPromise = uppy.upload().catch(() => {})
    await started

    // Neither freshly attached file should carry uploadUrl
    expect(uppy.getFile(firstId).tus.uploadUrl).toBeUndefined()
    expect(uppy.getFile(secondId).tus.uploadUrl).toBeUndefined()

    // A non-tus upload has no tus_upload_url, which must not match first.jpg's
    // missing uploadURL; it must match second.jpg by name and size
    plugin.assembly.emit('upload', {
      id: 'tl-file-2',
      name: 'second.jpg',
      size: 5,
      is_tus_file: false,
    })

    expect(plugin.getPluginState().files['tl-file-2']?.id).toBe(secondId)
    releaseTus()
    await uploadPromise
  })

  it('skips unmatched uploads without tus_upload_url when restoring an Assembly', async () => {
    using _connect = vi
      .spyOn(Assembly.prototype, 'connect')
      .mockImplementation(() => {})
    using _update = vi
      .spyOn(Assembly.prototype, 'update')
      .mockResolvedValue(undefined)

    using uppy = new Core()
    uppy.use(Transloadit, {
      waitForEncoding: false,
      waitForMetadata: false,
      assemblyOptions: {
        params: { auth: { key: 'test-key' }, template_id: 'test-template' },
      },
    })

    uppy.addFile({
      source: 'test',
      name: 'remaining.jpg',
      data: new File([new Uint8Array(3)], 'remaining.jpg', {
        type: 'image/jpeg',
      }),
    })

    const plugin = uppy.getPlugin('Transloadit')
    uppy.emit('restored', {
      [plugin.id]: {
        assemblyResponse: {
          ok: 'ASSEMBLY_EXECUTING',
          assembly_id: 'restored-assembly',
          assembly_ssl_url: 'https://api2.transloadit.com/assemblies/restored',
          uploads: [
            {
              id: 'tl-unmatched',
              name: 'removed.jpg',
              size: 99,
              is_tus_file: false,
            },
          ],
          results: {},
        },
      },
    })

    await expect(plugin.restored).resolves.toBeUndefined()
    expect(plugin.getPluginState().files['tl-unmatched']).toBeUndefined()
  })

  it('clears stale tus uploadUrl on remote files when creating a new Assembly', async () => {
    using _connect = vi
      .spyOn(Assembly.prototype, 'connect')
      .mockImplementation(() => {})

    let capturedCompanionArgs
    using uppy = new Core()
    uppy.use(Transloadit, {
      waitForEncoding: false,
      waitForMetadata: false,
      assemblyOptions: {
        params: { auth: { key: 'test-key' }, template_id: 'test-template' },
      },
    })
    uppy.registerRequestClient('companion', {
      uploadRemoteFile: (_file, args) => {
        capturedCompanionArgs = args
        return Promise.resolve()
      },
    })
    uppy.getPlugin('Transloadit').client.createAssembly = () =>
      Promise.resolve({
        ok: 'ASSEMBLY_UPLOADING',
        assembly_id: 'a-remote-2',
        assembly_url: 'http://api2.transloadit.com/assemblies/a-remote-2',
        assembly_ssl_url: 'https://api2.transloadit.com/assemblies/a-remote-2',
        tus_url: 'http://tus-remote-2.example/resumable/files/',
      })

    const id = uppy.addFile({
      source: 'Dropbox',
      name: 'remote.txt',
      data: { size: 10 },
      isRemote: true,
      remote: {
        requestClientId: 'companion',
        companionUrl: 'https://api2.transloadit.com/companion',
        url: 'https://api2.transloadit.com/companion/dropbox/get/x',
      },
    })
    uppy.setFileState(id, {
      tus: {
        endpoint: 'http://tus-remote-1.example/resumable/files/',
        uploadUrl: 'http://tus-remote-1.example/resumable/files/old-remote',
      },
    })

    await uppy.upload()

    expect(capturedCompanionArgs.endpoint).toBe(
      'http://tus-remote-2.example/resumable/files/',
    )
    expect(capturedCompanionArgs.uploadUrl).toBeUndefined()
  })

  describe('retrying after a failed Assembly', () => {
    const api = 'https://api2.transloadit.com/assemblies'
    const tusUrl = 'https://tus.example/files/'

    /**
     * Mocks Transloadit and tus. An Assembly ends once it
     * has all the files it expects: the first one fails, later ones complete.
     * `requests` lists what was sent, `rejectTusUpload` makes an upload fail.
     * With `importFromUploadURLs`, a stand-in for XHR or S3 stores the files.
     */
    function setup({
      importFromUploadURLs = false,
      rejectTusUpload = () => false,
    } = {}) {
      const requests = []
      const assemblies = []
      const tusUploads = []
      const getStatus = (id) => {
        const { expected, files } = assemblies[id - 1]
        const url = `${api}/${id}`
        const status = {
          assembly_id: id,
          assembly_url: url,
          assembly_ssl_url: url,
          tus_url: tusUrl,
          websocket_url: 'ws://localhost:8080',
          uploads: [],
          results: {},
        }
        if (files.length < expected)
          return { ...status, ok: 'ASSEMBLY_UPLOADING' }
        return id === '1'
          ? { ...status, error: 'ENCODE_ERROR', message: 'encoding failed' }
          : { ...status, ok: 'ASSEMBLY_COMPLETED' }
      }
      network.use(
        http.post(api, async ({ request }) => {
          const body = await request.formData()
          const expected = Number(body.get('num_expected_upload_files'))
          assemblies.push({ expected, files: [] })
          return HttpResponse.json(getStatus(String(assemblies.length)))
        }),
        http.get(`${api}/:id`, ({ params }) =>
          HttpResponse.json(getStatus(params.id)),
        ),
        http.post(`${api}/:id/reserve_file`, () => HttpResponse.json({})),
        http.post(`${api}/:id/add_file`, ({ params, request }) => {
          const { searchParams } = new URL(request.url)
          const name = searchParams.get('filename')
          requests.push(`import ${searchParams.get('s3Url')} to ${params.id}`)
          assemblies[params.id - 1].files.push(name)
          return HttpResponse.json({})
        }),
        http.post(tusUrl, ({ request }) => {
          const meta = Object.fromEntries(
            request.headers
              .get('upload-metadata')
              .split(',')
              .map((entry) => entry.split(' '))
              .map(([key, value]) => [key, atob(value ?? '')]),
          )
          tusUploads.push({
            name: meta.filename,
            assembly: meta.assembly_url.split('/').at(-1),
          })
          return new HttpResponse(null, {
            status: 201,
            headers: { Location: `${tusUrl}${tusUploads.length - 1}` },
          })
        }),
        http.patch(`${tusUrl}:index`, async ({ params, request }) => {
          const { name, assembly } = tusUploads[params.index]
          if (await rejectTusUpload(name, assembly)) {
            return new HttpResponse(null, { status: 400 })
          }
          const { byteLength } = await request.arrayBuffer()
          requests.push(`upload ${name} to ${assembly}`)
          assemblies[assembly - 1].files.push(name)
          return new HttpResponse(null, {
            status: 204,
            headers: { 'Upload-Offset': String(byteLength) },
          })
        }),
      )

      // Poll the status right away instead of waiting for SSE or the interval.
      const connect = vi
        .spyOn(Assembly.prototype, 'connect')
        .mockImplementation(function poll() {
          this.pollInterval = setInterval(() => this.update(), 20)
        })

      const uppy = new Core()
      uppy.use(Transloadit, {
        waitForEncoding: true,
        importFromUploadURLs,
        retryDelays: [],
        assemblyOptions: {
          params: { auth: { key: 'test-key' }, template_id: 'test-template' },
        },
      })
      if (importFromUploadURLs) {
        uppy.addUploader((fileIDs) => {
          const files = filterFilesToUpload(uppy.getFilesByIds(fileIDs))
          uppy.emit('upload-start', files)
          for (const file of files) {
            requests.push(`store ${file.name}`)
            uppy.emit('upload-success', file, {
              status: 200,
              uploadURL: `https://storage.example/${file.name}`,
            })
          }
        })
      }
      return {
        uppy,
        requests,
        assemblies,
        addFile: (name) =>
          uppy.addFile({
            source: 'test',
            name,
            data: new File(['12345'], name, { type: 'text/plain' }),
          }),
        [Symbol.dispose]() {
          uppy.destroy()
          connect.mockRestore()
        },
      }
    }

    it.each([
      ['retryAll() with one file', ['a'], (uppy) => uppy.retryAll()],
      ['retryAll() with several files', ['a', 'b'], (uppy) => uppy.retryAll()],
      ['retryUpload()', ['a'], (uppy, id) => uppy.retryUpload(id)],
      ['upload()', ['a'], (uppy) => uppy.upload()],
    ])('uploads to the new Assembly: %s', async (_, names, retry) => {
      using test = setup()
      const { uppy, requests } = test
      const [id] = names.map(test.addFile)

      const first = await uppy.upload()
      expect(first.failed).toHaveLength(names.length)
      expect(uppy.getFile(id).progress.uploadComplete).toBe(true)
      requests.length = 0

      const second = await retry(uppy, id)
      expect(second.failed).toEqual([])
      expect(second.successful).toHaveLength(names.length)
      expect(second.transloadit[0].assembly_id).toBe('2')
      expect(requests.sort()).toEqual(
        names.map((name) => `upload ${name} to 2`),
      )
    })

    it('retries one of several files without touching the others', async () => {
      using test = setup()
      const { uppy, requests } = test
      const [a, b] = ['a', 'b'].map(test.addFile)
      await uppy.upload()
      requests.length = 0

      const result = await uppy.retryUpload(a)
      expect(result.successful.map((file) => file.id)).toEqual([a])
      expect(requests).toEqual(['upload a to 2'])
      expect(uppy.getFile(b).error).toBe('encoding failed')
      expect(uppy.getFile(b).progress.uploadComplete).toBe(true)
    })

    it('uploads finished and unfinished files of the failed Assembly', async () => {
      const assemblyFailed = Promise.withResolvers()
      using test = setup({
        // Upload `b` fails only after the Assembly did.
        rejectTusUpload: async (name, assembly) => {
          if (name !== 'b' || assembly !== '1') return false
          await assemblyFailed.promise
          return true
        },
      })
      const { uppy, requests, assemblies } = test
      const [a, b] = ['a', 'b'].map(test.addFile)
      uppy.once('transloadit:assembly-created', () => {
        // Fail as soon as `a` is there.
        assemblies[0].expected = 1
      })
      uppy.once('transloadit:assembly-error', () => assemblyFailed.resolve())

      const first = await uppy.upload()
      expect(first.failed).toHaveLength(2)
      expect(uppy.getFile(a).progress.uploadComplete).toBe(true)
      expect(uppy.getFile(b).progress.uploadComplete).toBe(false)
      requests.length = 0

      const second = await uppy.retryAll()
      expect(second.successful).toHaveLength(2)
      expect(requests.sort()).toEqual(['upload a to 2', 'upload b to 2'])
    })

    it('imports stored files without uploading them again with importFromUploadURLs', async () => {
      using test = setup({ importFromUploadURLs: true })
      const { uppy, requests } = test
      for (const name of ['a', 'b']) test.addFile(name)

      const first = await uppy.upload()
      expect(first.failed).toHaveLength(2)
      requests.length = 0

      const second = await uppy.retryAll()
      expect(second.successful).toHaveLength(2)
      expect(requests.sort()).toEqual([
        'import https://storage.example/a to 2',
        'import https://storage.example/b to 2',
      ])
    })

    it('still imports the other files when one is removed while files are reserved', async () => {
      using test = setup({ importFromUploadURLs: true })
      const { uppy, requests } = test
      const [a] = ['a', 'b'].map(test.addFile)
      const { capabilities } = uppy.getState()
      uppy.setState({
        capabilities: { ...capabilities, individualCancellation: true },
      })
      await uppy.upload()
      requests.length = 0

      network.use(
        http.post(`${api}/2/reserve_file`, () => {
          if (uppy.getFile(a)) uppy.removeFile(a)
          return HttpResponse.json({})
        }),
      )
      // Not awaited: an Assembly keeps waiting for a removed file, on a first
      // upload too.
      uppy.retryAll()
      await vi.waitFor(() =>
        expect(requests).toEqual(['import https://storage.example/b to 2']),
      )
      expect(uppy.getFiles().map((file) => file.error)).toEqual([null])
    })

    it.each([
      [false, ['upload b to 2']],
      [true, ['store b', 'import https://storage.example/b to 2']],
    ])(
      'does not send finished files again when restoring an Assembly (#5930), importFromUploadURLs: %s',
      async (importFromUploadURLs, expected) => {
        using test = setup({ importFromUploadURLs })
        const { uppy, requests, assemblies } = test
        const [a, b] = ['a', 'b'].map(test.addFile)
        // The mocked API fails Assembly 1, so restore number 2.
        assemblies.push(
          { expected: 0, files: [] },
          { expected: 2, files: ['a'] },
        )
        const url = `${api}/2`
        uppy.setFileState(a, {
          isRestored: true,
          transloadit: { assembly: '2' },
          uploadURL: 'https://storage.example/a',
          progress: {
            uploadStarted: 1,
            uploadComplete: true,
            percentage: 100,
            bytesUploaded: 5,
            bytesTotal: 5,
          },
        })
        uppy.setFileState(b, {
          isRestored: true,
          transloadit: { assembly: '2' },
          meta: { ...uppy.getFile(b).meta, assembly_url: url, filename: 'b' },
          tus: { endpoint: tusUrl },
        })
        // Also run the preprocessor, which must keep using this Assembly.
        uppy.setState({
          currentUploads: { saved: { fileIDs: [a, b], step: 0, result: {} } },
        })
        uppy.emit('restored', {
          Transloadit: {
            assemblyResponse: {
              ok: 'ASSEMBLY_UPLOADING',
              assembly_id: '2',
              assembly_url: url,
              assembly_ssl_url: url,
              tus_url: tusUrl,
              websocket_url: 'ws://localhost:8080',
              uploads: [],
              results: {},
            },
          },
        })

        const result = await uppy.restore('saved')
        expect(result.successful).toHaveLength(2)
        expect(requests).toEqual(expected)
        expect(assemblies).toHaveLength(2)
      },
    )
  })
})
