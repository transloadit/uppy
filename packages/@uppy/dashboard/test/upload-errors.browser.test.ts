import '@uppy/core/css/style.css'
import '@uppy/dashboard/css/style.css'

import Uppy from '@uppy/core'
import Dashboard from '@uppy/dashboard'
import { afterEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'

let uppy: Uppy | undefined

afterEach(() => {
  uppy?.destroy()
  uppy = undefined
})

type Outcome = 'fail' | 'succeed' | 'hang'

// A synthetic uploader: each file follows the outcome for its name; a failed
// file succeeds on retry.
function setup({
  outcomes,
  progressBeforeFailure = false,
  hideRetryButton = false,
}: {
  outcomes: Record<string, Outcome>
  progressBeforeFailure?: boolean
  hideRetryButton?: boolean
}) {
  document.body.innerHTML = '<div id="uppy"></div>'
  const instance = new Uppy().use(Dashboard, {
    target: '#uppy',
    inline: true,
    hideRetryButton,
  })
  const failed = new Set<string>()

  instance.addUploader(async (fileIDs) => {
    const files = fileIDs.map((id) => instance.getFile(id))
    instance.emit('upload-start', files)
    await Promise.all(
      files.map(async (file) => {
        const outcome = outcomes[file.name!]
        if (outcome === 'hang') await new Promise(() => {}) // never settles
        if (outcome === 'fail' && !failed.has(file.id)) {
          failed.add(file.id)
          if (progressBeforeFailure) {
            instance.emit('upload-progress', file, {
              uploadStarted: file.progress.uploadStarted!,
              bytesUploaded: file.size! / 2,
              bytesTotal: file.size,
            })
          }
          instance.emit('upload-error', file, new Error('Synthetic failure'))
          return
        }
        instance.emit('upload-success', file, { status: 200, body: {} })
      }),
    )
  })

  for (const name of Object.keys(outcomes)) {
    instance.addFile({ name, type: 'text/plain', data: new Blob(['hello']) })
  }
  uppy = instance
  return instance
}

function title() {
  return document.querySelector('.uppy-DashboardContent-title')?.textContent
}

// The file item's retry button (the status bar's one has no title)
const retryButtons = () => page.getByTitle('Retry upload', { exact: true })

test('heading shows "Error" when the only upload fails', async () => {
  setup({ outcomes: { 'a.txt': 'fail' } }).upload()
  await expect.poll(title).toBe('Error')
})

test('Remove works after a single upload fails on mobile', async ({
  onTestFinished,
}) => {
  const { innerWidth, innerHeight } = window
  onTestFinished(() => page.viewport(innerWidth, innerHeight))
  await page.viewport(390, 680)
  const instance = setup({ outcomes: { 'a.txt': 'fail' } })
  await instance.upload()
  await expect.poll(title).toBe('Error')

  await page.getByRole('button', { name: 'Remove file a.txt' }).click()
  expect(instance.getFiles()).toHaveLength(0)
})

test('heading shows "Error" when all uploads fail', async () => {
  setup({ outcomes: { 'a.txt': 'fail', 'b.txt': 'fail' } }).upload()
  await expect.poll(title).toBe('Error')
})

test('Done clears the completed upload after removing the last failed file', async () => {
  const instance = setup({ outcomes: { 'a.txt': 'succeed', 'b.txt': 'fail' } })
  await page.getByRole('button', { name: 'Upload 2 files' }).click()
  await expect.element(retryButtons()).toBeVisible()

  await page.getByRole('button', { name: 'Remove file b.txt' }).click()

  await expect.poll(title).toBe('Upload complete')
  await expect
    .element(page.getByTitle('Complete', { exact: true }))
    .toBeVisible()
  const done = page.getByRole('button', { name: 'Done', exact: true })
  await expect.element(done).toBeVisible()
  await done.click()
  expect(instance.getFiles()).toHaveLength(0)
})

test('error details and Retry refer to the remaining failed file', async () => {
  using alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
  const instance = setup({ outcomes: { 'a.txt': 'fail', 'b.txt': 'fail' } })
  await instance.upload()
  await page.getByRole('button', { name: 'Remove file b.txt' }).click()

  await page.getByRole('button', { name: 'Show error details' }).click()
  expect(alert).toHaveBeenCalledWith(
    expect.stringContaining('Failed to upload a.txt Synthetic failure'),
  )
  await page.getByText('Retry', { exact: true }).click()
  await expect.poll(title).toBe('Upload complete')
})

test('Upload is available for a queued file after removing the failed file', async () => {
  const instance = setup({ outcomes: { 'a.txt': 'fail' } })
  await instance.upload()
  instance.addFile(new File(['new'], 'new.txt'))

  await page.getByRole('button', { name: 'Remove file a.txt' }).click()

  await page.getByRole('button', { name: 'Upload 1 file' }).click()
  await expect.poll(title).toBe('Upload complete')
})

test('heading keeps the uploading state while other files still upload', async () => {
  setup({ outcomes: { 'a.txt': 'fail', 'b.txt': 'hang' } }).upload()
  await expect.poll(() => uppy!.getFiles().some((f) => f.error)).toBe(true)
  await expect.poll(title).toMatch(/^Uploading/)
})

test('retry is shown for a file that fails before any progress, and retries it', async () => {
  setup({ outcomes: { 'a.txt': 'fail' } }).upload()
  await expect.element(retryButtons()).toBeVisible()
  expect(uppy!.getFiles()[0]!.progress.percentage).toBeUndefined()

  await retryButtons().click()
  await expect.poll(title).toBe('Upload complete')
})

test('retry is shown for a file that fails after some progress', async () => {
  setup({ outcomes: { 'a.txt': 'fail' }, progressBeforeFailure: true }).upload()
  await expect.element(retryButtons()).toBeVisible()
  expect(uppy!.getFiles()[0]!.progress.percentage).toBe(50)
})

test('retry is hidden with hideRetryButton', async () => {
  setup({ outcomes: { 'a.txt': 'fail' }, hideRetryButton: true }).upload()
  await expect.poll(title).toBe('Error')
  expect(retryButtons().elements()).toHaveLength(0)
})
