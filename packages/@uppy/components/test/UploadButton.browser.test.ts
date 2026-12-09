import Uppy from '@uppy/core'
import { h, render } from 'preact'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'

import UploadButton from '../lib/UploadButton.js'
import { createUppyEventAdapter } from '../lib/uppyEventAdapter.js'

function mountUploadButton(uppy: Uppy) {
  const container = document.createElement('div')
  document.body.append(container)
  let status: Parameters<
    Parameters<typeof createUppyEventAdapter>[0]['onStatusChange']
  >[0] = 'init'
  let progress = 0
  const draw = () =>
    render(h(UploadButton, { ctx: { uppy, status, progress } }), container)
  const connect = () =>
    createUppyEventAdapter({
      uppy,
      onProgressChange: (nextProgress) => {
        progress = nextProgress
        draw()
      },
      onStatusChange: (nextStatus) => {
        status = nextStatus
        draw()
      },
    })
  let adapter = connect()
  return {
    remount: () => {
      adapter.cleanup()
      // Reset local state to simulate a fresh provider mount.
      status = 'init'
      progress = 0
      draw()
      adapter = connect()
    },
    cleanup: () => {
      adapter.cleanup()
      render(null, container)
      container.remove()
    },
  }
}

test.each([false, true])(
  'retries only failed files (mixed batch: %s)',
  async (mixed) => {
    using uppy = new Uppy()
    const ui = mountUploadButton(uppy)
    try {
      const failID = uppy.addFile(new File(['a'], 'a.txt'))
      if (mixed) uppy.addFile(new File(['b'], 'b.txt'))
      const attempts: string[][] = []
      uppy.addUploader((ids) => {
        attempts.push([...ids])
        uppy.emit('upload-start', uppy.getFilesByIds(ids))
        for (const id of ids) {
          const file = uppy.getFile(id)
          if (attempts.length === 1 && id === failID) {
            uppy.emit('upload-error', file, new Error('Upload failed'))
          } else {
            uppy.emit('upload-success', file, { status: 200, body: {} })
          }
        }
        return Promise.resolve()
      })

      await page.getByRole('button', { name: 'Upload', exact: true }).click()
      const retry = page.getByRole('button', { name: 'Retry' })
      await expect.element(retry).toBeVisible()
      ui.remount()
      await retry.click()
      const complete = page.getByRole('button', { name: 'Complete' })
      await expect.element(complete).toBeVisible()
      await expect.element(complete).toBeDisabled()
      expect(attempts).toEqual([
        uppy.getFiles().map((file) => file.id),
        [failID],
      ])
    } finally {
      ui.cleanup()
    }
  },
)

test('recovers to Retry and reports error when retryAll() rejects without upload-error', async () => {
  using uppy = new Uppy()
  const ui = mountUploadButton(uppy)
  const onError = vi.fn()
  uppy.on('error', onError)
  try {
    const failID = uppy.addFile(new File(['a'], 'a.txt'))
    const attempts: string[][] = []
    uppy.addUploader((ids) => {
      attempts.push([...ids])
      if (attempts.length === 1) {
        uppy.emit('upload-start', uppy.getFilesByIds(ids))
        uppy.emit('upload-error', uppy.getFile(failID), new Error('First fail'))
        return Promise.resolve()
      }
      if (attempts.length === 2) {
        return Promise.reject(new Error('Network down'))
      }
      uppy.emit('upload-start', uppy.getFilesByIds(ids))
      uppy.emit('upload-success', uppy.getFile(failID), {
        status: 200,
        body: {},
      })
      return Promise.resolve()
    })

    await page.getByRole('button', { name: 'Upload', exact: true }).click()
    const retry = page.getByRole('button', { name: 'Retry' })
    await expect.element(retry).toBeVisible()
    onError.mockClear()

    await retry.click()
    await expect.element(retry).toBeVisible()
    await expect.element(retry).toBeEnabled()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0]?.[0]).toMatchObject({
      message: 'Network down',
    })

    await retry.click()
    await expect
      .element(page.getByRole('button', { name: 'Complete' }))
      .toBeVisible()
    expect(attempts).toEqual([[failID], [failID], [failID]])
  } finally {
    ui.cleanup()
  }
})

test('recovers to Retry without duplicate error when retry emits upload-error then rejects', async () => {
  using uppy = new Uppy()
  const ui = mountUploadButton(uppy)
  const onError = vi.fn()
  uppy.on('error', onError)
  try {
    uppy.addFile(new File(['a'], 'a.txt'))
    let attempt = 0
    uppy.addPreProcessor((ids) => {
      attempt += 1
      if (attempt <= 2) {
        const err = new Error(`Preprocess fail ${attempt}`)
        for (const id of ids) {
          uppy.emit('upload-error', uppy.getFile(id), err)
        }
        return Promise.reject(err)
      }
      return Promise.resolve()
    })
    uppy.addUploader((ids) => {
      uppy.emit('upload-start', uppy.getFilesByIds(ids))
      for (const id of ids) {
        uppy.emit('upload-success', uppy.getFile(id), { status: 200, body: {} })
      }
      return Promise.resolve()
    })

    await page.getByRole('button', { name: 'Upload', exact: true }).click()
    const retry = page.getByRole('button', { name: 'Retry' })
    await expect.element(retry).toBeVisible()
    onError.mockClear()

    await retry.click()
    await expect.element(retry).toBeVisible()
    await expect.element(retry).toBeEnabled()
    expect(onError).toHaveBeenCalledTimes(1)

    await retry.click()
    await expect
      .element(page.getByRole('button', { name: 'Complete' }))
      .toBeVisible()
  } finally {
    ui.cleanup()
  }
})

test('keeps Upload instead of Retry for required-metadata validation errors', async () => {
  using uppy = new Uppy({
    restrictions: {
      requiredMetaFields: ['caption'],
    },
  })
  const ui = mountUploadButton(uppy)
  try {
    const fileA = uppy.addFile(new File(['a'], 'a.txt'))
    const fileB = uppy.addFile(new File(['b'], 'b.txt'))
    const uploaded: string[][] = []
    uppy.addUploader((ids) => {
      uploaded.push([...ids])
      uppy.emit('upload-start', uppy.getFilesByIds(ids))
      for (const id of ids) {
        uppy.emit('upload-success', uppy.getFile(id), { status: 200, body: {} })
      }
      return Promise.resolve()
    })

    const upload = page.getByRole('button', { name: 'Upload', exact: true })
    await upload.click()
    await expect.element(upload).toBeVisible()
    await expect.element(upload).toBeEnabled()

    // Fixing metadata on only one file and retrying validation must still keep Upload.
    uppy.setFileMeta(fileA, { caption: 'provided' })
    await upload.click()
    await expect.element(upload).toBeVisible()
    await expect.element(upload).toBeEnabled()
    expect(uploaded).toEqual([])

    // Removing the remaining invalid file or remounting must not switch to Retry.
    uppy.removeFile(fileB)
    await expect.element(upload).toBeVisible()
    ui.remount()
    await expect.element(upload).toBeVisible()

    // Uploading now succeeds cleanly and reaches disabled Complete (not Retry).
    await upload.click()
    const complete = page.getByRole('button', { name: 'Complete' })
    await expect.element(complete).toBeVisible()
    await expect.element(complete).toBeDisabled()
    expect(uploaded).toEqual([[fileA]])
  } finally {
    ui.cleanup()
  }
})

test('stays uploading while another file in the batch is still in progress', async () => {
  using uppy = new Uppy()
  const ui = mountUploadButton(uppy)
  try {
    const failID = uppy.addFile(new File(['a'], 'a.txt'))
    const slowID = uppy.addFile(new File(['b'], 'b.txt'))
    let finishSlow = () => {}
    const slowGate = new Promise<void>((resolve) => {
      finishSlow = resolve
    })
    const attempts: string[][] = []

    uppy.addUploader(async (ids) => {
      attempts.push([...ids])
      uppy.emit('upload-start', uppy.getFilesByIds(ids))
      if (attempts.length === 1) {
        uppy.emit('upload-error', uppy.getFile(failID), new Error('a failed'))
        await slowGate
        uppy.emit('upload-success', uppy.getFile(slowID), {
          status: 200,
          body: {},
        })
      } else {
        for (const id of ids) {
          uppy.emit('upload-success', uppy.getFile(id), {
            status: 200,
            body: {},
          })
        }
      }
    })

    await page.getByRole('button', { name: 'Upload', exact: true }).click()
    await expect
      .element(page.getByRole('button', { name: 'Cancel' }))
      .toBeVisible()
    await expect
      .element(page.getByRole('button', { name: 'Retry' }))
      .not.toBeInTheDocument()

    finishSlow()
    const retry = page.getByRole('button', { name: 'Retry' })
    await expect.element(retry).toBeVisible()

    await retry.click()
    await expect
      .element(page.getByRole('button', { name: 'Complete' }))
      .toBeVisible()
    expect(attempts).toEqual([[failID, slowID], [failID]])
  } finally {
    ui.cleanup()
  }
})

test('resets to disabled Upload when uppy.clear() is called', async () => {
  using uppy = new Uppy()
  const ui = mountUploadButton(uppy)
  try {
    uppy.addFile(new File(['a'], 'a.txt'))
    const upload = page.getByRole('button', { name: 'Upload', exact: true })
    await expect.element(upload).toBeEnabled()

    uppy.clear()
    await expect.element(upload).toBeDisabled()
  } finally {
    ui.cleanup()
  }
})

test('does not stamp AbortError onto a re-added file with the same ID after cancelAll()', async () => {
  using uppy = new Uppy()
  const ui = mountUploadButton(uppy)
  try {
    const file = new File(['a'], 'a.txt', { lastModified: 1_700_000_000_000 })
    const fileID = uppy.addFile(file)
    let rejectRetry: (err: Error) => void = () => {}
    let attempt = 0

    uppy.addUploader((ids) => {
      attempt += 1
      uppy.emit('upload-start', uppy.getFilesByIds(ids))
      if (attempt === 1) {
        uppy.emit('upload-error', uppy.getFile(fileID), new Error('First fail'))
        return Promise.resolve()
      }
      return new Promise((_resolve, reject) => {
        rejectRetry = reject
      })
    })

    await page.getByRole('button', { name: 'Upload', exact: true }).click()
    const retry = page.getByRole('button', { name: 'Retry' })
    await expect.element(retry).toBeVisible()

    await retry.click()
    await expect
      .element(page.getByRole('button', { name: 'Cancel' }))
      .toBeVisible()

    await page.getByRole('button', { name: 'Cancel' }).click()
    const readdedID = uppy.addFile(file)
    expect(readdedID).toBe(fileID)

    rejectRetry(new Error('Aborted'))
    await new Promise((resolve) => setTimeout(resolve, 0))

    const upload = page.getByRole('button', { name: 'Upload', exact: true })
    await expect.element(upload).toBeVisible()
    await expect.element(upload).toBeEnabled()
    expect(uppy.getFile(readdedID).error).toBeUndefined()
  } finally {
    ui.cleanup()
  }
})

test('recovers to Retry when initial upload() rejects without upload-error and handles onBeforeUpload false', async () => {
  let allowUpload = false
  using uppy = new Uppy({
    onBeforeUpload: () => allowUpload,
  })
  const ui = mountUploadButton(uppy)
  try {
    const fileID = uppy.addFile(new File(['a'], 'a.txt'))
    let attempt = 0
    uppy.addPreProcessor(() => {
      attempt += 1
      if (attempt === 1) {
        return Promise.reject({ message: 'Quota exceeded' })
      }
      return Promise.resolve()
    })
    uppy.addUploader((ids) => {
      uppy.emit('upload-start', uppy.getFilesByIds(ids))
      for (const id of ids) {
        uppy.emit('upload-success', uppy.getFile(id), { status: 200, body: {} })
      }
      return Promise.resolve()
    })

    const upload = page.getByRole('button', { name: 'Upload', exact: true })
    await upload.click()
    await expect.element(upload).toBeVisible()
    await expect.element(upload).toBeEnabled()
    expect(uppy.getFile(fileID).error).toBeUndefined()

    allowUpload = true
    await upload.click()
    const retry = page.getByRole('button', { name: 'Retry' })
    await expect.element(retry).toBeVisible()
    expect(uppy.getFile(fileID).error).toBe('Quota exceeded')

    await retry.click()
    await expect
      .element(page.getByRole('button', { name: 'Complete' }))
      .toBeVisible()
  } finally {
    ui.cleanup()
  }
})

test('syncs status on resetProgress(), retryUpload(), and multi-file pause transitions', async () => {
  using uppy = new Uppy()
  uppy.setState({
    capabilities: { ...uppy.getState().capabilities, resumableUploads: true },
  })
  const ui = mountUploadButton(uppy)
  try {
    const fileA = uppy.addFile(new File(['a'], 'a.txt'))
    const fileB = uppy.addFile(new File(['b'], 'b.txt'))
    let finishB = () => {}
    let finishA = () => {}
    const gateB = new Promise<void>((resolve) => {
      finishB = resolve
    })
    const gateA = new Promise<void>((resolve) => {
      finishA = resolve
    })
    let attempt = 0

    uppy.addUploader(async (ids) => {
      attempt += 1
      uppy.emit('upload-start', uppy.getFilesByIds(ids))
      if (attempt === 1) {
        await gateB
        uppy.emit('upload-success', uppy.getFile(fileB), {
          status: 200,
          body: {},
        })
        await gateA
        uppy.emit('upload-error', uppy.getFile(fileA), new Error('a failed'))
      } else {
        for (const id of ids) {
          uppy.emit('upload-success', uppy.getFile(id), {
            status: 200,
            body: {},
          })
        }
      }
    })

    await page.getByRole('button', { name: 'Upload', exact: true }).click()
    await expect
      .element(page.getByRole('button', { name: 'Pause' }))
      .toBeVisible()

    // Pause only fileA while fileB is still uploading; once fileB finishes,
    // all remaining in-progress files are paused, so the button must show Resume.
    uppy.pauseResume(fileA)
    finishB()
    await expect
      .element(page.getByRole('button', { name: 'Resume' }))
      .toBeVisible()

    uppy.resumeAll()
    finishA()
    await expect
      .element(page.getByRole('button', { name: 'Retry' }))
      .toBeVisible()

    // Single-file retryUpload() does not emit `complete`, but status must still update.
    await uppy.retryUpload(fileA)
    const complete = page.getByRole('button', { name: 'Complete' })
    await expect.element(complete).toBeVisible()
    await expect.element(complete).toBeDisabled()

    // resetProgress() must move back from disabled Complete to enabled Upload.
    uppy.resetProgress()
    const upload = page.getByRole('button', { name: 'Upload', exact: true })
    await expect.element(upload).toBeVisible()
    await expect.element(upload).toBeEnabled()
  } finally {
    ui.cleanup()
  }
})

test('ignores duplicate Retry clicks while an upload is already running', async () => {
  using uppy = new Uppy()
  const container = document.createElement('div')
  document.body.append(container)
  const onComplete = vi.fn()
  uppy.on('complete', onComplete)
  try {
    const fileID = uppy.addFile(new File(['a'], 'a.txt'))
    let finishRetry = () => {}
    const retryGate = new Promise<void>((resolve) => {
      finishRetry = resolve
    })
    let attempts = 0

    uppy.addUploader(async (ids) => {
      attempts += 1
      uppy.emit('upload-start', uppy.getFilesByIds(ids))
      if (attempts === 1) {
        uppy.emit('upload-error', uppy.getFile(fileID), new Error('fail'))
      } else {
        await retryGate
        uppy.emit('upload-success', uppy.getFile(fileID), {
          status: 200,
          body: {},
        })
      }
    })

    await uppy.upload()
    onComplete.mockClear()

    // Simulate a wrapper whose ctx.status hasn't updated to 'uploading' yet between two rapid clicks.
    render(
      h(UploadButton, { ctx: { uppy, status: 'error', progress: 0 } }),
      container,
    )
    const retry = page.getByRole('button', { name: 'Retry' })
    await retry.click()
    await retry.click()

    expect(attempts).toBe(2)
    expect(onComplete).not.toHaveBeenCalled()

    finishRetry()
    await vi.waitFor(() => {
      expect(onComplete).toHaveBeenCalledTimes(1)
    })
  } finally {
    render(null, container)
    container.remove()
  }
})
