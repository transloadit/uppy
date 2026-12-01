import Uppy from '@uppy/core'
import { h, render } from 'preact'
import { expect, test } from 'vitest'
import { page } from 'vitest/browser'

import UploadButton from '../lib/UploadButton.js'
import { createUppyEventAdapter } from '../lib/uppyEventAdapter.js'

test.each([false, true])(
  'retries only failed files (mixed batch: %s)',
  async (mixed) => {
    using uppy = new Uppy()
    const container = document.createElement('div')
    document.body.append(container)
    const connect = () =>
      createUppyEventAdapter({
        uppy,
        onProgressChange: () => {},
        onStatusChange: (status) =>
          render(
            h(UploadButton, { ctx: { uppy, status, progress: 0 } }),
            container,
          ),
      })
    let adapter = connect()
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
      adapter.cleanup()
      adapter = connect()
      await retry.click()
      await expect
        .element(page.getByRole('button', { name: 'Complete' }))
        .toBeVisible()
      expect(attempts).toEqual([
        uppy.getFiles().map((file) => file.id),
        [failID],
      ])
    } finally {
      adapter.cleanup()
      render(null, container)
      container.remove()
    }
  },
)
