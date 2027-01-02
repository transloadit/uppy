import Uppy from '@uppy/core'
import Url from '@uppy/url'
import { expect, test } from 'vitest'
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

test('refreshes the standalone title when global and plugin locales change', () => {
  using uppy = new Uppy().use(Url, { companionUrl: 'https://example.test' })
  const url = uppy.getPlugin('Url')!
  expect(url.title).toBe('Link')

  uppy.setOptions({ locale: { strings: { pluginNameUrl: 'Web link' } } })
  expect(url.i18n('pluginNameUrl')).toBe('Web link')
  expect(url.title).toBe('Web link')
  url.setOptions({ locale: { strings: { pluginNameUrl: 'Address' } } })
  expect(url.title).toBe('Address')
  uppy.setOptions({ locale: { strings: { pluginNameUrl: 'URL' } } })
  expect(url.title).toBe('Address')
  url.setOptions({ locale: undefined })
  expect(url.title).toBe('URL')
  uppy.setOptions({ locale: undefined })
  expect(url.title).toBe('Link')

  url.setOptions({ locale: { strings: { pluginNameUrl: 'Website' } } })
  url.setOptions({ locale: { strings: {} } })
  expect(url.title).toBe('Link')
})

test('publishes the refreshed title on the first state update', () => {
  using uppy = new Uppy().use(Url, { companionUrl: 'https://example.test' })
  const url = uppy.getPlugin('Url')!
  const titles: string[] = []
  uppy.on('state-update', () => {
    titles.push(url.title)
  })
  url.setOptions({ locale: { strings: { pluginNameUrl: 'Address' } } })
  expect(titles).toEqual(['Address'])
})

test('refreshes the title when called through a Proxy (e.g. Vue shallowReactive)', () => {
  using uppy = new Uppy().use(Url, { companionUrl: 'https://example.test' })
  const proxiedUrl = new Proxy(uppy.getPlugin('Url')!, {})
  proxiedUrl.setOptions({ locale: { strings: { pluginNameUrl: 'Address' } } })
  expect(proxiedUrl.title).toBe('Address')
})

test('keeps a manually assigned title across locale changes', () => {
  using uppy = new Uppy().use(Url, { companionUrl: 'https://example.test' })
  const url = uppy.getPlugin('Url')!
  url.title = 'My label'
  uppy.setOptions({ locale: { strings: { pluginNameUrl: 'My label' } } })
  url.setOptions({ locale: { strings: { pluginNameUrl: 'Address' } } })
  expect(url.title).toBe('My label')
  expect(url.i18n('pluginNameUrl')).toBe('Address')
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
