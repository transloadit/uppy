import '@uppy/core/css/style.css'
import '@uppy/dashboard/css/style.css'

import type { Meta, UIPluginOptions } from '@uppy/core'

import Uppy, { UIPlugin } from '@uppy/core'
import Dashboard from '@uppy/dashboard'
import Url from '@uppy/url'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

// Normally you would use one of vitest's framework renderers, such as vitest-browser-react,
// but that's overkill for us so we write our own plain HTML renderer.
function render(html: string) {
  document.body.innerHTML = ''
  const root = document.createElement('main')
  root.innerHTML = html
  document.body.appendChild(root)
  return root
}

test('Basic Dashboard functionality works in the browser', async () => {
  render('<div id="uppy"></div>')
  new Uppy().use(Dashboard, {
    target: '#uppy',
    inline: true,
    metaFields: [{ id: 'license', name: 'License' }],
  })

  await expect
    .element(page.getByText('Drop files here or browse files'))
    .toBeVisible()
  const fileInput = document.querySelector(
    '.uppy-Dashboard-input',
  ) as HTMLInputElement
  await userEvent.upload(fileInput, new File(['Hello, World!'], 'test.txt'))
  await expect.element(page.getByText('test.txt')).toBeVisible()
  // Accessible names are more specific, but visible text and tooltips stay short.
  const cancelAllButton = page.getByRole('button', {
    name: 'Cancel all uploads',
    exact: true,
  })
  await expect.element(cancelAllButton).toBeVisible()
  await expect.element(cancelAllButton).toHaveTextContent('Cancel')
  const removeButton = page.getByRole('button', {
    name: 'Remove file test.txt',
    exact: true,
  })
  await expect.element(removeButton).toBeVisible()
  await expect.element(removeButton).toHaveAttribute('title', 'Remove file')
  await page.getByTitle('Edit file test.txt').click()
  const licenseInput = page.getByLabelText('License')
  await expect.element(licenseInput).toBeVisible()
  await userEvent.fill(licenseInput.element(), 'MIT')
  await page.getByText('Save changes').click()
})

test('Upload, pause, and resume functionality', async () => {
  render('<div id="uppy"></div>')

  let uploadResolve: (() => void) | null = null
  const uploadPromise = new Promise<void>((resolve) => {
    uploadResolve = resolve
  })

  let isPaused = false
  let progress = 0

  using uppy = new Uppy({
    // Enable resumable uploads capability for pause/resume functionality
    restrictions: { maxNumberOfFiles: 1 },
  }).use(Dashboard, {
    target: '#uppy',
    inline: true,
    hideProgressAfterFinish: false, // Keep StatusBar visible after completion
  })

  uppy.addUploader((fileIDs) => {
    const files = fileIDs.map((id) => uppy.getFile(id))

    // Emit upload-start event
    uppy.emit('upload-start', files)

    // Set initial progress state for all files
    for (const fileID of fileIDs) {
      const file = uppy.getFile(fileID)
      if (file) {
        uppy.setFileState(fileID, {
          progress: {
            ...file.progress,
            uploadStarted: null,
            uploadComplete: false,
            percentage: 0,
            bytesUploaded: false,
            bytesTotal: file.size,
          },
        })
      }
    }

    // Simulate upload progress with pause/resume support
    const progressInterval = setInterval(() => {
      for (const fileID of fileIDs) {
        const file = uppy.getFile(fileID)
        if (!file) {
          clearInterval(progressInterval)
          continue
        }

        // Check if file is paused
        if (file.isPaused) {
          isPaused = true
          continue
        } else if (isPaused) {
          // Resuming from pause
          isPaused = false
        }

        // Only progress if not paused
        if (!isPaused && progress < 100) {
          progress += 10

          // Set uploadStarted on first progress update
          const uploadStarted = file.progress.uploadStarted || Date.now()

          uppy.setFileState(fileID, {
            progress: {
              ...file.progress,
              uploadStarted,
              uploadComplete: false,
              percentage: progress,
              bytesUploaded: (progress / 100) * (file.size || 0),
              bytesTotal: file.size || 0,
            },
          })

          // Emit upload-progress event
          uppy.emit('upload-progress', file, {
            uploadStarted,
            bytesUploaded: (progress / 100) * (file.size || 0),
            bytesTotal: file.size || 0,
          })

          if (progress >= 100) {
            clearInterval(progressInterval)

            // Set final progress state
            uppy.setFileState(fileID, {
              progress: {
                ...file.progress,
                uploadComplete: true,
                percentage: 100,
                bytesUploaded: (progress / 100) * (file.size || 0),
                bytesTotal: file.size || 0,
              } as any, // Type assertion to bypass strict union type checking
            })

            // Emit upload-success event
            uppy.emit('upload-success', file, {
              status: 200,
              uploadURL: `https://example.com/upload/${file.name}`,
            })

            uploadResolve?.()
          }
        }
      }
    }, 200) // 200ms intervals for controlled testing

    return uploadPromise
  })

  // Set resumable uploads capability
  uppy.setState({
    capabilities: {
      ...uppy.getState().capabilities,
      resumableUploads: true,
    },
  })

  const fileInput = document.querySelector(
    '.uppy-Dashboard-input',
  ) as HTMLInputElement
  await userEvent.upload(
    fileInput,
    new File(['a'.repeat(50000)], 'test.txt'), // 50KB file
  )

  // Wait for file to be added and upload button to appear
  await expect.element(page.getByText('test.txt')).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Upload 1 file' }),
  ).toBeInTheDocument()

  // Start the upload
  await page.getByRole('button', { name: 'Upload 1 file' }).click()

  // Wait for upload to start
  await new Promise((resolve) => setTimeout(resolve, 300))

  // Verify upload has started by checking StatusBar state
  await expect(page.getByText(/Uploading: \d+%/)).toBeVisible()
  const filePauseButton = page.getByRole('button', {
    name: 'Pause upload test.txt',
    exact: true,
  })
  await expect.element(filePauseButton).toBeVisible()
  await expect.element(filePauseButton).toHaveAttribute('title', 'Pause upload')
  const pauseAllButton = page.getByRole('button', {
    name: 'Pause all uploads',
    exact: true,
  })
  await expect.element(pauseAllButton).toBeVisible()
  await expect.element(pauseAllButton).toHaveAttribute('title', 'Pause')
  const cancelAllButtons = page.getByRole('button', {
    name: 'Cancel all uploads',
    exact: true,
  })
  expect(await cancelAllButtons.all()).toHaveLength(2)
  // The top bar button keeps its visible text, the StatusBar button its tooltip.
  await expect.element(cancelAllButtons.first()).toHaveTextContent('Cancel')
  await expect
    .element(cancelAllButtons.last())
    .toHaveAttribute('title', 'Cancel')

  // Find and click pause button
  const pauseButton = page.getByTitle('Pause', { exact: true })
  await expect(pauseButton).toBeVisible()
  await pauseButton.click()

  const fileResumeButton = page.getByRole('button', {
    name: 'Resume upload test.txt',
    exact: true,
  })
  await expect.element(fileResumeButton).toBeVisible()
  await expect
    .element(fileResumeButton)
    .toHaveAttribute('title', 'Resume upload')
  const resumeAllButton = page.getByRole('button', {
    name: 'Resume all uploads',
    exact: true,
  })
  await expect.element(resumeAllButton).toBeVisible()
  await expect.element(resumeAllButton).toHaveAttribute('title', 'Resume')

  // Find and click resume button
  const resumeButton = page.getByTitle('Resume', { exact: true })
  await expect(resumeButton).toBeVisible()
  await resumeButton.click()

  // Verify upload has resumed and is progressing
  await expect(page.getByText(/Uploading: \d+%/)).toBeVisible()

  // Wait for upload to complete - increase timeout
  await uploadPromise

  // Add a longer delay to allow StatusBar to render final state
  await new Promise((resolve) => setTimeout(resolve, 500))

  // Verify upload completion state using Playwright selector
  await expect(page.getByText('Complete', { exact: true })).toBeVisible()
})

test('onDrop runs while the drop event is dispatched', async () => {
  render('<div id="uppy"></div>')
  let droppedFileCount: number | undefined
  new Uppy().use(Dashboard, {
    target: '#uppy',
    inline: true,
    onDrop: (event) => {
      droppedFileCount = event.dataTransfer?.files.length
    },
  })

  await expect
    .element(page.getByText('Drop files here or browse files'))
    .toBeVisible()
  const dataTransfer = new DataTransfer()
  dataTransfer.items.add(new File(['Hello, World!'], 'test.txt'))
  document
    .querySelector('.uppy-Dashboard-inner')!
    .dispatchEvent(
      new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }),
    )

  // Browsers empty the DataTransfer when dispatch ends,
  // so onDrop must run before the handler awaits anything.
  expect(droppedFileCount).toBe(1)
  await expect.element(page.getByText('test.txt')).toBeVisible()
})

type NoBody = Record<string, never>

class PanelDropPicker extends UIPlugin<UIPluginOptions, Meta, NoBody> {
  acceptsFileDrops = true

  handlePanelDrop = vi.fn((_event: DragEvent) => {})

  constructor(uppy: Uppy, opts: UIPluginOptions) {
    super(uppy, opts)
    this.id = 'PanelDropPicker'
    this.type = 'acquirer'
    this.title = 'Panel drop picker'
  }

  override install(): void {
    if (this.opts.target) this.mount(this.opts.target, this)
  }

  override render() {
    return null
  }
}

test('a picker panel that handles drops takes them instead of the Dashboard and URL import', async () => {
  render('<div id="uppy"></div>')
  using uppy = new Uppy()
    .use(Dashboard, { target: '#uppy', inline: true })
    .use(Url, { target: Dashboard, companionUrl: 'http://localhost:3020' })
    .use(PanelDropPicker, { target: Dashboard })
  const picker = uppy.getPlugin<PanelDropPicker>('PanelDropPicker')!
  const urlDrop = vi.spyOn(
    uppy.getPlugin<Url<Meta, NoBody>>('Url')!,
    'handleRootDrop',
  )
  uppy.getPlugin<Dashboard<Meta, NoBody>>('Dashboard')!.showPanel(picker.id)
  await expect
    .element(page.getByText('Import from Panel drop picker'))
    .toBeVisible()

  // A web image dragged from a page: a file, and its URL.
  const dataTransfer = new DataTransfer()
  dataTransfer.items.add(new File(['image'], 'image.png'))
  dataTransfer.setData('text/uri-list', 'https://example.com/image.png')
  document
    .querySelector(
      '[data-uppy-panelType="PickerPanel"] .uppy-DashboardContent-panelBody',
    )!
    .dispatchEvent(
      new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }),
    )

  expect(picker.handlePanelDrop).toHaveBeenCalledOnce()
  expect(urlDrop).not.toHaveBeenCalled()
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(uppy.getFiles()).toEqual([])
})

test('Non-resumable upload controls identify the affected file', async () => {
  render('<div id="uppy"></div>')

  using uppy = new Uppy().use(Dashboard, {
    target: '#uppy',
    inline: true,
  })

  uppy.setState({
    capabilities: {
      ...uppy.getState().capabilities,
      individualCancellation: true,
    },
  })

  const fileInput = document.querySelector(
    '.uppy-Dashboard-input',
  ) as HTMLInputElement
  await userEvent.upload(fileInput, new File(['Hello, World!'], 'test.txt'))

  const file = uppy.getFiles()[0]!
  uppy.setFileState(file.id, {
    progress: {
      ...file.progress,
      uploadStarted: Date.now(),
      uploadComplete: false,
      percentage: 25,
      bytesUploaded: 3,
      bytesTotal: file.size,
    },
  })

  const fileCancelButton = page.getByRole('button', {
    name: 'Cancel upload test.txt',
    exact: true,
  })
  await expect.element(fileCancelButton).toBeVisible()
  await expect
    .element(fileCancelButton)
    .toHaveAttribute('title', 'Cancel upload')
})

test('Only a single Informer is rendered', async () => {
  render('<div id="uppy"></div>')
  using uppy = new Uppy().use(Dashboard, {
    target: '#uppy',
    inline: true,
  })

  uppy.info('Hello', 'info', 60000)
  await expect.element(page.getByText('Hello').first()).toBeVisible()

  // Count the DOM nodes instead of checking visibility because a duplicate
  // Informer is stacked exactly on top of the first one
  expect(document.querySelectorAll('.uppy-Informer')).toHaveLength(1)
})

test('shows Add more when a new file replaces the current one', async () => {
  render('<div id="uppy"></div>')
  using uppy = new Uppy({
    restrictions: { maxNumberOfFiles: 1, whenFull: 'replace' },
  }).use(Dashboard, { target: '#uppy', inline: true })

  uppy.addFile({ name: 'test.txt', data: new File(['a'], 'test.txt') })
  await expect.element(page.getByText('test.txt')).toBeVisible()

  expect(
    document.querySelector('.uppy-DashboardContent-addMore'),
  ).toBeInTheDocument()
})

test('hides Add more at the file limit by default', async () => {
  render('<div id="uppy"></div>')
  using uppy = new Uppy({
    restrictions: { maxNumberOfFiles: 1 },
  }).use(Dashboard, { target: '#uppy', inline: true })

  uppy.addFile({ name: 'test.txt', data: new File(['a'], 'test.txt') })
  await expect.element(page.getByText('test.txt')).toBeVisible()

  expect(
    document.querySelector('.uppy-DashboardContent-addMore'),
  ).not.toBeInTheDocument()
})

test('replaces the file shown when a second one is picked through Add more', async () => {
  render('<div id="uppy"></div>')
  using _uppy = new Uppy({
    restrictions: { maxNumberOfFiles: 1, whenFull: 'replace' },
  }).use(Dashboard, { target: '#uppy', inline: true })
  const fileInput = () =>
    document.querySelector(
      '.uppy-Dashboard-input:not([webkitdirectory])',
    ) as HTMLInputElement

  await expect
    .element(page.getByText('Drop files here or browse files'))
    .toBeVisible()
  await userEvent.upload(fileInput(), new File(['a'], 'old.jpg'))
  await expect.element(page.getByText('old.jpg')).toBeVisible()

  await page.getByRole('button', { name: 'Add more files' }).click()
  await expect.poll(fileInput).not.toBeNull()
  await userEvent.upload(fileInput(), new File(['b'], 'new.jpg'))
  await expect.element(page.getByText('new.jpg')).toBeVisible()
  await expect.element(page.getByText('old.jpg')).not.toBeInTheDocument()
  expect(document.querySelectorAll('.uppy-Dashboard-Item')).toHaveLength(1)
})

test('requests one large thumbnail when a file is replaced', async () => {
  render('<div id="uppy"></div>')
  using uppy = new Uppy({
    restrictions: { maxNumberOfFiles: 1, whenFull: 'replace' },
  }).use(Dashboard, { target: '#uppy', inline: true })
  uppy.addFile({
    name: 'old.png',
    type: 'image/png',
    data: new File(['a'], 'old.png'),
  })
  await expect.element(page.getByText('old.png')).toBeVisible()
  const thumbnailGenerator = uppy.getPlugin('Dashboard:ThumbnailGenerator')!
  const requestThumbnail = vi.spyOn(
    thumbnailGenerator as any,
    'requestThumbnail',
  )

  uppy.addFile({
    name: 'new.png',
    type: 'image/png',
    data: new File(['b'], 'new.png'),
  })
  await expect.element(page.getByText('new.png')).toBeVisible()

  expect(requestThumbnail).toHaveBeenCalledTimes(1)
})

test('requests a large thumbnail for a new file that shares its data with the one before', async () => {
  render('<div id="uppy"></div>')
  using uppy = new Uppy({
    restrictions: { maxNumberOfFiles: 1, whenFull: 'replace' },
  }).use(Dashboard, { target: '#uppy', inline: true })
  const thumbnailGenerator = uppy.getPlugin('Dashboard:ThumbnailGenerator')!
  // never settles, so the first request is still in flight when the file is replaced
  const requestThumbnail = vi
    .spyOn(thumbnailGenerator as any, 'requestThumbnail')
    .mockImplementation(() => new Promise(() => {}))
  const data = new File(['a'], 'shared.png', { type: 'image/png' })

  uppy.addFile({ name: 'old.png', type: 'image/png', data })
  await expect.element(page.getByText('old.png')).toBeVisible()
  uppy.addFile({ name: 'new.png', type: 'image/png', data })
  await expect.element(page.getByText('new.png')).toBeVisible()

  // the generator's own queue is stuck on old.png, so a request for new.png
  // can only be the Dashboard's large thumbnail
  const requestedNames = requestThumbnail.mock.calls.map(
    ([file]) => (file as { name: string }).name,
  )
  expect(requestedNames).toContain('new.png')
})

test('autoOpen ignores a batch in which every file was refused', () => {
  render('<div id="uppy"></div>')
  using uppy = new Uppy({
    restrictions: { allowedFileTypes: ['image/*'] },
  }).use(Dashboard, {
    target: '#uppy',
    inline: true,
    autoOpen: 'metaEditor',
    metaFields: [{ id: 'license', name: 'License' }],
  })

  uppy.addFiles([
    { name: 'a.txt', type: 'text/plain', data: new File(['a'], 'a.txt') },
  ])

  expect(uppy.getState().info.map((info) => info.message)).toEqual([
    'You can only upload: image/*',
  ])
})
