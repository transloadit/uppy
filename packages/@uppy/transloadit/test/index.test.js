import '@uppy-dev/msw-setup'

import { network } from 'virtual:msw'
import Core, { BasePlugin } from '@uppy/core'
import { RateLimitedQueue } from '@uppy/core/utils'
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

/**
 * What a UI plugin renders: it renders the state of the last `update()`,
 * which may be older than `getState()`.
 */
class Rendered extends BasePlugin {
  id = 'Rendered'
  type = 'presenter'
  update(state) {
    this.state = state
  }
}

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

  it('fails a retried file and allows new uploads when fetching Assembly options fails', async () => {
    const uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: () => Promise.reject(new Error('signing unavailable')),
    })
    const id = uppy.addFile({
      source: 'test',
      name: 'abc',
      data: new Uint8Array(100),
    })
    uppy.setFileState(id, { error: 'earlier failure' })

    // Unlike upload(), a retry has no error event to fall back on.
    await expect(uppy.retryUpload(id)).rejects.toThrow('signing unavailable')

    expect(uppy.getFile(id).error).toBe('signing unavailable')
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  /** A status for the Assembly `id`, as Transloadit reports it while uploading. */
  const assemblyStatus = (id) => ({
    assembly_id: id,
    ok: 'ASSEMBLY_UPLOADING',
    assembly_ssl_url: `https://api2.transloadit.com/assemblies/${id}`,
    tus_url: 'https://api2.transloadit.com/resumable/files/',
    websocket_url: 'https://api2.transloadit.com/ws',
    uploads: [],
    results: {},
  })

  /** Lets an Assembly connect: no live updates, its status on every poll. */
  function serveAssemblies() {
    network.use(
      http.get(
        'https://api2.transloadit.com/ws',
        () => new HttpResponse(null, { status: 204 }),
      ),
      http.get('https://api2.transloadit.com/assemblies/:id', ({ params }) =>
        HttpResponse.json(assemblyStatus(params.id)),
      ),
    )
  }

  /** One deferred `assemblyOptions()` per upload, answered by the test. */
  function deferredSignings(count) {
    const signings = Array.from({ length: count }, () =>
      Promise.withResolvers(),
    )
    const signer = {
      signings,
      calls: 0,
      assemblyOptions: () => signings[signer.calls++].promise,
    }
    return signer
  }

  it('cancels the Assembly of an upload cancelled while it was being created', async () => {
    const creating = Promise.withResolvers()
    const uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(() => creating.promise)
    plugin.client.cancelAssembly = vi.fn(async () => {})
    const file = { source: 'test', name: 'same.txt', data: new Blob(['same']) }
    const id = uppy.addFile(file)

    const upload = uppy.upload()
    await vi.waitFor(() =>
      expect(plugin.client.createAssembly).toHaveBeenCalledOnce(),
    )
    uppy.cancelAll()
    // Added again, the same file has the same id as the one just removed.
    expect(uppy.addFile(file)).toBe(id)
    const status = assemblyStatus('A1')
    creating.resolve(status)
    await upload

    // Nothing for the next batch to reuse, and the new file is not bound to it.
    expect(plugin.client.cancelAssembly).toHaveBeenCalledWith(status)
    expect(plugin.assembly).toBeUndefined()
    expect(uppy.getFile(id).transloadit).toBeUndefined()
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  it('reports nothing for a cancelled attempt whose options fail, leaving a newer upload of the same file alone', async () => {
    const signer = deferredSignings(2)
    const { signings } = signer
    const uppy = new Core()
    uppy.use(Transloadit, { assemblyOptions: signer.assemblyOptions })
    const file = { source: 'test', name: 'same.txt', data: new Blob(['same']) }
    const id = uppy.addFile(file)

    const first = uppy.upload()
    uppy.cancelAll()
    expect(uppy.addFile(file)).toBe(id)
    const second = uppy.upload()
    await vi.waitFor(() => expect(signer.calls).toBe(2))
    signings[0].reject(new Error('signing unavailable'))
    await first

    // The file now belongs to the second upload, which is still preparing.
    expect(uppy.getFile(id).error).toBeFalsy()
    expect(uppy.getState().allowNewUpload).toBe(false)
    expect(Object.keys(uppy.getState().currentUploads)).toHaveLength(1)

    uppy.cancelAll()
    signings[1].resolve({ params: { auth: { key: 'k' }, template_id: 't' } })
    await second
  })

  it("leaves a newer upload's Assembly alone when cancelling one whose files were reserved", async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    let created = 0
    plugin.client.createAssembly = vi.fn(async () =>
      assemblyStatus(`A${++created}`),
    )
    const reserving = Promise.withResolvers()
    plugin.client.reserveFile = vi
      .fn()
      .mockImplementationOnce(() => reserving.promise)
      .mockResolvedValue(undefined)
    plugin.client.cancelAssembly = vi.fn(async () => {})
    const cancelled = vi.fn()
    uppy.on('transloadit:assembly-cancelled', cancelled)
    // Keep the newer upload in its upload step, as a real uploader would.
    const uploading = Promise.withResolvers()
    uppy.addUploader(() => uploading.promise)
    const file = { source: 'test', name: 'same.txt', data: new Blob(['same']) }
    uppy.addFile(file)

    const first = uppy.upload()
    await vi.waitFor(() =>
      expect(plugin.client.reserveFile).toHaveBeenCalledOnce(),
    )
    uppy.cancelAll()
    uppy.addFile(file)
    const second = uppy.upload()
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A2'),
    )
    reserving.resolve()
    await first

    // A1 is cancelled on the server, and announced so as its creation was.
    const ids = (mock) => mock.mock.calls.map(([status]) => status.assembly_id)
    expect(ids(plugin.client.cancelAssembly)).toEqual(['A1'])
    expect(ids(cancelled)).toEqual(['A1'])
    expect(plugin.assembly?.status.assembly_id).toBe('A2')

    uppy.cancelAll()
    uploading.resolve()
    await second.catch(() => {})
  })

  it('cancels the Assembly of an upload whose reservation fails after it was cancelled', async () => {
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    const reserving = Promise.withResolvers()
    plugin.client.reserveFile = vi.fn(() => reserving.promise)
    plugin.client.cancelAssembly = vi.fn(async () => {})
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })

    const upload = uppy.upload()
    await vi.waitFor(() =>
      expect(plugin.client.reserveFile).toHaveBeenCalledOnce(),
    )
    uppy.cancelAll()
    reserving.reject(new Error('reservation failed'))
    await upload

    expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()
    expect(plugin.client.cancelAssembly.mock.calls[0][0].assembly_id).toBe('A1')
    expect(plugin.assembly).toBeUndefined()
  })

  it('cancels the Assembly of an upload whose reservation fails', async () => {
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(() =>
      Promise.reject(new Error('reservation failed')),
    )
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    const failures = vi.fn()
    uppy.on('upload-error', failures)
    const a = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const b = uppy.addFile({
      source: 'test',
      name: 'b.txt',
      data: new Blob(['b']),
    })

    await expect(uppy.upload()).rejects.toThrow('reservation failed')

    expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()
    expect(plugin.client.cancelAssembly.mock.calls[0][0].assembly_id).toBe('A1')
    // Each file fails once, with the error it failed with.
    expect(
      failures.mock.calls.map(([file, error]) => [file.id, error.message]),
    ).toEqual([
      [a, 'reservation failed'],
      [b, 'reservation failed'],
    ])
  })

  it('does not hand an Assembly being cancelled to an upload started meanwhile', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      // The test's uploader instead of Transloadit's own Tus one.
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    let created = 0
    plugin.client.createAssembly = vi.fn(async () =>
      assemblyStatus(`A${++created}`),
    )
    plugin.client.reserveFile = vi.fn(async () => {})
    const deleting = Promise.withResolvers()
    plugin.client.cancelAssembly = vi.fn(() => deleting.promise)
    const cancelled = vi.fn()
    uppy.on('transloadit:assembly-cancelled', cancelled)
    const uploading = Promise.withResolvers()
    uppy.addUploader(() => uploading.promise)
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })

    const first = uppy.upload()
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A1'),
    )
    const old = plugin.assembly
    // Cancelled, and a new upload starts before the cancel request returns.
    uppy.cancelAll()
    uppy.addFile({ source: 'test', name: 'b.txt', data: new Blob(['b']) })
    const second = uppy.upload()
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A2'),
    )
    deleting.resolve()
    await vi.waitFor(() => expect(cancelled).toHaveBeenCalledOnce())

    expect(cancelled.mock.calls[0][0].assembly_id).toBe('A1')
    expect(plugin.assembly?.status.assembly_id).toBe('A2')
    // The new upload still runs: nothing may be added yet.
    expect(uppy.getState().allowNewUpload).toBe(false)

    const newer = plugin.assembly
    uppy.cancelAll()
    uploading.resolve()
    await Promise.allSettled([first, second])
    old.close()
    newer.close()
  })

  it('cancels an Assembly whose upload is cancelled as the Assembly is announced', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.cancelAssembly = vi.fn(async () => {})
    const cancelled = vi.fn()
    uppy.on('transloadit:assembly-cancelled', cancelled)
    // An app that cancels as soon as it hears of the Assembly.
    uppy.once('transloadit:assembly-created', () => uppy.cancelAll())
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })

    await uppy.upload()

    expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()
    expect(cancelled.mock.calls[0]?.[0].assembly_id).toBe('A1')
    expect(plugin.assembly).toBeUndefined()
    plugin.assembly?.close()
  })

  it("keeps a running retry's Assembly when an upload's options fail", async () => {
    serveAssemblies()
    const signer = deferredSignings(2)
    const { signings } = signer
    const uppy = new Core()
    uppy.use(Transloadit, {
      // The test's uploader instead of Transloadit's own Tus one.
      importFromUploadURLs: true,
      assemblyOptions: signer.assemblyOptions,
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('R1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    const uploading = Promise.withResolvers()
    uppy.addUploader(() => uploading.promise)
    uppy.addFile({ source: 'test', name: 'new.txt', data: new Blob(['new']) })
    const failed = uppy.addFile({
      source: 'test',
      name: 'failed.txt',
      data: new Blob(['failed']),
    })
    // Uploaded once before, so upload() leaves it out.
    uppy.setFileState(failed, {
      progress: { ...uppy.getFile(failed).progress, uploadStarted: 1 },
    })

    const upload = uppy.upload()
    await vi.waitFor(() => expect(signer.calls).toBe(1))
    uppy.setFileState(failed, { error: 'earlier failure' })
    const retry = uppy.retryUpload(failed)
    await vi.waitFor(() => expect(signer.calls).toBe(2))
    signings[1].resolve({ params: { auth: { key: 'k' }, template_id: 't' } })
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('R1'),
    )
    const running = plugin.assembly

    // upload() fails, and core reports that again once it drops the upload.
    signings[0].reject(new Error('signing unavailable'))
    await expect(upload).rejects.toThrow('signing unavailable')

    expect(plugin.assembly).toBe(running)
    expect(running.closed).toBe(false)
    expect(uppy.getState().allowNewUpload).toBe(false)

    uppy.cancelAll()
    uploading.resolve()
    await retry.catch(() => {})
  })

  it('allows new uploads when two retries fail to sign at once', async () => {
    const signer = deferredSignings(2)
    const { signings } = signer
    const uppy = new Core()
    uppy.use(Transloadit, { assemblyOptions: signer.assemblyOptions })
    uppy.getPlugin('Transloadit').client.createAssembly = vi.fn()
    const ids = ['a.txt', 'b.txt'].map((name) => {
      const id = uppy.addFile({ source: 'test', name, data: new Blob([name]) })
      uppy.setFileState(id, { error: 'earlier failure' })
      return id
    })
    const retries = ids.map((id) => uppy.retryUpload(id))
    await vi.waitFor(() => expect(signer.calls).toBe(2))
    expect(uppy.getState().allowNewUpload).toBe(false)
    // What admission is once core drops the first of them.
    const atDrop = []
    uppy.on('state-update', (prev, next) => {
      const count = (state) => Object.keys(state.currentUploads).length
      if (count(next) < count(prev)) atDrop.push(next.allowNewUpload)
    })

    // Both fail in the same turn: each sees the other still running.
    signings[0].reject(new Error('signing unavailable'))
    signings[1].reject(new Error('signing unavailable'))
    await Promise.allSettled(retries)

    // Open as they end, not only once core has dropped them.
    expect(atDrop[0]).toBe(true)
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  it('creates no Assembly for an upload without files cancelled while its options were fetched', async () => {
    const signing = Promise.withResolvers()
    const uppy = new Core()
    uppy.use(Transloadit, { assemblyOptions: () => signing.promise })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))

    // A Template that imports its own inputs uploads no files.
    const upload = uppy.upload()
    await vi.waitFor(() => expect(uppy.getState().allowNewUpload).toBe(false))
    // With no files to remove, cancelAll() leaves the upload in place.
    uppy.cancelAll()
    signing.resolve({ params: { auth: { key: 'k' }, template_id: 't' } })
    await upload.catch(() => {})

    expect(plugin.client.createAssembly).not.toHaveBeenCalled()
    expect(plugin.assembly).toBeUndefined()
  })

  /**
   * An upload without files waits for its signing, is cancelled (core keeps
   * it in `currentUploads`), and a newer upload of `b.txt` starts. The
   * uploader holds files until `release()`; an upload without files passes.
   */
  async function cancelFilelessThenUploadAgain() {
    serveAssemblies()
    const signer = deferredSignings(2)
    const uppy = new Core()
    uppy.use(Transloadit, {
      // The test's uploader instead of Transloadit's own Tus one.
      importFromUploadURLs: true,
      assemblyOptions: signer.assemblyOptions,
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A2'))
    plugin.client.reserveFile = vi.fn(async () => {})
    const held = Promise.withResolvers()
    uppy.addUploader((fileIDs) =>
      fileIDs.length > 0 ? held.promise : Promise.resolve(),
    )

    const fileless = uppy.upload()
    await vi.waitFor(() => expect(signer.calls).toBe(1))
    uppy.cancelAll()
    uppy.addFile({ source: 'test', name: 'b.txt', data: new Blob(['b']) })
    const newer = uppy.upload()
    await vi.waitFor(() => expect(signer.calls).toBe(2))
    signer.signings[1].resolve({
      params: { auth: { key: 'k' }, template_id: 't' },
    })
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A2'),
    )
    const settleFileless = () => {
      signer.signings[0].resolve({
        params: { auth: { key: 'k' }, template_id: 't' },
      })
      return fileless.catch(() => {})
    }
    return { uppy, plugin, newer, release: held.resolve, settleFileless }
  }

  it('allows new uploads after a newer batch ends while a cancelled upload without files still waits for signing', async () => {
    const { uppy, plugin, newer, release, settleFileless } =
      await cancelFilelessThenUploadAgain()
    const running = plugin.assembly

    release()
    await newer

    // The cancelled upload is still signing, but it no longer counts.
    expect(uppy.getState().allowNewUpload).toBe(true)

    await settleFileless()
    running.close()
  })

  it("leaves a newer upload's Assembly alone when a cancelled upload without files resumes", async () => {
    const { plugin, newer, release, settleFileless } =
      await cancelFilelessThenUploadAgain()
    const running = plugin.assembly

    // Its signing settles: core still runs its later steps.
    await settleFileless()

    expect(plugin.assembly).toBe(running)
    expect(running.closed).toBe(false)

    release()
    await newer
    running.close()
  })

  it('lets go of the Assembly and allows new uploads after a retry whose uploader rejects before reporting its files', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      // The test's uploader instead of Transloadit's own Tus one.
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // Like XHRUpload with `bundle: true` whose `endpoint()` rejects: no file
    // is reported, so no `upload-error` or `error` event.
    let running
    uppy.addUploader(() => {
      running = plugin.assembly
      return Promise.reject(new Error('upload failed'))
    })
    const failed = uppy.addFile({
      source: 'test',
      name: 'failed.txt',
      data: new Blob(['failed']),
    })
    uppy.setFileState(failed, { error: 'earlier failure' })
    uppy.use(Rendered)

    await expect(uppy.retryUpload(failed)).rejects.toThrow('upload failed')

    // Nothing else runs, and core dropped the retry without another event.
    expect(uppy.getState().currentUploads).toEqual({})
    expect(uppy.getState().allowNewUpload).toBe(true)
    // Nor another update: the Dashboard would keep hiding "Add more".
    expect(uppy.getPlugin('Rendered').state.allowNewUpload).toBe(true)
    // Its Assembly goes with it and is cancelled on the server: the next
    // upload gets one of its own.
    expect(running.closed).toBe(true)
    expect(plugin.assembly).toBeUndefined()
    expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()
    expect(plugin.client.cancelAssembly.mock.calls[0][0].assembly_id).toBe('A1')
  })

  it("leaves a newer upload's Assembly alone when a cancelled one fails late", async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      // The test's uploader instead of Transloadit's own Tus one.
      importFromUploadURLs: true,
      waitForEncoding: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    let created = 0
    plugin.client.createAssembly = vi.fn(async () =>
      assemblyStatus(`A${++created}`),
    )
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    uppy.addUploader(async () => {})
    const encoding = vi.fn()
    uppy.on('postprocess-progress', encoding)
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })
    const first = uppy.upload()
    // Uploaded, and waiting for its Assembly.
    await vi.waitFor(() => expect(encoding).toHaveBeenCalled())
    const old = plugin.assembly
    uppy.cancelAll()
    // Cancelled: nothing of it is awaited any more, so it stops updating,
    // and the upload waiting for it ends.
    expect(old.closed).toBe(true)
    await first
    uppy.addFile({ source: 'test', name: 'b.txt', data: new Blob(['b']) })
    const second = uppy.upload()
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A2'),
    )
    const running = plugin.assembly

    // A status request of the cancelled Assembly fails.
    uppy.emit('transloadit:assembly-error', old.status, new Error('late'))
    await new Promise((resolve) => setTimeout(resolve))

    expect(plugin.assembly).toBe(running)
    expect(running.closed).toBe(false)
    expect(uppy.getState().allowNewUpload).toBe(false)

    uppy.cancelAll()
    await second
  })

  it("allows new uploads once an upload's only file is removed while its options are fetched", async () => {
    const signing = Promise.withResolvers()
    const uppy = new Core()
    uppy.use(Transloadit, { assemblyOptions: () => signing.promise })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn()
    const id = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    // Uploaded before, so upload() leaves it out; it stays in Uppy, so core
    // does not reset the upload state when the other file goes.
    const earlier = uppy.addFile({
      source: 'test',
      name: 'earlier.txt',
      data: new Blob(['earlier']),
    })
    uppy.setFileState(earlier, {
      progress: { ...uppy.getFile(earlier).progress, uploadStarted: 1 },
    })

    uppy.use(Rendered)

    const upload = uppy.upload()
    await vi.waitFor(() => expect(uppy.getState().allowNewUpload).toBe(false))
    // Removing its only file drops the upload: nothing runs any more. Core
    // does not reopen admission here (a file is left), the plugin does,
    // once the removal's update is done.
    uppy.removeFile(id)
    await vi.waitFor(() => expect(uppy.getState().allowNewUpload).toBe(true))
    expect(uppy.getPlugin('Rendered').state.allowNewUpload).toBe(true)
    signing.resolve({ params: { auth: { key: 'k' }, template_id: 't' } })
    await upload

    // The dropped attempt still creates nothing.
    expect(plugin.client.createAssembly).not.toHaveBeenCalled()
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  it('lets a retry create its own Assembly after a restored one could not reserve its files', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    // The restored Assembly rejects every reservation.
    plugin.client.reserveFile = vi.fn(({ assembly_id }) =>
      assembly_id === 'R1'
        ? Promise.reject(new Error('reservation rejected'))
        : Promise.resolve(),
    )
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    uppy.addUploader(async () => {})
    const id = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    // Its file, as Golden Retriever restores it.
    uppy.setFileState(id, { transloadit: { assembly: 'R1' } })
    // Recovered with Golden Retriever: set up before any upload runs.
    uppy.emit('restored', {
      Transloadit: { assemblyResponse: assemblyStatus('R1') },
    })
    await plugin.restored
    const restored = plugin.assembly

    await expect(uppy.upload()).rejects.toThrow('reservation rejected')

    // The failed upload lets go of it, so the retry does not run into the
    // same rejection again and again.
    expect(restored.closed).toBe(true)
    expect(plugin.assembly).toBeUndefined()
    await uppy.retryUpload(id)
    expect(plugin.client.createAssembly).toHaveBeenCalledOnce()
    expect(uppy.getFile(id).error).toBeFalsy()
  })

  it('fails each file of a restored Assembly that rejects their reservation once, cancelling nothing', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.reserveFile = vi.fn(() =>
      Promise.reject(new Error('reservation rejected')),
    )
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    uppy.addUploader(async () => {})
    const failures = vi.fn()
    uppy.on('upload-error', failures)
    const a = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const b = uppy.addFile({
      source: 'test',
      name: 'b.txt',
      data: new Blob(['b']),
    })
    // Its files, as Golden Retriever restores them.
    uppy.setFileState(a, { transloadit: { assembly: 'R1' } })
    uppy.setFileState(b, { transloadit: { assembly: 'R1' } })
    uppy.emit('restored', {
      Transloadit: { assemblyResponse: assemblyStatus('R1') },
    })
    await plugin.restored
    const restored = plugin.assembly

    await expect(uppy.upload()).rejects.toThrow('reservation rejected')

    expect(
      failures.mock.calls.map(([file, error]) => [file.id, error.message]),
    ).toEqual([
      [a, 'reservation rejected'],
      [b, 'reservation rejected'],
    ])
    // Let go of, but not this attempt's to cancel.
    expect(restored.closed).toBe(true)
    expect(plugin.client.cancelAssembly).not.toHaveBeenCalled()
  })

  it("keeps a waiting batch's Assembly when another upload() is refused meanwhile", async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      // The test's uploader instead of Transloadit's own Tus one.
      importFromUploadURLs: true,
      waitForEncoding: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    // The refusal is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    uppy.addUploader(async () => {})
    const encoding = vi.fn()
    uppy.on('postprocess-progress', encoding)
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })
    const upload = uppy.upload()
    // Uploaded, and waiting for its Assembly.
    await vi.waitFor(() => expect(encoding).toHaveBeenCalled())
    const running = plugin.assembly

    // Core refuses it with an `error` event, which is not the batch's.
    await expect(uppy.upload()).rejects.toThrow('Cannot create a new upload')

    expect(plugin.assembly).toBe(running)
    expect(running.closed).toBe(false)
    expect(uppy.getState().allowNewUpload).toBe(false)

    uppy.emit('transloadit:complete', running.status)
    const result = await upload
    expect(result.transloadit?.map((status) => status.assembly_id)).toEqual([
      'A1',
    ])
    expect(running.closed).toBe(true)
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  it('gives a retry its own Assembly while another upload is running', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      // The test's uploader instead of Transloadit's own Tus one.
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    let created = 0
    plugin.client.createAssembly = vi.fn(async () =>
      assemblyStatus(`A${++created}`),
    )
    plugin.client.reserveFile = vi.fn(async () => {})
    // Holds the upload; the retry passes.
    const uploading = Promise.withResolvers()
    const newer = uppy.addFile({
      source: 'test',
      name: 'new.txt',
      data: new Blob(['new']),
    })
    uppy.addUploader((fileIDs) =>
      fileIDs.includes(newer) ? uploading.promise : Promise.resolve(),
    )
    const failed = uppy.addFile({
      source: 'test',
      name: 'failed.txt',
      data: new Blob(['failed']),
    })
    // Uploaded once before, so upload() leaves it out.
    uppy.setFileState(failed, {
      progress: { ...uppy.getFile(failed).progress, uploadStarted: 1 },
    })

    const upload = uppy.upload()
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A1'),
    )
    const running = plugin.assembly
    uppy.setFileState(failed, { error: 'earlier failure' })
    await uppy.retryUpload(failed)

    // Not added to the running upload's Assembly, which goes on.
    expect(plugin.client.createAssembly).toHaveBeenCalledTimes(2)
    expect(running.closed).toBe(false)
    expect(uppy.getState().allowNewUpload).toBe(false)
    // The live Assembly (the UI's) is the running one again, which reports
    // each status once.
    expect(plugin.assembly).toBe(running)
    const changed = vi.fn()
    uppy.on('restore:plugin-data-changed', changed)
    running.status = { ...running.status, ok: 'ASSEMBLY_EXECUTING' }
    expect(changed).toHaveBeenCalledOnce()
    expect(uppy.getState().plugins.Transloadit.assemblyStatus.ok).toBe(
      'ASSEMBLY_EXECUTING',
    )

    uploading.resolve()
    await upload
    expect(running.closed).toBe(true)
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  it('fails a file still uploading when a sibling fails once its upload URL arrives, as its Assembly is gone', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.addFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    const failures = vi.fn()
    uppy.on('upload-error', failures)
    // One file fails, then the other is uploaded, as with XHRUpload.
    uppy.addUploader(([a, b]) => {
      uppy.emit('upload-error', uppy.getFile(a), new Error('upload failed'))
      uppy.emit('upload-success', uppy.getFile(b), {
        uploadURL: 'https://example.com/b',
      })
    })
    const a = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const b = uppy.addFile({
      source: 'test',
      name: 'b.txt',
      data: new Blob(['b']),
    })

    const result = await uppy.upload()

    // Not failed while its upload went on, but once it ends: the Assembly
    // cannot complete without its sibling, so it is not added to it.
    expect(result.failed.map((file) => file.id).sort()).toEqual([a, b].sort())
    expect(result.successful).toHaveLength(0)
    expect(failures.mock.calls.map(([file]) => file.id)).toEqual([a, b])
    expect(uppy.getFile(b).error).toBe(
      'Transloadit: The Assembly for this file ended before the file could be added to it.',
    )
    expect(plugin.client.addFile).not.toHaveBeenCalled()
    expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()
    expect(plugin.client.cancelAssembly.mock.calls[0][0].assembly_id).toBe('A1')
  })

  it('fails the files a failed sibling leaves in its Assembly and cancels it, so a retry adds them to its own', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    let created = 0
    plugin.client.createAssembly = vi.fn(async () =>
      assemblyStatus(`A${++created}`),
    )
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.addFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    const failures = vi.fn()
    uppy.on('upload-error', failures)
    let attempts = 0
    uppy.addUploader((fileIDs) => {
      const [a, b] = fileIDs
      if (attempts++ === 0) {
        // One file is uploaded (and added to the Assembly), then the other
        // fails.
        uppy.emit('upload-success', uppy.getFile(b), {
          uploadURL: 'https://example.com/b',
        })
        uppy.emit('upload-error', uppy.getFile(a), new Error('upload failed'))
        return
      }
      // As real uploaders do, the retry skips a file uploaded already.
      for (const id of fileIDs) {
        const file = uppy.getFile(id)
        if (file.progress.uploadComplete || file.error) continue
        uppy.emit('upload-success', file, {
          uploadURL: `https://example.com/${file.name}`,
        })
      }
    })
    const a = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const b = uppy.addFile({
      source: 'test',
      name: 'b.txt',
      data: new Blob(['b']),
    })

    const result = await uppy.upload()

    // Its Assembly cannot complete without the failed file.
    expect(result.failed.map((file) => file.id).sort()).toEqual([a, b].sort())
    expect(result.successful).toHaveLength(0)
    // Once each (a sibling's failure reaches later listeners first).
    expect(failures.mock.calls.map(([file]) => file.id).sort()).toEqual(
      [a, b].sort(),
    )
    // With the cause, which the UI shows for it.
    expect(uppy.getFile(b).error).toBe(
      'Transloadit: The Assembly for this file cannot complete, because another of its files failed to upload: upload failed',
    )
    expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()
    expect(plugin.client.cancelAssembly.mock.calls[0][0].assembly_id).toBe('A1')

    const retry = await uppy.retryAll()

    expect(
      plugin.client.addFile.mock.calls.map(([status, file]) => [
        status.assembly_id,
        file.id,
      ]),
    ).toEqual([
      ['A1', b],
      ['A2', b],
      ['A2', a],
    ])
    expect(retry.successful.map((file) => file.id).sort()).toEqual(
      [a, b].sort(),
    )
    expect(retry.transloadit?.map((status) => status.assembly_id)).toEqual([
      'A2',
    ])
  })

  it('leaves the other files and the Assembly alone when a file fails in Tus mode', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    const a = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const b = uppy.addFile({
      source: 'test',
      name: 'b.txt',
      data: new Blob(['b']),
    })
    // In an Assembly in use: restored, so no tus server is needed. One has
    // finished uploading.
    uppy.setFileState(a, { transloadit: { assembly: 'R1' } })
    uppy.setFileState(b, {
      transloadit: { assembly: 'R1' },
      progress: { ...uppy.getFile(b).progress, uploadComplete: true },
    })
    uppy.emit('restored', {
      Transloadit: { assemblyResponse: assemblyStatus('R1') },
    })
    await plugin.restored
    const restored = plugin.assembly
    const failures = vi.fn()
    uppy.on('upload-error', failures)

    uppy.emit('upload-error', uppy.getFile(a), new Error('upload failed'))

    // Let go of, but neither its other file nor the server is touched.
    expect(restored.closed).toBe(true)
    expect(failures.mock.calls.map(([file]) => file.id)).toEqual([a])
    expect(uppy.getFile(b).error).toBeFalsy()
    expect(plugin.client.cancelAssembly).not.toHaveBeenCalled()
  })

  it('fails a file whose upload URL arrives after its Assembly was let go of, as after a reload with two uploads', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.addFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    const a = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const b = uppy.addFile({
      source: 'test',
      name: 'b.txt',
      data: new Blob(['b']),
    })
    // As Golden Retriever restores two uploads: only B's Assembly (the live
    // one) was saved, so A's is in use no more.
    uppy.setFileState(a, { transloadit: { assembly: 'OLD' } })
    uppy.setFileState(b, { transloadit: { assembly: 'R1' } })
    uppy.setState({
      currentUploads: {
        A: { fileIDs: [a], step: 1, result: {} },
        B: { fileIDs: [b], step: 1, result: {} },
      },
    })
    uppy.emit('restored', {
      Transloadit: { assemblyResponse: assemblyStatus('R1') },
    })
    await plugin.restored
    const restored = plugin.assembly

    // A's uploader finishes its file.
    uppy.emit('upload-success', uppy.getFile(a), {
      uploadURL: 'https://example.com/a',
    })

    expect(uppy.getFile(a).error).toBe(
      'Transloadit: The Assembly for this file ended before the file could be added to it.',
    )
    expect(plugin.client.addFile).not.toHaveBeenCalled()
    // B and its Assembly are another upload's.
    expect(uppy.getFile(b).error).toBeFalsy()
    expect(restored.closed).toBe(false)
    expect(plugin.client.cancelAssembly).not.toHaveBeenCalled()
    restored.close()
  })

  it('fails a file only once when its upload URL arrives after its Assembly failed', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.addFile = vi.fn(async () => {})
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    const uploading = Promise.withResolvers()
    const uploader = vi.fn(() => uploading.promise)
    uppy.addUploader(uploader)
    const failures = vi.fn()
    uppy.on('upload-error', failures)
    const id = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const upload = uppy.upload()
    await vi.waitFor(() => expect(uploader).toHaveBeenCalledOnce())

    // The Assembly fails its file while the file is still uploading.
    plugin.assembly.emit('error', new Error('boom'))
    uppy.emit('upload-success', uppy.getFile(id), {
      uploadURL: 'https://example.com/a',
    })
    uploading.resolve()
    await upload

    expect(failures).toHaveBeenCalledOnce()
    expect(uppy.getFile(id).error).toBe('boom')
    expect(plugin.client.addFile).not.toHaveBeenCalled()
  })

  it('does not fail a file that is in no Assembly when its upload URL arrives', async () => {
    const uppy = new Core()
    const uploading = Promise.withResolvers()
    const uploader = vi.fn(() => uploading.promise)
    uppy.addUploader(uploader)
    const id = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    // Started before the plugin is installed: its file gets no Assembly.
    const upload = uppy.upload()
    await vi.waitFor(() => expect(uploader).toHaveBeenCalledOnce())
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.addFile = vi.fn(async () => {})

    uppy.emit('upload-success', uppy.getFile(id), {
      uploadURL: 'https://example.com/a',
    })
    uploading.resolve()
    const result = await upload

    expect(result.successful.map((file) => file.id)).toEqual([id])
    expect(plugin.client.addFile).not.toHaveBeenCalled()
  })

  it('adds a file that finished uploading after its sibling failed to the Assembly of its retry, without uploading it again', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    let created = 0
    plugin.client.createAssembly = vi.fn(async () =>
      assemblyStatus(`A${++created}`),
    )
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.addFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    const uploaded = vi.fn()
    uppy.on('upload-success', uploaded)
    let attempts = 0
    uppy.addUploader((fileIDs) => {
      const [a, b] = fileIDs
      if (attempts++ === 0) {
        // One file fails, then the other is uploaded, as with XHRUpload.
        uppy.emit('upload-error', uppy.getFile(a), new Error('upload failed'))
        uppy.emit('upload-success', uppy.getFile(b), {
          uploadURL: 'https://example.com/b',
        })
        return
      }
      // As real uploaders do, the retry skips a file uploaded already.
      for (const id of fileIDs) {
        const file = uppy.getFile(id)
        if (file.progress.uploadComplete || file.error) continue
        uppy.emit('upload-success', file, {
          uploadURL: `https://example.com/${file.name}`,
        })
      }
    })
    const a = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const b = uppy.addFile({
      source: 'test',
      name: 'b.txt',
      data: new Blob(['b']),
    })
    const first = await uppy.upload()
    expect(first.failed.map((file) => file.id).sort()).toEqual([a, b].sort())
    uploaded.mockClear()

    const result = await uppy.retryAll()

    expect(
      plugin.client.addFile.mock.calls.map(([status, file]) => [
        status.assembly_id,
        file.id,
      ]),
    ).toEqual([
      ['A2', b],
      ['A2', a],
    ])
    expect(uploaded.mock.calls.map(([file]) => file.id)).toEqual([a])
    expect(result.successful.map((file) => file.id).sort()).toEqual(
      [a, b].sort(),
    )
    expect(result.transloadit?.map((status) => status.assembly_id)).toEqual([
      'A2',
    ])
  })

  it.each(['before the retry ends', 'after the retry ended'])(
    'uploads a file still uploading when its sibling fails once, also when a retry runs meanwhile and its upload ends %s',
    async (order) => {
      serveAssemblies()
      const uppy = new Core()
      uppy.use(Transloadit, {
        importFromUploadURLs: true,
        assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
      })
      const plugin = uppy.getPlugin('Transloadit')
      let created = 0
      plugin.client.createAssembly = vi.fn(async () =>
        assemblyStatus(`A${++created}`),
      )
      plugin.client.reserveFile = vi.fn(async () => {})
      plugin.client.addFile = vi.fn(async () => {})
      plugin.client.cancelAssembly = vi.fn(async () => {})
      // The failure is reported to Transloadit; not under test here.
      plugin.client.submitError = vi.fn(async () => {})
      // As XHRUpload does: one request per file, which nothing else aborts,
      // for the files not failed nor uploaded already.
      const requests = []
      uppy.addUploader((fileIDs) =>
        Promise.all(
          fileIDs.map(async (id) => {
            const file = uppy.getFile(id)
            if (file.error || file.progress.uploadComplete) return
            const request = Promise.withResolvers()
            requests.push({ id, request })
            try {
              await request.promise
            } catch (err) {
              uppy.emit('upload-error', uppy.getFile(id), err)
              return
            }
            uppy.emit('upload-success', uppy.getFile(id), {
              uploadURL: `https://example.com/${file.name}`,
            })
          }),
        ),
      )
      const failures = vi.fn()
      uppy.on('upload-error', failures)
      const a = uppy.addFile({
        source: 'test',
        name: 'a.txt',
        data: new Blob(['a']),
      })
      const b = uppy.addFile({
        source: 'test',
        name: 'b.txt',
        data: new Blob(['b']),
      })
      const upload = uppy.upload()
      await vi.waitFor(() => expect(requests).toHaveLength(2))
      requests[0].request.reject(new Error('upload failed'))
      await vi.waitFor(() =>
        expect(uppy.getFile(a).error).toBe('upload failed'),
      )
      // Its upload goes on.
      expect(uppy.getFile(b).error).toBeFalsy()
      expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()

      const retry = uppy.retryAll()
      await vi.waitFor(() => expect(requests).toHaveLength(3))
      const [, first, again] = requests
      expect(again.id).toBe(a)
      if (order === 'before the retry ends') {
        first.request.resolve()
        await vi.waitFor(() => expect(uppy.getFile(b).error).toBeTruthy())
        again.request.resolve()
        await retry
      } else {
        again.request.resolve()
        await retry
        first.request.resolve()
      }
      await upload

      // Uploaded once, and not added to the retry's Assembly, which it is not
      // in: it fails once, as the Assembly it was uploaded for is gone.
      expect(requests.filter(({ id }) => id === b)).toHaveLength(1)
      expect(
        plugin.client.addFile.mock.calls.map(([status, file]) => [
          status.assembly_id,
          file.id,
        ]),
      ).toEqual([['A2', a]])
      expect(
        failures.mock.calls
          .filter(([file]) => file.id === b)
          .map(([, error]) => error.message),
      ).toEqual([
        'Transloadit: The Assembly for this file ended before the file could be added to it.',
      ])

      // So a retry adds it to its own Assembly without uploading it again.
      const last = await uppy.retryAll()

      expect(plugin.client.addFile.mock.lastCall[0].assembly_id).toBe('A3')
      expect(plugin.client.addFile.mock.lastCall[1].id).toBe(b)
      expect(requests).toHaveLength(3)
      expect(last.successful.map((file) => file.id)).toEqual([b])
      expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()
    },
  )

  it('fails each file of a batch its uploader fails in one go once', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.addFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    const failures = vi.fn()
    uppy.on('upload-error', failures)
    // As XHRUpload does with `bundle: true`.
    uppy.addUploader((fileIDs) => {
      const error = new Error('bundle failed')
      for (const id of fileIDs) {
        uppy.emit('upload-error', uppy.getFile(id), error)
      }
    })
    const a = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const b = uppy.addFile({
      source: 'test',
      name: 'b.txt',
      data: new Blob(['b']),
    })

    await uppy.upload()

    expect(
      failures.mock.calls.map(([file, error]) => [file.id, error.message]),
    ).toEqual([
      [a, 'bundle failed'],
      [b, 'bundle failed'],
    ])
    expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()
  })

  it('fails a file failed after its upload, and its uploaded sibling, once each', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.addFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    const failures = vi.fn()
    uppy.on('upload-error', failures)
    uppy.addUploader(([a, b]) => {
      for (const id of [a, b]) {
        uppy.emit('upload-success', uppy.getFile(id), {
          uploadURL: `https://example.com/${id}`,
        })
      }
      // Its response turned out bad, say.
      uppy.emit('upload-error', uppy.getFile(a), new Error('bad response'))
    })
    const a = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const b = uppy.addFile({
      source: 'test',
      name: 'b.txt',
      data: new Blob(['b']),
    })

    await uppy.upload()

    expect(failures.mock.calls.map(([file]) => file.id).sort()).toEqual(
      [a, b].sort(),
    )
    expect(uppy.getFile(a).error).toBe('bad response')
    expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()
  })

  it('cancels the Assembly of a failed file when a listener throws on the failure of its sibling', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.addFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    uppy.addUploader(([a, b]) => {
      uppy.emit('upload-success', uppy.getFile(b), {
        uploadURL: 'https://example.com/b',
      })
      uppy.emit('upload-error', uppy.getFile(a), new Error('upload failed'))
    })
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })
    const b = uppy.addFile({
      source: 'test',
      name: 'b.txt',
      data: new Blob(['b']),
    })
    uppy.on('upload-error', (file) => {
      if (file.id === b) throw new Error('listener failed')
    })

    await uppy.upload().catch(() => {})

    expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()
    expect(plugin.client.cancelAssembly.mock.calls[0][0].assembly_id).toBe('A1')
  })

  it('fails the files instead of waiting forever when the final status of a finished Assembly cannot be fetched', async () => {
    network.use(
      http.get(
        'https://api2.transloadit.com/ws',
        () => new HttpResponse(null, { status: 204 }),
      ),
      // Finished from the first poll on: polling sees nothing new after that.
      http.get('https://api2.transloadit.com/assemblies/:id', ({ params }) =>
        HttpResponse.json({
          ...assemblyStatus(params.id),
          ok: 'ASSEMBLY_COMPLETED',
        }),
      ),
    )
    const uppy = new Core()
    uppy.use(Transloadit, {
      // The test's uploader instead of Transloadit's own Tus one.
      importFromUploadURLs: true,
      waitForEncoding: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    // The final status, requested once the Assembly is finished.
    plugin.client.getAssemblyStatus = vi.fn(() =>
      Promise.reject(new Error('status unavailable')),
    )
    // The failure is reported to Transloadit; not under test here.
    plugin.client.submitError = vi.fn(async () => {})
    uppy.addUploader(async () => {})
    const encoding = vi.fn()
    uppy.on('postprocess-progress', encoding)
    const id = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const upload = uppy.upload()
    // Uploaded, and waiting for its Assembly.
    await vi.waitFor(() => expect(encoding).toHaveBeenCalled())
    await plugin.assembly.update()

    const result = await upload

    expect(result.failed).toHaveLength(1)
    expect(uppy.getFile(id).error).toBe('status unavailable')
    expect(plugin.assembly).toBeUndefined()
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  it.each([
    'whose Assembly fails',
    'whose plugin is removed',
    'without files that is cancelled',
  ])(
    'leaves the status out of the result of an upload %s while encoding',
    async (outcome) => {
      serveAssemblies()
      const uppy = new Core()
      uppy.use(Transloadit, {
        // The test's uploader instead of Transloadit's own Tus one.
        importFromUploadURLs: true,
        waitForEncoding: true,
        assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
      })
      const plugin = uppy.getPlugin('Transloadit')
      plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
      plugin.client.reserveFile = vi.fn(async () => {})
      plugin.client.cancelAssembly = vi.fn(async () => {})
      // The failure is reported to Transloadit; not under test here.
      plugin.client.submitError = vi.fn(async () => {})
      uppy.addUploader(async () => {})
      const encoding = vi.fn()
      uppy.on('postprocess-progress', encoding)
      // A Template that imports its own inputs uploads no files.
      const id =
        outcome === 'without files that is cancelled'
          ? undefined
          : uppy.addFile({
              source: 'test',
              name: 'a.txt',
              data: new Blob(['a']),
            })
      const upload = uppy.upload()
      // Uploaded, and waiting for its Assembly (in the postprocessing step).
      await vi.waitFor(() =>
        id
          ? expect(encoding).toHaveBeenCalled()
          : expect(Object.values(uppy.getState().currentUploads)[0].step).toBe(
              2,
            ),
      )

      if (outcome === 'whose Assembly fails') {
        plugin.assembly.emit('error', new Error('boom'))
      } else if (outcome === 'whose plugin is removed') {
        uppy.removePlugin(plugin)
      } else {
        uppy.cancelAll()
      }
      const result = await upload

      if (outcome === 'whose Assembly fails') {
        expect(result.failed.map((file) => file.id)).toEqual([id])
      }
      expect(result.transloadit).toBeUndefined()
    },
  )

  it('reports encoding progress on restored files', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      waitForEncoding: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    const tusUploadUrl = 'https://api2.transloadit.com/resumable/files/a'
    const id = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    uppy.setFileState(id, { uploadURL: tusUploadUrl })
    const encoding = vi.fn()
    uppy.on('postprocess-progress', encoding)
    uppy.emit('restored', {
      Transloadit: {
        assemblyResponse: {
          ...assemblyStatus('R1'),
          uploads: [{ id: 'tl-a', tus_upload_url: tusUploadUrl }],
        },
      },
    })
    await plugin.restored

    plugin.assembly.emit('execution-progress', { progress_combined: 50 })

    // On the Uppy file, not on the Assembly's upload id.
    expect(encoding).toHaveBeenCalledOnce()
    expect(encoding.mock.lastCall.slice(0, 2)).toEqual([
      expect.objectContaining({ id }),
      expect.objectContaining({ value: 0.5 }),
    ])
    plugin.assembly.close()
  })

  it('reports encoding progress on restored files that were still uploading', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      waitForEncoding: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    const tusUploadUrl = 'https://api2.transloadit.com/resumable/files/a'
    const a = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    uppy.setFileState(a, { uploadURL: tusUploadUrl })
    // In the Assembly, but not uploaded before the reload.
    const b = uppy.addFile({
      source: 'test',
      name: 'b.txt',
      data: new Blob(['b']),
    })
    uppy.setFileState(b, { transloadit: { assembly: 'R1' } })
    const encoding = vi.fn()
    uppy.on('postprocess-progress', encoding)
    uppy.emit('restored', {
      Transloadit: {
        assemblyResponse: {
          ...assemblyStatus('R1'),
          uploads: [{ id: 'tl-a', tus_upload_url: tusUploadUrl }],
        },
      },
    })
    await plugin.restored

    plugin.assembly.emit('execution-progress', { progress_combined: 50 })

    expect(encoding.mock.calls.map(([file]) => file.id).sort()).toEqual(
      [a, b].sort(),
    )
    plugin.assembly.close()
  })

  it('restores an Assembly to the upload whose files are in it', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      waitForEncoding: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    uppy.addUploader(async () => {})
    const a = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const b = uppy.addFile({
      source: 'test',
      name: 'b.txt',
      data: new Blob(['b']),
    })
    // As Golden Retriever restores them: upload A started first, and retry B
    // has the Assembly that was saved (the live one). Both are past their
    // upload step (preprocessor, uploader, postprocessor).
    uppy.setFileState(b, { transloadit: { assembly: 'R1' } })
    uppy.setState({
      currentUploads: {
        A: { fileIDs: [a], step: 2, result: {} },
        B: { fileIDs: [b], step: 2, result: {} },
      },
    })
    uppy.emit('restored', {
      Transloadit: { assemblyResponse: assemblyStatus('R1') },
    })
    await plugin.restored
    const encoding = vi.fn()
    uppy.on('postprocess-progress', encoding)

    // A had no Assembly saved: nothing to wait for.
    await uppy.restore('A')
    expect(encoding).not.toHaveBeenCalled()
    // B waits for its encoding.
    const restoring = uppy.restore('B')
    await vi.waitFor(() =>
      expect(encoding.mock.calls.map(([file]) => file.id)).toEqual([b]),
    )
    uppy.emit('transloadit:complete', plugin.assembly.status)
    await restoring
  })

  it("reports an Assembly's own status with its uploads and results while another is live", async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      // The test's uploader instead of Transloadit's own Tus one.
      importFromUploadURLs: true,
      waitForEncoding: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    let created = 0
    plugin.client.createAssembly = vi.fn(async () =>
      assemblyStatus(`A${++created}`),
    )
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // Both uploads stay in their upload step.
    uppy.addUploader(() => new Promise(() => {}))
    const newer = uppy.addFile({
      source: 'test',
      name: 'new.txt',
      data: new Blob(['new']),
    })
    uppy.setFileState(newer, { uploadURL: 'https://example.com/new' })
    const failed = uppy.addFile({
      source: 'test',
      name: 'failed.txt',
      data: new Blob(['failed']),
    })
    // Uploaded once before, so upload() leaves it out.
    uppy.setFileState(failed, {
      progress: { ...uppy.getFile(failed).progress, uploadStarted: 1 },
    })
    uppy.upload().catch(() => {})
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A1'),
    )
    const running = plugin.assembly
    uppy.setFileState(failed, { error: 'earlier failure' })
    uppy.retryUpload(failed).catch(() => {})
    // The retry's is the live one now.
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A2'),
    )
    const uploaded = vi.fn()
    const resulted = vi.fn()
    uppy.on('transloadit:upload', uploaded)
    uppy.on('transloadit:result', resulted)

    running.emit('upload', {
      id: 'tl-new',
      tus_upload_url: 'https://example.com/new',
    })
    running.emit('result', 'thumbs', { id: 'r1' })

    expect(uploaded.mock.lastCall[1].assembly_id).toBe('A1')
    expect(resulted.mock.lastCall[2].assembly_id).toBe('A1')
    uppy.cancelAll()
  })

  it.each(['fails', 'is cancelled'])(
    'ends an upload whose import into the Assembly %s after its upload',
    async (outcome) => {
      serveAssemblies()
      const uppy = new Core()
      uppy.use(Transloadit, {
        // Not waiting for encoding: the upload is done once its files are in.
        importFromUploadURLs: true,
        assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
      })
      const plugin = uppy.getPlugin('Transloadit')
      plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
      plugin.client.reserveFile = vi.fn(async () => {})
      plugin.client.cancelAssembly = vi.fn(async () => {})
      const importing = Promise.withResolvers()
      plugin.client.addFile = vi.fn(() => importing.promise)
      // The failure is reported to Transloadit; not under test here.
      plugin.client.submitError = vi.fn(async () => {})
      uppy.addUploader(([id]) => {
        uppy.emit('upload-success', uppy.getFile(id), {
          uploadURL: 'https://example.com/a',
        })
      })
      const id = uppy.addFile({
        source: 'test',
        name: 'a.txt',
        data: new Blob(['a']),
      })

      const upload = uppy.upload()
      await vi.waitFor(() => expect(plugin.client.addFile).toHaveBeenCalled())
      // The uploader is done; the file is not in the Assembly yet.
      await new Promise((resolve) => setTimeout(resolve))
      if (outcome === 'fails') {
        importing.reject(new Error('import failed'))
        const result = await upload
        expect(result.failed.map((file) => file.id)).toEqual([id])
        expect(result.transloadit).toBeUndefined()
      } else {
        // Its import never returns: the cancel still ends the upload.
        uppy.cancelAll()
        await upload
      }
    },
  )

  it('stops listening once uninstalled', () => {
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.submitError = vi.fn(async () => {})
    uppy.removePlugin(plugin)

    uppy.emit('upload-error', undefined, new Error('tus: upload failed'))
    uppy.emit('restored', {
      Transloadit: { assemblyResponse: assemblyStatus('R1') },
    })

    expect(plugin.client.submitError).not.toHaveBeenCalled()
    expect(plugin.assembly).toBeUndefined()
  })

  it('creates no Assembly when the plugin is removed while its options are fetched', async () => {
    const signer = deferredSignings(1)
    const uppy = new Core()
    uppy.use(Transloadit, { assemblyOptions: signer.assemblyOptions })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn()
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })

    // Core keeps running a preprocessor that has started.
    const uploader = vi.fn()
    uppy.addUploader(uploader)
    const upload = uppy.upload()
    await vi.waitFor(() => expect(signer.calls).toBe(1))
    uppy.removePlugin(plugin)
    signer.signings[0].resolve({
      params: { auth: { key: 'k' }, template_id: 't' },
    })
    // It fails: its files must not be uploaded with no Assembly to go to.
    await expect(upload).rejects.toThrow('plugin was removed')

    expect(plugin.client.createAssembly).not.toHaveBeenCalled()
    expect(uploader).not.toHaveBeenCalled()
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  it('leaves a retried file retryable when the plugin is removed while its options are fetched', async () => {
    const signer = deferredSignings(1)
    const uppy = new Core()
    uppy.use(Transloadit, { assemblyOptions: signer.assemblyOptions })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn()
    const id = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    uppy.setFileState(id, { error: 'earlier failure' })

    const retry = uppy.retryUpload(id)
    await vi.waitFor(() => expect(signer.calls).toBe(1))
    uppy.removePlugin(plugin)
    signer.signings[0].resolve({
      params: { auth: { key: 'k' }, template_id: 't' },
    })
    await expect(retry).rejects.toThrow('plugin was removed')

    // A retry reports no `error` of its own: without one, retryAll() would
    // skip the file, and upload() too, as it has started.
    expect(uppy.getFile(id).error).toBe(
      'The Transloadit plugin was removed while the upload was prepared',
    )
  })

  it('allows new uploads when the plugin is removed and the upload it closed them for then fails', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      // The test's uploader instead of Transloadit's own Tus one.
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    // Rejects without reporting its files, so nothing runs after it.
    const uploading = Promise.withResolvers()
    const uploader = vi.fn(() => uploading.promise)
    uppy.addUploader(uploader)
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })

    const upload = uppy.upload()
    await vi.waitFor(() => expect(uploader).toHaveBeenCalledOnce())
    expect(uppy.getState().allowNewUpload).toBe(false)
    uppy.removePlugin(plugin)
    uploading.reject(new Error('upload failed'))
    await expect(upload).rejects.toThrow('upload failed')

    expect(uppy.getState().currentUploads).toEqual({})
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  it("leaves a replacement plugin's admission alone when the removed one's signing settles", async () => {
    serveAssemblies()
    const signer = deferredSignings(1)
    const uppy = new Core()
    // Both with the test's uploader: Transloadit's own Tus one stays installed
    // when the plugin is removed, and could not be installed again.
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: signer.assemblyOptions,
    })
    const removed = uppy.getPlugin('Transloadit')
    removed.client.createAssembly = vi.fn()
    const uploading = Promise.withResolvers()
    uppy.addUploader(() => uploading.promise)
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })

    const first = uppy.upload()
    await vi.waitFor(() => expect(signer.calls).toBe(1))
    uppy.removePlugin(removed)
    uppy.cancelAll()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    uppy.addFile({ source: 'test', name: 'b.txt', data: new Blob(['b']) })
    const second = uppy.upload()
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A1'),
    )
    expect(uppy.getState().allowNewUpload).toBe(false)

    signer.signings[0].resolve({
      params: { auth: { key: 'k' }, template_id: 't' },
    })
    await first.catch(() => {})

    expect(removed.client.createAssembly).not.toHaveBeenCalled()
    expect(uppy.getState().allowNewUpload).toBe(false)

    uppy.cancelAll()
    uploading.resolve()
    await second.catch(() => {})
  })

  it("leaves a replacement plugin's admission alone when an upload of the removed one ends", async () => {
    serveAssemblies()
    const uppy = new Core()
    // Both with the test's uploader: Transloadit's own Tus one stays installed
    // when the plugin is removed, and could not be installed again.
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const removed = uppy.getPlugin('Transloadit')
    removed.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    removed.client.reserveFile = vi.fn(async () => {})
    removed.client.cancelAssembly = vi.fn(async () => {})
    // Holds each upload until the test lets it go.
    const uploads = []
    uppy.addUploader(() => {
      const uploading = Promise.withResolvers()
      uploads.push(uploading)
      return uploading.promise
    })
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })

    const first = uppy.upload()
    await vi.waitFor(() => expect(uploads).toHaveLength(1))
    uppy.removePlugin(removed)
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A2'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    uppy.addFile({ source: 'test', name: 'b.txt', data: new Blob(['b']) })
    const second = uppy.upload()
    await vi.waitFor(() => expect(uploads).toHaveLength(2))
    expect(uppy.getState().allowNewUpload).toBe(false)

    // Core still runs the removed plugin's postprocessor for the first upload.
    uploads[0].resolve()
    await first

    expect(uppy.getState().allowNewUpload).toBe(false)

    uppy.cancelAll()
    uploads[1].resolve()
    await second
  })

  it('cancels the Assembly created while the plugin was removed', async () => {
    const creating = Promise.withResolvers()
    const uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(() => creating.promise)
    plugin.client.cancelAssembly = vi.fn(async () => {})
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })

    const upload = uppy.upload().catch(() => {})
    await vi.waitFor(() =>
      expect(plugin.client.createAssembly).toHaveBeenCalledOnce(),
    )
    uppy.removePlugin(plugin)
    const status = assemblyStatus('A1')
    creating.resolve(status)
    await upload

    expect(plugin.client.cancelAssembly).toHaveBeenCalledWith(status)
    expect(plugin.assembly).toBeUndefined()
  })

  it('cancels the Assembly whose files were reserved while the plugin was removed', async () => {
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    const reserving = Promise.withResolvers()
    plugin.client.reserveFile = vi.fn(() => reserving.promise)
    plugin.client.cancelAssembly = vi.fn(async () => {})
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })

    const upload = uppy.upload().catch(() => {})
    await vi.waitFor(() =>
      expect(plugin.client.reserveFile).toHaveBeenCalledOnce(),
    )
    uppy.removePlugin(plugin)
    reserving.resolve()
    await upload

    expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()
    expect(plugin.client.cancelAssembly.mock.calls[0][0].assembly_id).toBe('A1')
    expect(plugin.assembly).toBeUndefined()
  })

  it.each(['cancelAll', 'destroy'])(
    'signs nothing and creates no Assembly for an upload without files when %s() runs before its preparation starts',
    async (method) => {
      const earlier = Promise.withResolvers()
      const uppy = new Core()
      // Still pending when the upload is cancelled: Transloadit's own
      // preprocessor only starts afterwards.
      uppy.addPreProcessor(() => earlier.promise)
      const assemblyOptions = vi.fn(async () => ({
        params: { auth: { key: 'k' }, template_id: 't' },
      }))
      uppy.use(Transloadit, { assemblyOptions })
      const plugin = uppy.getPlugin('Transloadit')
      plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))

      const upload = uppy.upload().catch(() => {})
      await vi.waitFor(() =>
        expect(Object.keys(uppy.getState().currentUploads)).toHaveLength(1),
      )
      uppy[method]()
      // Never held back after the cancel, not only open again in the end.
      const closed = vi.fn()
      uppy.on('state-update', (_prev, next) => {
        if (next.allowNewUpload === false) closed()
      })
      earlier.resolve()
      await upload

      expect(closed).not.toHaveBeenCalled()
      expect(assemblyOptions).not.toHaveBeenCalled()
      expect(plugin.client.createAssembly).not.toHaveBeenCalled()
      expect(plugin.assembly).toBeUndefined()
      expect(uppy.getState().allowNewUpload).toBe(true)
    },
  )

  it('fails an upload, signing nothing, whose plugin is removed before its preparation starts', async () => {
    const earlier = Promise.withResolvers()
    const uppy = new Core()
    // Still pending when the plugin is removed: core still runs the steps it
    // started the upload with.
    uppy.addPreProcessor(() => earlier.promise)
    const assemblyOptions = vi.fn(async () => ({
      params: { auth: { key: 'k' }, template_id: 't' },
    }))
    uppy.use(Transloadit, { assemblyOptions })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    const uploader = vi.fn()
    uppy.addUploader(uploader)
    const id = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })

    const upload = uppy.upload()
    await vi.waitFor(() =>
      expect(Object.keys(uppy.getState().currentUploads)).toHaveLength(1),
    )
    uppy.removePlugin(plugin)
    earlier.resolve()
    await expect(upload).rejects.toThrow('plugin was removed')

    expect(assemblyOptions).not.toHaveBeenCalled()
    expect(plugin.client.createAssembly).not.toHaveBeenCalled()
    expect(uploader).not.toHaveBeenCalled()
    expect(uppy.getFile(id).error).toBe(
      'The Transloadit plugin was removed while the upload was prepared',
    )
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  it('closes a restored Assembly when the plugin is removed', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    uppy.emit('restored', {
      Transloadit: { assemblyResponse: assemblyStatus('R1') },
    })
    await plugin.restored
    const { assembly } = plugin
    const close = vi.spyOn(assembly, 'close')

    uppy.removePlugin(plugin)

    expect(close).toHaveBeenCalled()
    expect(plugin.assembly).toBeUndefined()
  })

  it('allows new uploads after one ends beside a restored upload nobody resumed', async () => {
    const uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: () => Promise.reject(new Error('signing unavailable')),
    })
    // As Golden Retriever leaves it until the restore is confirmed. With a
    // file of its own: core drops an upload left with none when another starts.
    uppy.setState({
      currentUploads: {
        restored: { fileIDs: ['restored-file'], step: 0, result: {} },
      },
    })
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })

    await expect(uppy.upload()).rejects.toThrow('signing unavailable')

    expect(Object.keys(uppy.getState().currentUploads)).toEqual(['restored'])
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  it("keeps a failed Assembly's error in state when another upload's Assembly becomes the live one", async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      // The test's uploader instead of Transloadit's own Tus one.
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    let created = 0
    plugin.client.createAssembly = vi.fn(async () =>
      assemblyStatus(`A${++created}`),
    )
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    plugin.client.submitError = vi.fn(async () => {})
    // Holds both uploads.
    const uploading = Promise.withResolvers()
    uppy.addUploader(() => uploading.promise)
    uppy.addFile({ source: 'test', name: 'new.txt', data: new Blob(['new']) })
    const failed = uppy.addFile({
      source: 'test',
      name: 'failed.txt',
      data: new Blob(['failed']),
    })
    // Uploaded once before, so upload() leaves it out.
    uppy.setFileState(failed, {
      progress: { ...uppy.getFile(failed).progress, uploadStarted: 1 },
    })
    const upload = uppy.upload().catch(() => {})
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A1'),
    )
    uppy.setFileState(failed, { error: 'earlier failure' })
    const retry = uppy.retryUpload(failed).catch(() => {})
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A2'),
    )

    plugin.assembly.emit('error', new Error('boom'))

    // The first upload's Assembly is the live one again, beside the error.
    const state = uppy.getState().plugins.Transloadit
    expect(state.assemblyStatus.assembly_id).toBe('A1')
    expect(state.error?.message).toBe('boom')

    uppy.cancelAll()
    uploading.resolve()
    await Promise.all([upload, retry])
  })

  it('leaves admission closed by a newer upload alone when the cancel requests return', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      // The test's uploader instead of Transloadit's own Tus one.
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    const cancelling = Promise.withResolvers()
    plugin.client.cancelAssembly = vi.fn(() => cancelling.promise)
    const uploading = Promise.withResolvers()
    uppy.addUploader(() => uploading.promise)
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })

    const upload = uppy.upload().catch(() => {})
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A1'),
    )
    uppy.cancelAll()
    // As core does for a newer upload with `allowMultipleUploadBatches: false`,
    // while that upload is still in an earlier preprocessor.
    uppy.setState({ allowNewUpload: false })
    cancelling.resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(uppy.getState().allowNewUpload).toBe(false)

    uploading.resolve()
    await upload
  })

  it('leaves admission closed by a newer upload alone when the plugin is removed after cancelAll()', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      // The test's uploader instead of Transloadit's own Tus one.
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    const uploading = Promise.withResolvers()
    uppy.addUploader(() => uploading.promise)
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })

    const upload = uppy.upload()
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A1'),
    )
    uppy.cancelAll()
    // As core does for a newer upload with `allowMultipleUploadBatches: false`,
    // while that upload is still in an earlier preprocessor.
    uppy.setState({ allowNewUpload: false })
    uppy.removePlugin(plugin)

    // The cancel ended what this plugin held closed: the rest is not its own.
    expect(uppy.getState().allowNewUpload).toBe(false)

    uploading.resolve()
    await upload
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

  it('cancels the Assembly and leaves still-uploading siblings alone on import-error, without emitting late import-error after cancel', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    let created = 0
    plugin.client.createAssembly = vi.fn(async () =>
      assemblyStatus(`A${++created}`),
    )
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.addFile = vi.fn(({ assembly_id }) =>
      assembly_id === 'A1'
        ? Promise.reject(new Error('import failed'))
        : Promise.resolve(),
    )
    plugin.client.cancelAssembly = vi.fn(async () => {})
    plugin.client.submitError = vi.fn(async () => {})

    const requests = []
    uppy.addUploader((fileIDs) =>
      Promise.all(
        fileIDs.map(async (id) => {
          const file = uppy.getFile(id)
          if (file.error || file.progress.uploadComplete) return
          const req = Promise.withResolvers()
          requests.push({ id, req })
          await req.promise
          uppy.emit('upload-success', uppy.getFile(id), {
            uploadURL: `https://example.com/${file.name}`,
          })
        }),
      ),
    )

    const a = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const b = uppy.addFile({
      source: 'test',
      name: 'b.txt',
      data: new Blob(['b']),
    })

    const upload = uppy.upload()
    await vi.waitFor(() => expect(requests).toHaveLength(2))

    // a finishes uploading and its addFile rejects while b is still uploading.
    requests[0].req.resolve()
    await vi.waitFor(() => expect(uppy.getFile(a).error).toBe('import failed'))

    // b stays un-errored while still uploading, and A1 is cancelled on the server.
    expect(uppy.getFile(b).error).toBeFalsy()
    expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()
    expect(plugin.client.cancelAssembly.mock.calls[0][0].assembly_id).toBe('A1')

    // Retrying now only retries a (already uploaded -> addFile on A2), never
    // starting a duplicate concurrent upload of b.
    const retry = uppy.retryAll()
    await retry
    expect(requests.filter((r) => r.id === b)).toHaveLength(1)
    expect(
      plugin.client.addFile.mock.calls.filter(
        ([status, file]) => status.assembly_id === 'A2' && file.id === a,
      ),
    ).toHaveLength(1)

    // When b's original upload ends, its Assembly A1 is gone so it fails once.
    requests[1].req.resolve()
    await upload
    expect(uppy.getFile(b).error).toBe(
      'Transloadit: The Assembly for this file ended before the file could be added to it.',
    )

    // Late addFile rejection after cancelAll() must not emit import-error.
    uppy.removeFile(b)
    const lateImport = Promise.withResolvers()
    plugin.client.addFile = vi.fn(() => lateImport.promise)
    const importErrors = vi.fn()
    uppy.on('transloadit:import-error', importErrors)
    const c = uppy.addFile({
      source: 'test',
      name: 'c.txt',
      data: new Blob(['c']),
    })
    const u3 = uppy.upload()
    await vi.waitFor(() => expect(requests.some((r) => r.id === c)).toBe(true))
    requests.find((r) => r.id === c).req.resolve()
    await vi.waitFor(() => expect(plugin.client.addFile).toHaveBeenCalledOnce())
    uppy.cancelAll()
    lateImport.reject(new Error('late failure'))
    await u3
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(importErrors).not.toHaveBeenCalled()
  })

  it.each(['executing', 'completed'])(
    'does not let an unrelated new upload claim an unowned %s restored Assembly',
    async (state) => {
      serveAssemblies(
        state === 'completed'
          ? { ok: 'ASSEMBLY_COMPLETED' }
          : { ok: 'ASSEMBLY_EXECUTING' },
      )
      const uppy = new Core()
      uppy.use(Transloadit, {
        importFromUploadURLs: true,
        waitForEncoding: state === 'completed',
        assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
      })
      const plugin = uppy.getPlugin('Transloadit')
      plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
      plugin.client.reserveFile = vi.fn(async () => {})
      plugin.client.addFile = vi.fn(async () => {})
      uppy.addUploader((fileIDs) => {
        for (const id of fileIDs) {
          uppy.emit('upload-success', uppy.getFile(id), {
            uploadURL: `https://example.com/${id}`,
          })
        }
      })

      uppy.emit('restored', {
        Transloadit: {
          assemblyResponse: {
            ...assemblyStatus('R1'),
            ...(state === 'completed' ? { ok: 'ASSEMBLY_COMPLETED' } : {}),
          },
        },
      })
      await plugin.restored

      const id = uppy.addFile({
        source: 'test',
        name: 'new.txt',
        data: new Blob(['new']),
      })
      const upload = uppy.upload()
      await vi.waitFor(() =>
        expect(plugin.client.createAssembly).toHaveBeenCalledOnce(),
      )
      expect(uppy.getFile(id).transloadit?.assembly).toBe('A1')
      await vi.waitFor(() =>
        expect(plugin.client.addFile).toHaveBeenCalledWith(
          expect.objectContaining({ assembly_id: 'A1' }),
          expect.objectContaining({ id }),
        ),
      )
      if (state === 'completed') {
        uppy.emit('transloadit:complete', {
          ...assemblyStatus('A1'),
          ok: 'ASSEMBLY_COMPLETED',
        })
      }
      const result = await upload
      expect(result.successful.map((f) => f.id)).toEqual([id])
      expect(result.transloadit?.map((s) => s.assembly_id)).toEqual(['A1'])
    },
  )

  it('tolerates unmappable restored inputs, resolves restored result localId, and skips update for completed restores', async () => {
    network.use(
      http.get(
        'https://api2.transloadit.com/ws',
        () => new HttpResponse(null, { status: 204 }),
      ),
      http.get('https://api2.transloadit.com/assemblies/:id', () =>
        HttpResponse.json({ error: 'unavailable' }, { status: 503 }),
      ),
    )
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      waitForEncoding: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.addFile = vi.fn(async () => {})
    uppy.addUploader((fileIDs) => {
      for (const id of fileIDs) {
        uppy.emit('upload-success', uppy.getFile(id), {
          uploadURL: `https://example.com/${id}`,
        })
      }
    })
    const localId = uppy.addFile({
      source: 'test',
      name: 'known.txt',
      data: new Blob(['known']),
    })
    uppy.setFileState(localId, {
      transloadit: { assembly: 'R1' },
      uploadURL: 'https://api2.transloadit.com/resumable/files/known',
    })
    uppy.setState({
      currentUploads: {
        U1: { fileIDs: [localId], step: 2, result: {} },
      },
    })

    // Completed Assembly with one unknown server-side input and one mapped local input.
    uppy.emit('restored', {
      Transloadit: {
        assemblyResponse: {
          ...assemblyStatus('R1'),
          ok: 'ASSEMBLY_COMPLETED',
          uploads: [
            {
              id: 'tl-server',
              tus_upload_url:
                'https://api2.transloadit.com/resumable/files/missing',
            },
            {
              id: 'tl-known',
              tus_upload_url:
                'https://api2.transloadit.com/resumable/files/known',
            },
          ],
          results: {
            step1: [{ id: 'res1', original_id: 'tl-known' }],
          },
        },
      },
    })
    await plugin.restored

    // Restored result resolved localId from the freshly restored files map, and
    // the 503 endpoint was never hit so the completed upload still succeeds.
    expect(plugin.getPluginState().results[0].result.localId).toBe(localId)
    const restoredResult = await uppy.restore('U1')
    expect(restoredResult.failed).toHaveLength(0)
    expect(restoredResult.successful.map((f) => f.id)).toEqual([localId])
  })

  it('unblocks #afterUpload on cancelAll() while restored updateAssembly() is still pending', async () => {
    const statusRequest = Promise.withResolvers()
    network.use(
      http.get(
        'https://api2.transloadit.com/ws',
        () => new HttpResponse(null, { status: 204 }),
      ),
      http.get('https://api2.transloadit.com/assemblies/:id', async () => {
        await statusRequest.promise
        return HttpResponse.json({
          ...assemblyStatus('R1'),
          ok: 'ASSEMBLY_EXECUTING',
        })
      }),
    )
    const uppy = new Core()
    uppy.use(Transloadit, {
      waitForEncoding: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.cancelAssembly = vi.fn(async () => {})
    const id = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    uppy.setFileState(id, { transloadit: { assembly: 'R1' } })
    uppy.setState({
      currentUploads: { U1: { fileIDs: [id], step: 2, result: {} } },
    })
    uppy.emit('restored', {
      Transloadit: { assemblyResponse: assemblyStatus('R1') },
    })

    const restoring = uppy.restore('U1')
    uppy.cancelAll()

    // Settles without waiting for statusRequest and without throwing on deleted files.
    const result = await restoring
    expect(result.failed).toHaveLength(0)
    expect(result.transloadit).toBeUndefined()
    statusRequest.resolve()
  })

  it('replays missing addFile imports when restoring an importFromUploadURLs upload after transfer completed', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.addFile = vi.fn(async () => {})
    uppy.addUploader(async () => {})
    const id = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    uppy.setFileState(id, {
      transloadit: { assembly: 'R1' },
      uploadURL: 'https://example.com/a.txt',
      progress: { ...uppy.getFile(id).progress, uploadComplete: true },
    })
    uppy.setState({
      currentUploads: { U1: { fileIDs: [id], step: 2, result: {} } },
    })
    uppy.emit('restored', {
      Transloadit: { assemblyResponse: assemblyStatus('R1') },
    })
    await plugin.restored

    const result = await uppy.restore('U1')

    expect(plugin.client.addFile).toHaveBeenCalledOnce()
    expect(plugin.client.addFile).toHaveBeenCalledWith(
      expect.objectContaining({ assembly_id: 'R1' }),
      expect.objectContaining({ id }),
    )
    expect(result.successful.map((f) => f.id)).toEqual([id])
  })

  it('omits result.transloadit when waitForEncoding upload fails before #afterUpload, and keeps admission closed for a fileless upload cancelled before preparation', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      waitForEncoding: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    plugin.client.submitError = vi.fn(async () => {})
    uppy.addUploader(([id]) => {
      uppy.emit('upload-error', uppy.getFile(id), new Error('upload failed'))
    })
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })

    const failedResult = await uppy.upload()
    expect(failedResult.failed).toHaveLength(1)
    expect(failedResult.transloadit).toBeUndefined()

    // Fileless upload cancelled while an earlier preprocessor is pending must
    // neither set result.transloadit nor reopen admission closed by someone else.
    const earlier = Promise.withResolvers()
    const uppy2 = new Core()
    uppy2.addPreProcessor(() => earlier.promise)
    uppy2.use(Transloadit, {
      waitForEncoding: true,
      assemblyOptions: async () => ({
        params: { auth: { key: 'k' }, template_id: 't' },
      }),
    })
    const fileless = uppy2.upload()
    await vi.waitFor(() =>
      expect(Object.keys(uppy2.getState().currentUploads)).toHaveLength(1),
    )
    uppy2.cancelAll()
    uppy2.setState({ allowNewUpload: false })
    earlier.resolve()
    const cancelledResult = await fileless
    expect(cancelledResult.transloadit).toBeUndefined()
    expect(uppy2.getState().allowNewUpload).toBe(false)
  })

  it('preserves allowMultipleUploadBatches: false and does not let removeFile() microtask clobber a synchronous newer upload', async () => {
    serveAssemblies()
    const uppy = new Core({ allowMultipleUploadBatches: false })
    let run = 0
    const secondPrep = Promise.withResolvers()
    uppy.addPreProcessor(async () => {
      if (++run === 2) await secondPrep.promise
    })
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    let created = 0
    plugin.client.createAssembly = vi.fn(async () =>
      assemblyStatus(`A${++created}`),
    )
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.addFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    const uploading = Promise.withResolvers()
    uppy.addUploader(async (fileIDs) => {
      await uploading.promise
      for (const id of fileIDs) {
        const file = uppy.getFile(id)
        if (file) {
          uppy.emit('upload-success', file, {
            uploadURL: `https://example.com/${file.name}`,
          })
        }
      }
    })

    const a = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const u1 = uppy.upload()
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A1'),
    )

    // Remove the only file and synchronously start a second upload.
    uppy.removeFile(a)
    uppy.addFile({ source: 'test', name: 'b.txt', data: new Blob(['b']) })
    const u2 = uppy.upload()
    expect(uppy.getState().allowNewUpload).toBe(false)

    await Promise.resolve()
    // Must remain false while U2 is in its earlier preprocessor.
    expect(uppy.getState().allowNewUpload).toBe(false)

    secondPrep.resolve()
    uploading.resolve()
    await Promise.all([u1, u2])
    // Must also stay false after U2 finishes because allowMultipleUploadBatches is false.
    expect(uppy.getState().allowNewUpload).toBe(false)
  })

  it('reopens admission if the plugin is removed from a synchronous state-update listener when closing admission', async () => {
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    uppy.on('state-update', (prev, next) => {
      if (prev.allowNewUpload && !next.allowNewUpload) {
        uppy.removePlugin(plugin)
      }
    })
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })

    await expect(uppy.upload()).rejects.toThrow('plugin was removed')
    expect(plugin.client.createAssembly).not.toHaveBeenCalled()
    expect(uppy.getState().allowNewUpload).toBe(true)
  })

  it('cancels an Assembly on cancelAll() inside preprocess-complete and immediately while reserveFile is still pending', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    let created = 0
    plugin.client.createAssembly = vi.fn(async () =>
      assemblyStatus(`A${++created}`),
    )
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    uppy.addUploader(async () => {})
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })
    uppy.once('preprocess-complete', () => uppy.cancelAll())

    await uppy.upload()

    expect(plugin.assembly).toBeUndefined()
    expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()
    expect(plugin.client.cancelAssembly.mock.calls[0][0].assembly_id).toBe('A1')

    // Now hold reserveFile open forever and verify cancelAll() dispatches DELETE immediately.
    const reserving = Promise.withResolvers()
    plugin.client.reserveFile = vi.fn(() => reserving.promise)
    uppy.addFile({ source: 'test', name: 'b.txt', data: new Blob(['b']) })
    const u2 = uppy.upload()
    await vi.waitFor(() =>
      expect(plugin.client.reserveFile).toHaveBeenCalledOnce(),
    )
    uppy.cancelAll()

    // Cancelled immediately without waiting for reserving to resolve.
    expect(plugin.client.cancelAssembly).toHaveBeenCalledTimes(2)
    expect(plugin.client.cancelAssembly.mock.calls[1][0].assembly_id).toBe('A2')

    reserving.resolve()
    await u2
    // Still only cancelled once for A2.
    expect(plugin.client.cancelAssembly).toHaveBeenCalledTimes(2)
  })

  it('does not overwrite a retried file when an overlapping upload finishes signing', async () => {
    serveAssemblies()
    const signer = deferredSignings(2)
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: signer.assemblyOptions,
    })
    const plugin = uppy.getPlugin('Transloadit')
    let created = 0
    plugin.client.createAssembly = vi.fn(async ({ expectedFiles }) =>
      assemblyStatus(`A${++created}`, { expectedFiles }),
    )
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.addFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    const uploading = Promise.withResolvers()
    uppy.addUploader(() => uploading.promise)

    const a = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    const b = uppy.addFile({
      source: 'test',
      name: 'b.txt',
      data: new Blob(['b']),
    })

    const first = uppy.upload()
    await vi.waitFor(() => expect(signer.calls).toBe(1))
    // Retry moves `a` into its own upload while `first` is awaiting signing.
    const retry = uppy.retryUpload(a)
    await vi.waitFor(() => expect(signer.calls).toBe(2))
    signer.signings[1].resolve({
      params: { auth: { key: 'k' }, template_id: 't' },
    })
    await vi.waitFor(() =>
      expect(uppy.getFile(a).transloadit?.assembly).toBe('A1'),
    )

    // Now `first` finishes signing: it must only create an Assembly for `b` (1 file)
    // and leave `a` pointing at A1.
    signer.signings[0].resolve({
      params: { auth: { key: 'k' }, template_id: 't' },
    })
    await vi.waitFor(() =>
      expect(uppy.getFile(b).transloadit?.assembly).toBe('A2'),
    )
    expect(uppy.getFile(a).transloadit?.assembly).toBe('A1')
    expect(plugin.client.createAssembly.mock.calls[1][0].expectedFiles).toBe(1)

    uppy.cancelAll()
    uploading.resolve()
    await Promise.all([first, retry])
  })

  it('resets uploadComplete and old tus uploadUrl when direct-Tus retry enters a new Assembly', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    // Replace Tus's uploader with a spy that checks what Tus would see.
    uppy.removePlugin(uppy.getPlugin('Tus'))
    const uploadedOnAttempt = []
    uppy.addUploader((fileIDs) => {
      for (const id of fileIDs) {
        const file = uppy.getFile(id)
        uploadedOnAttempt.push({
          uploadComplete: file.progress.uploadComplete,
          uploadUrl: file.tus?.uploadUrl,
          endpoint: file.tus?.endpoint,
        })
      }
    })
    let created = 0
    plugin.client.createAssembly = vi.fn(async () => ({
      ...assemblyStatus(`A${++created}`),
      tus_url: `https://api2.transloadit.com/resumable/A${created}/`,
    }))

    const id = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })
    // Simulate a file that completed uploading to a previous failed Assembly.
    uppy.setFileState(id, {
      error: 'encoding failed',
      uploadURL: 'https://api2.transloadit.com/resumable/OLD/123',
      tus: {
        endpoint: 'https://api2.transloadit.com/resumable/OLD/',
        uploadUrl: 'https://api2.transloadit.com/resumable/OLD/123',
      },
      progress: {
        ...uppy.getFile(id).progress,
        uploadComplete: true,
        uploadStarted: 1,
      },
    })

    await uppy.retryUpload(id)

    expect(uploadedOnAttempt).toEqual([
      {
        uploadComplete: false,
        uploadUrl: undefined,
        endpoint: 'https://api2.transloadit.com/resumable/A1/',
      },
    ])
  })

  it('fails unimported files on removePlugin() during importFromUploadURLs upload and allows reinstalling in Tus mode', async () => {
    serveAssemblies()
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.addFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    const uploading = Promise.withResolvers()
    uppy.addUploader(async ([id]) => {
      await uploading.promise
      uppy.emit('upload-success', uppy.getFile(id), {
        uploadURL: 'https://example.com/a',
      })
    })
    const id = uppy.addFile({
      source: 'test',
      name: 'a.txt',
      data: new Blob(['a']),
    })

    const upload = uppy.upload()
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A1'),
    )
    uppy.removePlugin(plugin)
    uploading.resolve()
    const result = await upload

    expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce()
    expect(plugin.client.addFile).not.toHaveBeenCalled()
    expect(result.successful).toHaveLength(0)
    expect(result.failed.map((f) => f.id)).toEqual([id])

    // Default Tus mode: removing Transloadit also removes its Tus instance so
    // reinstalling Transloadit succeeds cleanly.
    const uppy2 = new Core()
    uppy2.use(Transloadit, {
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    expect(uppy2.getPlugin('Tus')).toBeDefined()
    uppy2.removePlugin(uppy2.getPlugin('Transloadit'))
    expect(uppy2.getPlugin('Tus')).toBeUndefined()
    expect(() =>
      uppy2.use(Transloadit, {
        assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
      }),
    ).not.toThrow()
    expect(uppy2.getPlugin('Tus')).toBeDefined()
  })

  it('checks HTTP status in cancelAssembly, dispatches DELETE even if assembly-cancel listener throws, clears sibling postprocess on uploader reject, and avoids double upload-error on restored reservation failure', async () => {
    network.use(
      http.get(
        'https://api2.transloadit.com/ws',
        () => new HttpResponse(null, { status: 204 }),
      ),
      http.get('https://api2.transloadit.com/assemblies/:id', ({ params }) =>
        HttpResponse.json({
          ...assemblyStatus(params.id),
          ok: 'ASSEMBLY_EXECUTING',
        }),
      ),
      http.delete(
        'https://api2.transloadit.com/assemblies/A503',
        () =>
          new HttpResponse(null, { status: 503, statusText: 'Unavailable' }),
      ),
    )
    const uppy = new Core()
    uppy.use(Transloadit, {
      importFromUploadURLs: true,
      errorReporting: false,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const plugin = uppy.getPlugin('Transloadit')
    await expect(
      plugin.client.cancelAssembly(assemblyStatus('A503')),
    ).rejects.toThrow('Unavailable')

    // Throwing assembly-cancel listener must still dispatch DELETE.
    plugin.client.createAssembly = vi.fn(async () => assemblyStatus('A1'))
    plugin.client.reserveFile = vi.fn(async () => {})
    plugin.client.cancelAssembly = vi.fn(async () => {})
    const uploading = Promise.withResolvers()
    uppy.addUploader(() => uploading.promise)
    uppy.addFile({ source: 'test', name: 'a.txt', data: new Blob(['a']) })
    const u1 = uppy.upload()
    await vi.waitFor(() =>
      expect(plugin.assembly?.status.assembly_id).toBe('A1'),
    )
    const badListener = () => {
      throw new Error('listener boom')
    }
    uppy.once('transloadit:assembly-cancel', badListener)
    uppy.cancelAll()
    await vi.waitFor(() =>
      expect(plugin.client.cancelAssembly).toHaveBeenCalledOnce(),
    )
    uploading.resolve()
    await u1

    // #onTusError clears progress.postprocess on uploaded sibling when uploader rejects.
    const uppy2 = new Core()
    uppy2.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const p2 = uppy2.getPlugin('Transloadit')
    p2.client.createAssembly = vi.fn(async () => assemblyStatus('A2'))
    p2.client.reserveFile = vi.fn(async () => {})
    p2.client.addFile = vi.fn(async () => {})
    p2.client.cancelAssembly = vi.fn(async () => {})
    p2.client.submitError = vi.fn(async () => {})
    uppy2.addUploader(([f1, f2]) => {
      uppy2.emit('upload-success', uppy2.getFile(f1), {
        uploadURL: 'https://example.com/1',
      })
      uppy2.emit('upload-error', uppy2.getFile(f2), new Error('f2 failed'))
      return Promise.reject(new Error('uploader rejected'))
    })
    const f1 = uppy2.addFile({
      source: 'test',
      name: '1.txt',
      data: new Blob(['1']),
    })
    uppy2.addFile({ source: 'test', name: '2.txt', data: new Blob(['2']) })
    await uppy2.upload().catch(() => {})
    expect(uppy2.getFile(f1).error).toBeTruthy()
    expect(uppy2.getFile(f1).progress.postprocess).toBeUndefined()

    // Restored Assembly error before pending reservation rejects emits upload-error once.
    const uppy3 = new Core()
    uppy3.use(Transloadit, {
      importFromUploadURLs: true,
      assemblyOptions: { params: { auth: { key: 'k' }, template_id: 't' } },
    })
    const p3 = uppy3.getPlugin('Transloadit')
    const reserving = Promise.withResolvers()
    p3.client.reserveFile = vi.fn(() => reserving.promise)
    p3.client.submitError = vi.fn(async () => {})
    const f3 = uppy3.addFile({
      source: 'test',
      name: '3.txt',
      data: new Blob(['3']),
    })
    uppy3.setFileState(f3, { transloadit: { assembly: 'R3' } })
    uppy3.emit('restored', {
      Transloadit: { assemblyResponse: assemblyStatus('R3') },
    })
    await p3.restored
    const errors = vi.fn()
    uppy3.on('upload-error', errors)
    const u3 = uppy3.upload()
    await vi.waitFor(() => expect(p3.client.reserveFile).toHaveBeenCalledOnce())
    p3.assembly.emit('error', new Error('server failed'))
    reserving.reject(new Error('reservation rejected'))
    await expect(u3).rejects.toThrow('reservation rejected')
    expect(errors).toHaveBeenCalledOnce()
    expect(uppy3.getFile(f3).error).toBe('server failed')
  })
})
