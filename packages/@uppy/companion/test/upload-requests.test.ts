import type { Transform } from 'node:stream'

import type { Request } from 'express'

import crypto from 'node:crypto'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'

import got from 'got'
import nock from 'nock'
import tus from 'tus-js-client'
import { afterAll, afterEach, expect, onTestFinished, test, vi } from 'vitest'

import { defaultOptions } from '../dist/config/companion.js'
import Uploader from '../dist/server/Uploader.js'

nock.disableNetConnect()
afterEach(() => vi.restoreAllMocks())
afterAll(() => {
  nock.cleanAll()
  nock.enableNetConnect()
  nock.restore()
})

const endpoint = 'https://uploads.example/files/'
const host = Array(4).fill('a'.repeat(63)).join('.')

// Exercise tus's URL resolution and request hooks, with an in-memory transport.
function upload(location: string, initialUrl = endpoint, patchUrl?: string) {
  const sent: string[] = []
  const stack = tus.DefaultHttpStack.prototype
  const createRequest = stack.createRequest
  vi.spyOn(stack, 'createRequest').mockImplementation(function (
    this: tus.DefaultHttpStack,
    method,
    url,
  ) {
    const req = createRequest.call(
      this,
      method,
      method === 'PATCH' ? (patchUrl ?? url) : url,
    )
    req.send = () => {
      sent.push(method)
      return Promise.resolve({
        getStatus: () => (method === 'POST' ? 201 : 204),
        getHeader: (name) =>
          name === 'Location'
            ? location
            : name === 'Upload-Offset'
              ? '1'
              : undefined,
        getBody: () => '',
        getUnderlyingObject: () => undefined,
      })
    }
    return req
  })

  const uploader = new Uploader({
    companionOptions: { ...defaultOptions, uploadUrls: [initialUrl] },
    protocol: 'tus',
    endpoint: initialUrl,
    metadata: {},
    pathPrefix: '',
    size: 1,
  })
  onTestFinished(() => uploader.removeEmitterListeners())
  const source = Readable.from([Buffer.from('x')])
  const result = uploader.uploadStream(source, {} as Request)
  return { sent, result, source }
}

test('tus URL validation adds no parser warning with an in-memory transport', async () => {
  using warnings = vi.spyOn(process, 'emitWarning')
  const { result, sent } = upload('1')
  await expect(result).resolves.toMatchObject({ url: `${endpoint}1` })
  expect(sent).toEqual(['POST', 'PATCH'])
  expect(warnings.mock.calls.flat()).not.toContain('DEP0169')
})

async function createEmptyUpload(location: string) {
  const server = nock('https://uploads.example')
    .post('/files/')
    .matchHeader('upload-length', '0')
    .reply(201, '', { Location: location })
  const uploader = new Uploader({
    companionOptions: { ...defaultOptions, uploadUrls: [endpoint] },
    protocol: 'tus',
    endpoint,
    metadata: {},
    pathPrefix: '',
    size: 0,
  })
  onTestFinished(() => uploader.removeEmitterListeners())
  const result = await uploader.uploadStream(Readable.from([]), {} as Request)
  server.done()
  return result
}

test('empty tus uploads need no MD5 support', async () => {
  using hashes = vi.spyOn(crypto, 'createHash')
  expect((await createEmptyUpload('1'))?.url).toBe(`${endpoint}1`)
  expect(hashes.mock.calls.map(([algorithm]) => algorithm)).not.toContain('md5')
})

test('empty tus uploads return the checked creation URL', async () => {
  const result = await createEmptyUpload('name with spaces')
  expect(result?.url).toBe(`${endpoint}name%20with%20spaces`)
})

test('the normalized tus PATCH URL can be used to resume the upload', async () => {
  const path = '/files/name%20with%20spaces?part=1'
  const server = nock('https://uploads.example')
    .post('/files/')
    .reply(201, '', { Location: 'name with spaces?part=1' })
    .patch(path, 'x')
    .reply(204, '', { 'Upload-Offset': '1' })
    .head(path)
    .reply(200, '', { 'Upload-Length': '1', 'Upload-Offset': '1' })
  onTestFinished(() => nock.cleanAll())
  const send = (uploadUrl?: string) => {
    const uploader = new Uploader({
      companionOptions: { ...defaultOptions, uploadUrls: [endpoint] },
      protocol: 'tus',
      ...(uploadUrl ? { uploadUrl } : { endpoint }),
      metadata: {},
      pathPrefix: '',
      size: 1,
    })
    onTestFinished(() => uploader.removeEmitterListeners())
    return uploader.uploadStream(
      Readable.from([Buffer.from('x')]),
      {} as Request,
    )
  }
  const created = await send()
  expect(created?.url).toBe(`https://uploads.example${path}`)
  expect((await send(created!.url!))?.url).toBe(created?.url)
  server.done()
})

test.each(['', '   '])(
  'requires a nonblank tus creation URL (case %#)',
  async (location) => {
    await expect(createEmptyUpload(location)).rejects.toThrow(/location/i)
  },
)

test('a saved download advertised as nonempty cannot create an empty tus upload', async () => {
  const pathPrefix = await mkdtemp(join(tmpdir(), 'companion-'))
  onTestFinished(() => rmdir(pathPrefix))
  const server = nock('https://uploads.example')
    .post('/files/')
    .reply(201, '', { Location: '1' })
  onTestFinished(() => nock.cleanAll())
  const uploader = new Uploader({
    companionOptions: { ...defaultOptions, streamingUpload: false },
    protocol: 'tus',
    endpoint,
    metadata: {},
    pathPrefix,
    size: 5,
  })
  onTestFinished(() => uploader.removeEmitterListeners())
  await expect(
    uploader.uploadStream(Readable.from([]), {} as Request),
  ).rejects.toThrow(/empty/i)
  expect(server.isDone()).toBe(false)
})

function resumeEmptyUpload() {
  onTestFinished(() => nock.cleanAll())
  const uploader = new Uploader({
    companionOptions: { ...defaultOptions, tusDeferredUploadLength: true },
    protocol: 'tus',
    endpoint,
    uploadUrl: `${endpoint}1`,
    metadata: {},
    pathPrefix: '',
    size: 0,
  })
  onTestFinished(() => uploader.removeEmitterListeners())
  return uploader.uploadStream(Readable.from([]), {} as Request)
}

test('resuming a deferred empty tus upload sends a final zero-length PATCH', async () => {
  const server = nock('https://uploads.example')
    .head('/files/1')
    .reply(200, '', { 'Upload-Offset': '0', 'Upload-Defer-Length': '1' })
    .patch('/files/1', '')
    .matchHeader('upload-offset', '0')
    .matchHeader('upload-length', '0')
    .reply(204, '', { 'Upload-Offset': '0' })
  expect((await resumeEmptyUpload())?.url).toBe(`${endpoint}1`)
  server.done()
})

test('a completed empty tus upload needs only a HEAD', async () => {
  const server = nock('https://uploads.example')
    .head('/files/1')
    .reply(200, '', { 'Upload-Offset': '0', 'Upload-Length': '0' })
  expect((await resumeEmptyUpload())?.url).toBe(`${endpoint}1`)
  server.done()
})

test('a completed tus resource can resume while the source is idle', async () => {
  const server = nock('https://uploads.example')
    .head('/files/1')
    .reply(200, '', { 'Upload-Offset': '1', 'Upload-Length': '1' })
  const stream = new PassThrough()
  const uploader = new Uploader({
    companionOptions: { ...defaultOptions, tusDeferredUploadLength: true },
    providerName: 'webdav',
    protocol: 'tus',
    uploadUrl: `${endpoint}1`,
    metadata: {},
    pathPrefix: '',
    size: 1,
  })
  onTestFinished(() => {
    uploader.removeEmitterListeners()
    stream.destroy()
    nock.cleanAll()
  })
  await expect(
    uploader.uploadStream(stream, {} as Request),
  ).resolves.toMatchObject({
    url: `${endpoint}1`,
  })
  server.done()
})

test('a premature close before the first byte does not create an empty upload', async () => {
  const server = nock('https://uploads.example').post('/files/').reply(400)
  onTestFinished(() => nock.cleanAll())
  const uploader = new Uploader({
    companionOptions: { ...defaultOptions, tusDeferredUploadLength: true },
    protocol: 'tus',
    endpoint,
    metadata: {},
    pathPrefix: '',
  })
  onTestFinished(() => uploader.removeEmitterListeners())
  const stream = new Readable({
    read() {
      this.destroy()
    },
  })
  await expect(uploader.uploadStream(stream, {} as Request)).rejects.toThrow(
    /closed/,
  )
  expect(server.isDone()).toBe(false)
})

test('replacing a missing empty tus upload declares zero at creation', async () => {
  const server = nock('https://uploads.example')
    .head('/files/1')
    .reply(404)
    .post('/files/')
    .matchHeader('upload-length', '0')
    .reply(201, '', { Location: '2' })
  expect((await resumeEmptyUpload())?.url).toBe(`${endpoint}2`)
  server.done()
})

test('the tus transport keeps the checked port, path and query through creation and PATCH', async () => {
  const origin = 'https://uploads.example:8443'
  const server = nock(origin)
    .post('/files/')
    .reply(201, '', { Location: 'name%20one?part=1' })
    .patch('/files/name%20one?part=1', 'x')
    .reply(204, '', { 'Upload-Offset': '1' })
  const uploader = new Uploader({
    companionOptions: { ...defaultOptions, uploadUrls: [origin] },
    protocol: 'tus',
    endpoint: `${origin}/files/`,
    metadata: {},
    pathPrefix: '',
    size: 1,
  })
  onTestFinished(() => uploader.removeEmitterListeners())
  const result = await uploader.uploadStream(
    Readable.from([Buffer.from('x')]),
    {} as Request,
  )
  expect(result?.url).toBe(`${origin}/files/name%20one?part=1`)
  server.done()
})

test('checks the hostname length before creating a tus upload', async () => {
  const { result, sent } = upload('1', `https://${host.slice(0, 254)}/files/`)
  await expect(result).rejects.toThrow(/destination|hostname/i)
  expect(sent).toEqual([])
})

test.each([
  'https://uploads%2Eexample/files/1',
  '//uploads%2Eexample/files/1',
  'https:///uploads%2Eexample/files/1',
  '////uploads%2Eexample/files/1',
  '\x1f https://uploads%2Eexample/files/1 \x00',
])(
  'checks the original Location %j before reading the file',
  async (location) => {
    const { result, sent, source } = upload(location)
    await expect(result).rejects.toThrow(/destination|hostname/i)
    expect(sent).toEqual(['POST'])
    expect(source.readableDidRead).toBe(false)
  },
)

test('checks the URL of the PATCH itself', async () => {
  const { result, sent } = upload(
    '1',
    endpoint,
    'https://uploads%2Eexample/files/1',
  )
  await expect(result).rejects.toThrow(/destination|hostname/i)
  expect(sent).toEqual(['POST'])
})

test.each([
  endpoint,
  'https://[2001:db8::1]:8443/files/',
  `https://${host.slice(0, 253)}/files/`,
])('accepts a relative tus Location on %s', async (url) => {
  const { result, sent } = upload('1', url)
  await expect(result).resolves.toMatchObject({ url: `${url}1` })
  expect(sent).toEqual(['POST', 'PATCH'])
})

test('a size counter handles errors even if the request never reads its body', async () => {
  const source = Readable.from([Buffer.from('ab')])
  const uploader = new Uploader({
    companionOptions: defaultOptions,
    protocol: 'multipart',
    endpoint,
    size: 1,
    metadata: {},
    pathPrefix: '',
  })
  onTestFinished(() => uploader.removeEmitterListeners())
  let counter: Transform | undefined
  vi.spyOn(got, 'post').mockImplementation((_url, options) => {
    const { body } = options as unknown as { body: Transform }
    counter = body
    source.unpipe(body)
    throw new Error('request setup failed')
  })
  await expect(uploader.uploadStream(source, {} as Request)).rejects.toThrow(
    'Unknown multipart upload error',
  )
  // An error may arrive after the failed request has detached the pipe.
  expect(() => counter!.emit('error', new Error('body failed'))).not.toThrow()
  counter?.destroy()
})

test('compares IPv6 literals by address when a Location uses long form', async () => {
  const { sent, result } = upload(
    'https://[2001:0db8:0:0::1]/files/1',
    'https://[2001:db8::1]/files/',
  )
  await expect(result).resolves.toMatchObject({ url: expect.any(String) })
  expect(sent).toEqual(['POST', 'PATCH'])
})

test('multipart progress leaves the file for the form encoder', async () => {
  const uploader = new Uploader({
    companionOptions: defaultOptions,
    protocol: 'multipart',
    useFormData: true,
    endpoint,
    size: 5,
    metadata: { name: 'file.txt' },
    pathPrefix: '',
  })
  onTestFinished(() => uploader.removeEmitterListeners())
  let encoded = ''
  vi.spyOn(got, 'post').mockImplementation((_url, options) => {
    const { body } = options as unknown as { body: Readable }
    return (async () => {
      await new Promise((resolve) => setImmediate(resolve))
      for await (const chunk of body) encoded += Buffer.from(chunk).toString()
      return { statusCode: 200, headers: {}, body: '{}' }
    })() as never
  })
  const source = Readable.from([Buffer.from('hello')])
  await uploader.uploadStream(source, {} as Request)
  expect(encoded).toContain('\r\n\r\nhello\r\n')
})

test('keeps an explicit empty query on the tus request target', async () => {
  using requests = vi.spyOn(tus.DefaultHttpStack.prototype, 'createRequest')
  const server = nock('https://uploads.example')
    .post(/.*/)
    .reply(201, '', { Location: '/files/1' })
    .patch('/files/1')
    .reply(204, '', { 'Upload-Offset': '1' })
  const uploader = new Uploader({
    companionOptions: defaultOptions,
    protocol: 'tus',
    endpoint: `${endpoint}?`,
    metadata: {},
    pathPrefix: '',
    size: 1,
  })
  onTestFinished(() => uploader.removeEmitterListeners())
  await uploader.uploadStream(Readable.from([Buffer.from('x')]), {} as Request)
  server.done()
  expect(requests.mock.results[0]?.value.getUnderlyingObject().path).toBe(
    '/files/?',
  )
})
