import '@uppy-dev/msw-setup'

import { network } from 'virtual:msw'
import Uppy from '@uppy/core'
import Dashboard from '@uppy/dashboard'
import Heic from '@uppy/heic'
import { heicToDecoder } from '@uppy/heic/heic-to'
import ImageEditor from '@uppy/image-editor'
import XHRUpload from '@uppy/xhr-upload'
import { bypass, HttpResponse, http } from 'msw'
import { afterEach, expect, it, vi } from 'vitest'

import fixture from '../fixtures/portrait.heic?url'

async function photo(name = 'IMG.0001.HEIC', type = 'image/heic') {
  return new File([await (await fetch(bypass(fixture))).blob()], name, { type })
}

async function pngAsHeic(
  width: number,
  height: number,
  fillStyle = 'rgba(0, 128, 255, 0)',
  name = 'native.heic',
) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = fillStyle
  ctx.fillRect(0, 0, width, height)
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result)
      else reject(new Error('Failed to create PNG fixture'))
    }, 'image/png')
  })
  return new File([blob], name, {
    type: 'image/heic',
    lastModified: 1700000000000,
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it('waits on immediate upload and keeps the ID, user metadata and actual JPEG bytes together', async () => {
  using uppy = new Uppy().use(Heic, { decoder: heicToDecoder })
  const file = await photo('IMG.0001.HEIF', 'application/octet-stream')
  const id = uppy.addFile({
    name: file.name,
    data: file,
    type: file.type,
    meta: { relativePath: 'trips/IMG.0001.HEIF' },
  })
  uppy.setFileMeta(id, { name: 'My trip v1.2', caption: 'Taken today' })
  const uploader = vi.fn(async () => {
    const converted = uppy.getFile(id)
    const data = converted.data as File
    expect(converted).toMatchObject({
      name: 'IMG.0001.jpg',
      type: 'image/jpeg',
      extension: 'jpg',
      size: data.size,
      progress: { bytesTotal: data.size },
      meta: {
        // Preserves dotted user renames without stripping `.2`.
        name: 'My trip v1.2.jpg',
        type: 'image/jpeg',
        relativePath: 'trips/IMG.0001.jpg',
        caption: 'Taken today',
      },
    })
    expect(data.name).toBe(converted.name)
    expect([...new Uint8Array(await data.slice(0, 3).arrayBuffer())]).toEqual([
      255, 216, 255,
    ])
    const bitmap = await createImageBitmap(data)
    expect([bitmap.width, bitmap.height]).toEqual([32, 64])
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    // The fixture stores red on the left and blue on the right, rotated 90° clockwise.
    expect(ctx.getImageData(16, 8, 1, 1).data[0]).toBeGreaterThan(200)
    expect(ctx.getImageData(16, 56, 1, 1).data[2]).toBeGreaterThan(200)
  })
  uppy.addUploader(uploader)
  await uppy.upload()
  expect(uploader).toHaveBeenCalledOnce()
})

it('detects .hif files and MIME parameters, rejects image/heic-sequence, and reports failed files in result.failed', async () => {
  using uppy = new Uppy().use(Heic, { decoder: heicToDecoder })
  const hifFile = await photo('DSC0001.HIF', 'application/octet-stream')
  const paramFile = await photo('param.heic', 'image/heic; charset=binary')
  const seqFile = new File(['seq'], 'burst.heic', {
    type: 'image/heic-sequence',
  })
  const hifId = uppy.addFile(hifFile)
  const paramId = uppy.addFile(paramFile)
  const seqId = uppy.addFile(seqFile)

  const uploadedIds: string[] = []
  const uploadErrors: string[] = []
  uppy.on('upload-error', (file, err) => {
    if (file) uploadErrors.push(`${file.id}:${err.message}`)
  })
  uppy.addUploader((ids) => {
    uploadedIds.push(...ids)
    return Promise.resolve()
  })

  const result = await uppy.upload()
  expect(uploadedIds.sort()).toEqual([hifId, paramId].sort())
  expect(result?.successful?.map((file) => file.id).sort()).toEqual(
    [hifId, paramId].sort(),
  )
  expect(result?.failed?.map((file) => file.id)).toEqual([seqId])
  expect(uppy.getFile(hifId).name).toBe('DSC0001.jpg')
  expect(uppy.getFile(hifId).type).toBe('image/jpeg')
  expect(uppy.getFile(paramId).type).toBe('image/jpeg')
  expect(uppy.getFile(seqId).error).toContain('HEIF image sequences')
  expect(uploadErrors).toEqual([
    expect.stringContaining(`${seqId}:HEIF image sequences`),
  ])
})

it('exercises native decode path, enforces maxWidth/maxHeight/maxPixels, paints white alpha backdrop, and preserves lastModified', async () => {
  using uppy = new Uppy().use(Heic, {
    maxWidth: 40,
    maxHeight: 40,
    maxPixels: 800,
  })
  // A transparent 80x40 PNG named .heic decodes natively in Chromium so CI
  // exercises `encodeDrawableToJpeg` without requiring WebKit.
  const file = await pngAsHeic(80, 40, 'rgba(0, 0, 0, 0)', 'transparent.heic')
  const id = uppy.addFile(file)
  await uppy.upload()
  const converted = uppy.getFile(id)
  const data = converted.data as File
  expect(converted.type).toBe('image/jpeg')
  expect(converted.name).toBe('transparent.jpg')
  expect(data.lastModified).toBe(1700000000000)

  const bitmap = await createImageBitmap(data)
  expect(bitmap.width * bitmap.height).toBeLessThanOrEqual(800)
  expect(bitmap.width).toBeLessThanOrEqual(40)
  expect(bitmap.height).toBeLessThanOrEqual(40)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  const [r, g, b] = ctx.getImageData(10, 10, 1, 1).data
  // Transparent pixels should be flattened onto white, not black.
  expect(r).toBeGreaterThan(240)
  expect(g).toBeGreaterThan(240)
  expect(b).toBeGreaterThan(240)
})

it('aborts timed-out custom decoders without aborting successful ones, and releases the queue', async () => {
  let calls = 0
  const signals: AbortSignal[] = []
  using uppy = new Uppy().use(Heic, {
    timeout: 40,
    decoder: async (_source, { signal }) => {
      calls += 1
      signals.push(signal)
      if (calls === 1) {
        return new Promise<Blob>(() => {
          // Simulate a hung worker that never settles.
        })
      }
      const canvas = document.createElement('canvas')
      canvas.width = 8
      canvas.height = 8
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#00ff00'
      ctx.fillRect(0, 0, 8, 8)
      return await createImageBitmap(canvas)
    },
  })

  const firstId = uppy.addFile(
    new File(['hung'], 'hung.heic', { type: 'image/heic' }),
  )
  const firstResult = await uppy.upload()
  expect(firstResult?.failed?.map((file) => file.id)).toEqual([firstId])
  expect(signals[0]!.aborted).toBe(true)
  uppy.removeFile(firstId)

  const secondId = uppy.addFile(
    new File(['ok'], 'ok.heic', { type: 'image/heic' }),
  )
  const secondResult = await uppy.upload()
  expect(secondResult?.successful?.map((file) => file.id)).toEqual([secondId])
  expect(uppy.getFile(secondId).type).toBe('image/jpeg')
  // Successful conversion must NOT self-abort the decoder signal.
  expect(signals[1]!.aborted).toBe(false)
  expect(calls).toBe(2)
})

it('previews on selection, saves a real crop, and sends that JPEG through XHR', async () => {
  const target = document.body.appendChild(document.createElement('div'))
  using uppy = new Uppy()
    .use(Heic, { decoder: heicToDecoder })
    .use(Dashboard, { inline: true, target })
    .use(ImageEditor)
    .use(XHRUpload, { endpoint: '/heic-upload' })
  const received: File[] = []
  network.use(
    http.post('*/heic-upload', async ({ request }) => {
      received.push((await request.formData()).get('file') as File)
      return HttpResponse.json({ url: '/finished.jpg' })
    }),
  )
  const id = uppy.addFile(await photo())
  await vi.waitFor(() => expect(uppy.getFile(id).preview).toBeTruthy(), {
    timeout: 5000,
  })
  const converted = uppy.getFile(id)
  const editor = uppy.getPlugin('ImageEditor')!
  expect(editor.canEditFile(converted)).toBe(true)
  uppy.getPlugin('Dashboard')!.openFileEditor(converted)
  await vi.waitFor(() =>
    expect(editor.getPluginState().cropperReady).toBe(true),
  )
  editor.cropper!.setData({ x: 0, y: 0, width: 16, height: 24 })
  const saved = new Promise<void>((resolve) =>
    uppy.once('file-editor:complete', () => resolve()),
  )
  editor.save()
  await saved
  const edited = uppy.getFile(id).data as File
  expect(edited).not.toBe(converted.data)
  expect((await uppy.upload())?.successful).toHaveLength(1)
  const [uploaded] = received
  expect(uploaded!.name).toBe('IMG.0001.jpg')
  expect(uploaded!.type).toBe('image/jpeg')
  expect(new Uint8Array(await uploaded!.arrayBuffer())).toEqual(
    new Uint8Array(await edited.arrayBuffer()),
  )
  const bitmap = await createImageBitmap(uploaded!)
  expect(bitmap.width).toBeLessThan(32)
  expect(bitmap.height).toBe(24)
  bitmap.close()
})

it('excludes corrupt HEICs from uploaders, reports them in result.failed, and preserves unrelated global errors on removal', async () => {
  using uppy = new Uppy().use(Heic, { decoder: heicToDecoder })
  const text = new File(['hello'], 'hello.txt', { type: 'text/plain' })
  const otherID = uppy.addFile(text)
  const badID = uppy.addFile(
    new File(['invalid'], 'bad.heic', { type: 'image/heic' }),
  )
  const receivedIds: string[] = []
  const uploader = vi.fn((ids: string[]) => {
    receivedIds.push(...ids)
    return Promise.resolve()
  })
  uppy.addUploader(uploader)

  const result = await uppy.upload()
  expect(uploader).toHaveBeenCalledOnce()
  expect(receivedIds).toEqual([otherID])
  expect(result?.successful?.map((file) => file.id)).toEqual([otherID])
  expect(result?.failed?.map((file) => file.id)).toEqual([badID])
  expect(uppy.getFile(otherID).error).toBeFalsy()
  expect(uppy.getFile(otherID).data).toBe(text)
  expect(uppy.getFile(badID).error).toContain('Could not convert bad.heic')

  // An unrelated global error must not be cleared when badID is removed.
  uppy.setState({ error: 'Unrelated server error' })
  uppy.removeFile(badID)
  expect(uppy.getState().error).toBe('Unrelated server error')
})

it('does not block subsequent autoProceed uploads after a failed HEIC', async () => {
  using uppy = new Uppy({ autoProceed: true }).use(Heic, {
    decoder: heicToDecoder,
  })
  const uploaded: string[] = []
  uppy.addUploader((ids) => {
    uploaded.push(...ids)
    return Promise.resolve()
  })

  const firstDone = new Promise<void>((resolve) =>
    uppy.once('complete', () => resolve()),
  )
  const badID = uppy.addFile(
    new File(['seq'], 'burst.heic', { type: 'image/heic-sequence' }),
  )
  await firstDone
  expect(uploaded).toEqual([])
  expect(uppy.getFile(badID).error).toContain('HEIF image sequences')

  const secondDone = new Promise<void>((resolve) =>
    uppy.once('complete', () => resolve()),
  )
  const goodID = uppy.addFile(
    new File(['hello'], 'hello.txt', { type: 'text/plain' }),
  )
  await secondDone
  expect(uploaded).toEqual([goodID])
})

it('does not resurrect a sibling removed synchronously inside an upload-error listener', async () => {
  using uppy = new Uppy().use(Heic, { decoder: heicToDecoder })
  const siblingID = uppy.addFile(
    new File(['hello'], 'hello.txt', { type: 'text/plain' }),
  )
  const badID = uppy.addFile(
    new File(['seq'], 'burst.heic', { type: 'image/heic-sequence' }),
  )
  uppy.once('upload-error', () => {
    uppy.removeFile(siblingID)
  })
  const receivedIds: string[] = []
  uppy.addUploader((ids) => {
    receivedIds.push(...ids)
    return Promise.resolve()
  })
  const result = await uppy.upload()
  expect(receivedIds).toEqual([])
  expect(result?.failed?.map((file) => file.id)).toEqual([badID])
})

it('handles uppy.clear() followed by re-adding the same file', async () => {
  using uppy = new Uppy().use(Heic, { decoder: heicToDecoder })
  const first = await photo('repeat.heic')
  uppy.addFile(first)
  uppy.clear()
  const second = await photo('repeat.heic')
  const id = uppy.addFile(second)
  await uppy.upload()
  expect(uppy.getFile(id).type).toBe('image/jpeg')
  expect(uppy.getFile(id).name).toBe('repeat.jpg')
})

it('reconverts Golden Retriever ghost files even when persisted uploadStarted was truthy', async () => {
  using uppy = new Uppy().use(Heic, { decoder: heicToDecoder })
  const original = await photo('ghost.heic')
  const id = uppy.addFile(original)
  await vi.waitFor(() => expect(uppy.getFile(id).type).toBe('image/jpeg'), {
    timeout: 5000,
  })

  // Simulate Golden Retriever restoring an interrupted upload ghost without blob data.
  const persisted = uppy.getFile(id)
  uppy.setFileState(id, {
    isGhost: true,
    data: { size: persisted.size },
    progress: {
      ...persisted.progress,
      uploadStarted: Date.now(),
      bytesUploaded: 10,
      bytesTotal: persisted.size,
    },
  })

  // Reselecting the original HEIC restores `data` while keeping persisted JPEG metadata.
  uppy.addFile(original)
  const uploaded: File[] = []
  uppy.addUploader((ids) => {
    for (const fileID of ids) {
      uploaded.push(uppy.getFile(fileID).data as File)
    }
    return Promise.resolve()
  })
  await uppy.upload()
  expect(uploaded).toHaveLength(1)
  expect(uploaded[0]!.type).toBe('image/jpeg')
  expect([
    ...new Uint8Array(await uploaded[0]!.slice(0, 3).arrayBuffer()),
  ]).toEqual([255, 216, 255])
})

it('discards active and queued removals even if the identical file is immediately re-added', async () => {
  using uppy = new Uppy().use(Heic, { decoder: heicToDecoder })
  const first = await photo()
  const second = await photo('queued.heic')
  const id = uppy.addFile(first)
  const queuedID = uppy.addFile(second)
  const previews = vi.fn()
  uppy.on('thumbnail:request', previews)
  uppy.removeFile(queuedID)
  uppy.removeFile(id)
  expect(uppy.addFile(first)).toBe(id)
  await uppy.upload()
  expect(previews).toHaveBeenCalledOnce()
  expect(uppy.getFile(id).type).toBe('image/jpeg')
  expect(uppy.getFile(queuedID)).toBeUndefined()
})

it('rejects a pending upload when the modifier is uninstalled', async () => {
  using uppy = new Uppy().use(Heic, { decoder: heicToDecoder })
  uppy.addFile(await photo())
  const uploader = vi.fn(() => Promise.resolve())
  uppy.addUploader(uploader)
  const upload = uppy.upload()
  uppy.removePlugin(uppy.getPlugin('Heic')!)
  await expect(upload).rejects.toThrow()
  expect(uploader).not.toHaveBeenCalled()
})

it('converts previously selected local files and leaves Companion files with their provider', async () => {
  using uppy = new Uppy()
  const id = uppy.addFile(await photo())
  const remote = uppy.addFile({
    name: 'cloud.heif',
    type: 'image/heif',
    data: { size: 100 },
    isRemote: true,
  })
  uppy.use(Heic, { decoder: heicToDecoder })
  await uppy.upload()
  expect(uppy.getFile(id).type).toBe('image/jpeg')
  expect(uppy.getFile(remote).type).toBe('image/heif')
})

it('uploads the rest of an active batch when a queued photo is removed', async () => {
  using uppy = new Uppy().use(Heic, { decoder: heicToDecoder })
  const first = await photo()
  const second = await photo('queued.heic')
  const keep = uppy.addFile(first)
  const drop = uppy.addFile(second)
  const uploader = vi.fn((ids: string[]) => {
    expect(ids).toEqual([keep])
    expect(uppy.getFile(keep).type).toBe('image/jpeg')
    return Promise.resolve()
  })
  uppy.addUploader(uploader)
  const upload = uppy.upload()
  uppy.removeFile(drop)
  await upload
  expect(uploader).toHaveBeenCalledOnce()
})

it('holds autoProceed for an eager conversion', async () => {
  using uppy = new Uppy({ autoProceed: true }).use(Heic, {
    decoder: heicToDecoder,
  })
  let uploadedType: string | undefined
  uppy.addUploader(([id]) => {
    uploadedType = uppy.getFile(id!).type
    return Promise.resolve()
  })
  const complete = new Promise<void>((resolve) =>
    uppy.once('complete', () => resolve()),
  )
  uppy.addFile(await photo())
  await complete
  expect(uploadedType).toBe('image/jpeg')
})

it('retries a failed HEIC from Dashboard without failing valid files in a single-batch flow', async () => {
  const target = document.body.appendChild(document.createElement('div'))
  using uppy = new Uppy({ allowMultipleUploadBatches: false })
    .use(Heic, { decoder: heicToDecoder })
    .use(Dashboard, { inline: true, target })
    .use(XHRUpload, { endpoint: '/retry' })
  const received: string[] = []
  network.use(
    http.post('*/retry', async ({ request }) => {
      const file = (await request.formData()).get('file') as File
      received.push(file.name)
      return HttpResponse.json({})
    }),
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementationOnce((cb) =>
    cb(null),
  )
  uppy.addFile(await photo())
  uppy.addFile(new File(['text'], 'note.txt', { type: 'text/plain' }))
  const initialResult = await uppy.upload()
  expect(received).toEqual(['note.txt'])
  expect(initialResult?.failed).toHaveLength(1)

  const complete = new Promise<void>((resolve) =>
    uppy.once('complete', () => resolve()),
  )
  const retry = await vi.waitFor(() => {
    const button = target.querySelector<HTMLButtonElement>(
      '.uppy-StatusBar-actionBtn--retry',
    )
    expect(button).toBeTruthy()
    return button!
  })
  retry.click()
  await complete
  expect(received.sort()).toEqual(['IMG.0001.jpg', 'note.txt'])
})

it('honors removal from a synchronous preprocessing completion listener', async () => {
  using uppy = new Uppy().use(Heic, { decoder: heicToDecoder })
  const first = await photo()
  const second = await photo('second.heic')
  const keep = uppy.addFile(first)
  const drop = uppy.addFile(second)
  uppy.once('preprocess-complete', () => uppy.removeFile(drop))
  const result = await uppy.upload()
  expect(result?.successful?.map((file) => file.id)).toEqual([keep])
})
