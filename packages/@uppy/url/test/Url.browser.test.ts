import Uppy from '@uppy/core'
import Url from '@uppy/url'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'

// Normally you would use one of vitest's framework renderers, such as vitest-browser-react,
// but that's overkill for us so we write our own plain HTML renderer.
function render(html: string) {
  document.body.innerHTML = ''
  const root = document.createElement('main')
  root.innerHTML = html
  document.body.appendChild(root)
  return root
}

test('shows the localized connection error when importing an unreachable URL', async () => {
  render('<div id="uppy"></div>')
  const message = 'The file server is unreachable'
  using uppy = new Uppy({
    locale: { strings: { urlCannotConnect: message }, pluralize: () => 0 },
  }).use(Url, { companionUrl: 'http://localhost:3020', target: '#uppy' })
  using _fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      Response.json(
        { code: 'URL_CANNOT_CONNECT', message: 'Cannot connect' },
        { status: 400 },
      ),
    )

  await page
    .getByPlaceholder('Enter URL to import a file')
    .fill('https://example.com/image.jpg')
  await page.getByText('Import').click()
  await expect.poll(() => uppy.getState().info[0]?.message).toBe(message)
  expect(uppy.getFiles()).toHaveLength(0)
})

test('should return correct file name with URL plugin from remote image with Content-Disposition', async () => {
  render('<div id="uppy"></div>')
  using uppy = new Uppy().use(Url, {
    companionUrl: 'http://localhost:3020',
    target: '#uppy',
  })

  const mockServerUrl = 'http://localhost:62450'
  await page
    .getByPlaceholder('Enter URL to import a file')
    .fill(`${mockServerUrl}/file-with-content-disposition`)
  await page.getByText('Import').click()
  await new Promise((resolve) => setTimeout(resolve, 500))
  await uppy.upload()

  const file = uppy.getFiles()[0]
  expect(file.name).toBe('DALL·E IMG_9078 - 学中文 🤑')
  expect(file.type).toBe('image/jpeg')
  expect(file.size).toBe(86500)
})

test('should return correct file name with URL plugin from remote image without Content-Disposition', async () => {
  render('<div id="uppy"></div>')
  using uppy = new Uppy().use(Url, {
    companionUrl: 'http://localhost:3020',
    target: '#uppy',
  })

  const mockServerUrl = 'http://localhost:62450'
  await page
    .getByPlaceholder('Enter URL to import a file')
    .fill(`${mockServerUrl}/file-no-headers`)
  await page.getByText('Import').click()
  await new Promise((resolve) => setTimeout(resolve, 500))
  await uppy.upload()

  const file = uppy.getFiles()[0]
  expect(file, 'file does not exist').toBeTruthy()
  expect(file.name).toBe('file-no-headers')
  expect(file.type).toBe('application/octet-stream')
  expect(file.size).toBeNull()
})
