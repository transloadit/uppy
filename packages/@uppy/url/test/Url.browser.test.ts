import type { Body, Meta } from '@uppy/core'
import type { RequestClient } from '@uppy/core/companion-client'

import Uppy from '@uppy/core'
import { RateLimitedQueue } from '@uppy/core/utils'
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

test.each([
  {
    global: { urlCannotConnect: 'Global' },
    link: { urlCannotConnect: 'Link override', failedToFetch: 'Fallback' },
    expected: 'Link override',
  },
  {
    global: { urlCannotConnect: 'Global' },
    link: { urlCannotConnect: '', failedToFetch: 'Link fallback' },
    expected: 'Link fallback',
  },
  {
    global: {},
    link: { urlCannotConnect: 'Link override without a server message' },
    serverMessage: '',
    expected: 'Link override without a server message',
  },
  {
    global: { urlCannotConnect: 'Cannot connect' },
    link: { failedToFetch: 'Impossible de récupérer ce lien' },
    expected: 'Impossible de récupérer ce lien',
  },
  {
    global: { urlCannotConnect: 'Global override', failedToFetch: 'Fallback' },
    link: {},
    expected: 'Global override',
  },
  {
    global: { failedToFetch: 'Global fallback' },
    link: {},
    expected: 'Global fallback',
  },
  {
    global: { urlCannotConnect: '', failedToFetch: 'Global translation' },
    link: { failedToFetch: ' ' },
    expected: 'Global translation',
  },
  {
    global: { urlCannotConnect: '', failedToFetch: '' },
    link: {},
    expected: 'Cannot connect to the server hosting this file',
  },
  {
    global: {},
    link: {},
    expected: 'Cannot connect to the server hosting this file',
  },
])(
  'shows "$expected" for an unreachable server at lookup and upload (case %#)',
  async ({ global, link, expected, serverMessage = 'Server message' }) => {
    const companionUrl = 'https://companion.test'
    using uppy = new Uppy({
      locale: { strings: global, pluralize: () => 0 },
    }).use(Url, {
      id: 'custom-link',
      companionUrl,
      target: render(''),
      locale: { strings: link },
    })
    const unreachable = () =>
      Response.json(
        { code: 'URL_CANNOT_CONNECT', message: serverMessage },
        { status: 502 },
      )
    using request = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(unreachable())
      .mockResolvedValueOnce(
        Response.json({ name: 'file.txt', size: 1, type: 'text/plain' }),
      )
      .mockImplementation(async () => unreachable())
    await page.getByRole('textbox').fill('https://files.test/file.txt')
    const submit = page.getByRole('button')
    await submit.click()
    await expect.poll(() => uppy.getState().info.length).toBe(1)
    expect.soft(uppy.getState().info[0].message).toBe(expected)

    await submit.click()
    await expect.poll(() => uppy.getFiles().length).toBe(1)
    const [file] = uppy.getFiles()
    expect.assert(file.isRemote)
    const client = uppy.getRequestClientForFile<RequestClient<Meta, Body>>(file)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      vi.setTimerTickMode('nextTimerAsync')
      await expect(
        client.uploadRemoteFile(
          file,
          {},
          {
            signal: new AbortController().signal,
            getQueue: () => new RateLimitedQueue(),
          },
        ),
      ).rejects.toMatchObject({ statusCode: 502 })
      expect(
        request.mock.calls.filter(([url]) => url === `${companionUrl}/url/get`)
          .length,
      ).toBeGreaterThan(1)
      expect.soft(uppy.getFile(file.id).error).toBe(expected)
      expect(uppy.getState().info.at(-1)?.details).toBe(expected)
    } finally {
      vi.useRealTimers()
    }
  },
)

test('recognizes errors from another copy of Core', async () => {
  using uppy = new Uppy().use(Url, {
    companionUrl: 'https://companion.test',
    target: render(''),
    locale: { strings: { urlCannotConnect: 'Link override' } },
  })
  const error = Object.assign(new Error('Server message'), {
    name: 'UserFacingApiError',
    code: 'URL_CANNOT_CONNECT',
  })
  using post = vi
    .spyOn(uppy.getPlugin('Url')!.client, 'post')
    .mockRejectedValue(error)
  await page.getByRole('textbox').fill('https://files.test/file.txt')
  await page.getByRole('button').click()
  await expect.poll(() => uppy.getState().info.length).toBe(1)
  expect(post).toHaveBeenCalledOnce()
  expect.soft(uppy.getState().info[0].message).toBe('Link override')

  const id = uppy.addFile({ name: 'file.txt', source: 'Url', data: new Blob() })
  uppy.emit('upload-error', uppy.getFile(id), error)
  expect(uppy.getFile(id).error).toBe('Link override')
})

test('keeps the Link fallback for older Companion responses without a code', async () => {
  using uppy = new Uppy().use(Url, {
    companionUrl: 'https://companion.test',
    target: render(''),
    locale: {
      strings: {
        failedToFetch: 'Link fallback',
        urlCannotConnect: 'Unreachable',
      },
    },
  })
  using request = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(
      Response.json(
        { message: 'failed to fetch URL metadata' },
        { status: 500 },
      ),
    )
  await page.getByRole('textbox').fill('https://files.test/file.txt')
  await page.getByRole('button').click()
  await expect
    .poll(() => uppy.getState().info[0]?.message)
    .toBe('Link fallback')
  expect(request).toHaveBeenCalledOnce()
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
