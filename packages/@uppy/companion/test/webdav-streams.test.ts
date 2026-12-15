import { once } from 'node:events'
import https, { Agent as HttpsAgent } from 'node:https'
import { PassThrough, Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { createSecureContext, DEFAULT_CIPHERS } from 'node:tls'
import {
  brotliCompressSync,
  createGunzip,
  deflateRawSync,
  deflateSync,
  gzipSync,
} from 'node:zlib'

import nock from 'nock'
import { afterAll, afterEach, expect, test, vi } from 'vitest'
import { AuthType, createClient } from 'webdav'

import { defaultOptions } from '../dist/config/companion.js'
import { downloadURL } from '../dist/server/download.js'
import emitter from '../dist/server/emitter/index.js'
import * as requests from '../dist/server/helpers/request.js'
import { startDownUpload } from '../dist/server/helpers/upload.js'
import WebdavProvider from '../dist/server/provider/webdav/index.js'
import { validateResponseXml } from '../dist/server/provider/webdav/validateResponseXml.js'

nock.disableNetConnect()
afterEach(() => vi.restoreAllMocks())
afterAll(() => {
  nock.cleanAll()
  nock.enableNetConnect()
  nock.restore()
})

test.each(['<!', '< \n!'])(
  'rejects long unsupported XML declarations starting with %j',
  (start) => {
    expect(() =>
      validateResponseXml(`<a>${start}${'x'.repeat(8192)}></a>`),
    ).toThrow('structural limits')
  },
)

test('keeps declaration text inside XML comments and CDATA', () => {
  const text = '<!example>'.repeat(1000)
  expect(() =>
    validateResponseXml(`<a><!--${text}--><![CDATA[${text}]]></a>`),
  ).not.toThrow()
})

test('protected HTTPS connections keep the default ciphers except finite-field DHE', () => {
  using connect = vi
    .spyOn(HttpsAgent.prototype, 'createConnection')
    .mockImplementation(() => new PassThrough())
  const Agent = requests.getProtectedHttpAgent({
    protocol: 'https',
    allowLocalIPs: false,
  })
  new Agent().createConnection({ host: 'files.example' })
  const options = connect.mock.calls[0]?.[0]
  expect(options?.ciphers).toBe(`${DEFAULT_CIPHERS}:!kDHE`)
  expect(() => createSecureContext({ ciphers: options?.ciphers })).not.toThrow()
})

test('a WebDAV download batches small chunks and stops reading while idle', async () => {
  const data = Buffer.alloc(128 * 1024, 'x')
  let read = 0
  const body = new Readable({
    highWaterMark: 1,
    read() {
      this.push(read < data.length ? data.subarray(read, ++read) : null)
    },
  })
  const { stream } = await download(body)
  await new Promise((resolve) => setImmediate(resolve))
  expect(read).toBeLessThan(16 * 1024)
  const chunks: Buffer[] = []
  stream.on('data', (chunk) => chunks.push(chunk))
  await once(stream, 'end')
  expect(chunks.length).toBeLessThanOrEqual(64)
  expect(Buffer.concat(chunks).equals(data)).toBe(true)
})

const providerUserSession = { webdavUrl: 'https://files.example/s/TOKEN' }

function download(body: Readable, coding?: string) {
  const provider = new WebdavProvider({ allowLocalUrls: false })
  const client = provider.getClient({ providerUserSession })
  vi.spyOn(client, 'stat').mockResolvedValue({ size: 5 } as never)
  vi.spyOn(provider, 'getClient').mockReturnValue(client)
  vi.spyOn(requests, 'openProtectedStream').mockResolvedValue({
    response: { statusCode: 200, headers: { 'content-encoding': coding } },
    stream: body,
  } as never)
  return provider.download({ id: 'my file', providerUserSession } as never)
}

test('keeps bytes in order across block boundaries and at the end of a download', async () => {
  const parts = [7000, 5000, 12000, 1, 4].map((n, i) => Buffer.alloc(n, i))
  const { stream } = await download(Readable.from(parts))
  expect((await buffer(stream)).equals(Buffer.concat(parts))).toBe(true)
})

test('abandoning a buffered WebDAV download closes its source', async () => {
  const source = new PassThrough()
  const { stream } = await download(source)
  source.write(Buffer.alloc(32 * 1024))
  const closed = new Promise((resolve) => source.once('close', resolve))
  stream.destroy()
  await closed
  expect(source.destroyed).toBe(true)
})

test.each([
  ['gzip', gzipSync],
  ['deflate', deflateRawSync],
  ['deflate', deflateSync],
] as const)(
  'WebDAV downloads keep share credentials in headers and decode %s',
  async (coding, encode) => {
    const provider = new WebdavProvider({ allowLocalUrls: false })
    const client = provider.getClient({ providerUserSession })
    vi.spyOn(client, 'stat').mockResolvedValue({ size: 5 } as never)
    vi.spyOn(provider, 'getClient').mockReturnValue(client)
    const files = nock('https://files.example')
      .get('/public.php/webdav/my%20file')
      .matchHeader(
        'authorization',
        `Basic ${Buffer.from('TOKEN:null').toString('base64')}`,
      )
      .reply(200, encode('hello'), { 'Content-Encoding': coding })
    const { stream } = await provider.download({
      id: 'my file',
      providerUserSession,
    } as never)
    expect((await buffer(stream)).toString()).toBe('hello')
    files.done()
  },
)

test('keeps the byte limit on reassembled, decompressed listings', async () => {
  const provider = new WebdavProvider({ allowLocalUrls: false })
  const xml = `<multistatus>${' '.repeat(5 * 1024 * 1024)}</multistatus>`
  nock('https://files.example')
    .intercept('/', 'PROPFIND')
    .reply(207, gzipSync(xml), { 'Content-Encoding': 'gzip' })
  await expect(
    provider.list({
      providerUserSession: { webdavUrl: 'https://files.example/' },
    } as never),
  ).rejects.toThrow(/over limit/)
})

test('groups small compressed listing fragments before decoding', async () => {
  const xml = `<d:multistatus xmlns:d="DAV:">${' '.repeat(2048)}</d:multistatus>`
  const data = gzipSync(xml, { level: 0 })
  const fragments = Readable.from(
    Array.from(data, (byte) => Buffer.from([byte])),
  )
  nock('https://files.example')
    .intercept('/', 'PROPFIND')
    .reply(207, fragments, { 'Content-Encoding': 'gzip' })
  const sample = createGunzip()
  const prototype = Object.getPrototypeOf(sample) as typeof sample
  sample.destroy()
  using writes = vi.spyOn(prototype, 'write')
  const provider = new WebdavProvider({ allowLocalUrls: false })
  const { items } = await provider.list({
    providerUserSession: { webdavUrl: 'https://files.example/' },
  } as never)
  expect(items).toEqual([])
  expect(writes.mock.calls.length).toBeGreaterThan(0)
  expect(writes.mock.calls.length).toBeLessThan(5)
})

test('drops share headers when the download moves to a different origin', async () => {
  const provider = new WebdavProvider({ allowLocalUrls: false })
  const client = provider.getClient({ providerUserSession })
  vi.spyOn(client, 'stat').mockResolvedValue({ size: 5 } as never)
  vi.spyOn(provider, 'getClient').mockReturnValue(client)
  nock('https://files.example')
    .get('/public.php/webdav/file')
    .reply(302, '', { location: 'https://cdn.example/file' })
  const cdn = nock('https://cdn.example', { badheaders: ['authorization'] })
    .get('/file')
    .reply(200, 'hello')
  const { stream } = await provider.download({
    id: 'file',
    providerUserSession,
  } as never)
  expect((await buffer(stream)).toString()).toBe('hello')
  cdn.done()
})

test('rejects a final redirect instead of reading it as a listing', async () => {
  nock('https://files.example')
    .intercept('/', 'PROPFIND')
    .reply(302, '<multistatus/>')
  const provider = new WebdavProvider({ allowLocalUrls: false })
  await expect(
    provider.list({
      providerUserSession: { webdavUrl: 'https://files.example/' },
    } as never),
  ).rejects.toMatchObject({ statusCode: 302 })
})

test('permits long comments and attributes across XML input blocks', () => {
  const text = 'x'.repeat(70 * 1024)
  expect(() =>
    validateResponseXml(`<a name="${text}"><!--${text}--></a>`),
  ).not.toThrow()
})

test.each([
  ['TLS_AES_256_GCM_SHA384', 'TLS_AES_256_GCM_SHA384'],
  ['ECDHE-RSA-AES128-GCM-SHA256', 'ECDHE-RSA-AES128-GCM-SHA256:!kDHE'],
])('respects a caller selecting %s', (ciphers, expected) => {
  using connect = vi
    .spyOn(HttpsAgent.prototype, 'createConnection')
    .mockImplementation(() => new PassThrough())
  const Agent = requests.getProtectedHttpAgent({
    protocol: 'https',
    allowLocalIPs: false,
  })
  const options = { host: 'files.example', ciphers }
  new Agent().createConnection(options)
  const actual = connect.mock.calls[0]?.[0]?.ciphers
  expect(actual).toBe(expected)
  expect(() => createSecureContext({ ciphers: actual })).not.toThrow()
})

test('waits for the consumer before starting a compressed download', async () => {
  const source = Readable.from([gzipSync('hello')])
  const { stream } = await download(source, 'gzip')
  await new Promise((resolve) => setImmediate(resolve))
  expect(source.readableDidRead).toBe(false)
  expect((await buffer(stream)).toString()).toBe('hello')
})

test('makes progress visible even when the source has only a partial block', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const source = new PassThrough()
  const { stream } = await download(source)
  try {
    stream.read(1024)
    source.write('abc')
    await vi.advanceTimersByTimeAsync(5000)
    expect(stream.readableLength).toBe(3)
    source.end('def')
    expect((await buffer(stream)).toString()).toBe('abcdef')
  } finally {
    stream.destroy()
    vi.useRealTimers()
  }
})

test('cancelling before the first read closes the compressed source', async () => {
  const source = new PassThrough()
  const { stream } = await download(source, 'br')
  const closed = once(source, 'close')
  stream.destroy()
  await closed
  expect(source.destroyed).toBe(true)
})

test.each(['', ':@SECLEVEL=3'])(
  'keeps TLS 1.3 and the configured directives %s when filtering the last earlier cipher',
  (directives) => {
    using connect = vi
      .spyOn(HttpsAgent.prototype, 'createConnection')
      .mockImplementation((options) => {
        createSecureContext(options)
        return new PassThrough()
      })
    const Agent = requests.getProtectedHttpAgent({
      protocol: 'https',
      allowLocalIPs: false,
    })
    const ciphers = `TLS_AES_256_GCM_SHA384:DHE-RSA-AES128-GCM-SHA256${directives}`
    new Agent().createConnection({ host: 'files.example', ciphers })
    expect(connect.mock.lastCall?.[0]).toMatchObject({
      ciphers,
      minVersion: 'TLSv1.3',
    })
  },
)

test.each([
  { ciphers: 'TLS_AES_256_GCM_SHA384:UNKNOWN-CIPHER' },
  {
    ciphers: 'TLS_AES_256_GCM_SHA384:DHE-RSA-AES128-GCM-SHA256',
    maxVersion: 'TLSv1.2',
  },
] as const)('does not relax an unusable cipher configuration %j', (options) => {
  vi.spyOn(HttpsAgent.prototype, 'createConnection').mockImplementation(
    (connection) => {
      createSecureContext(connection)
      return new PassThrough()
    },
  )
  const Agent = requests.getProtectedHttpAgent({
    protocol: 'https',
    allowLocalIPs: false,
  })
  expect(() =>
    new Agent().createConnection({ host: 'files.example', ...options }),
  ).toThrow()
})

test('accepts long signed WebDAV download redirects', async () => {
  const provider = new WebdavProvider({ allowLocalUrls: false })
  const client = provider.getClient({ providerUserSession })
  vi.spyOn(client, 'stat').mockResolvedValue({ size: 5 } as never)
  vi.spyOn(provider, 'getClient').mockReturnValue(client)
  const path = `/file?signature=${'x'.repeat(3000)}`
  nock('https://files.example')
    .get('/public.php/webdav/file')
    .reply(302, '', { location: `https://cdn.example${path}` })
  const cdn = nock('https://cdn.example', { badheaders: ['authorization'] })
    .get(path)
    .reply(200, 'hello')
  const { stream } = await provider.download({
    id: 'file',
    providerUserSession,
  } as never)
  expect((await buffer(stream)).toString()).toBe('hello')
  cdn.done()
})

test('keeps a WebDAV login challenge available to the SDK', async () => {
  const client = createClient('https://dav.example', {
    authType: AuthType.Digest,
    username: 'name',
    password: 'pass',
  })
  const server = nock('https://dav.example')
    .intercept('/', 'PROPFIND')
    .reply(401, 'Please sign in', {
      'WWW-Authenticate': 'Digest realm="files", nonce="abc", qop="auth"',
    })
    .intercept('/', 'PROPFIND')
    .matchHeader('authorization', /^Digest /)
    .reply(207, '<d:multistatus xmlns:d="DAV:"></d:multistatus>')
  await expect(client.getDirectoryContents('/')).resolves.toEqual([])
  server.done()
})

test('reports a compressed source that failed before handoff', async () => {
  const source = new PassThrough()
  const failed = once(source, 'error')
  source.destroy(new Error('download interrupted'))
  await failed
  await expect(download(source, 'gzip')).rejects.toThrow('download interrupted')
})

test('an early close ends a compressed download waiting for its first byte', async () => {
  const source = new PassThrough()
  const { stream } = await download(source, 'gzip')
  stream.on('error', () => {})
  try {
    stream.read(1)
    const closed = once(source, 'close')
    source.destroy()
    await closed
    await new Promise((resolve) => setImmediate(resolve))
    expect(stream.errored).toBeInstanceOf(Error)
  } finally {
    stream.destroy()
  }
})

test('other WebDAV clients retain the URL and body of a failed listing', async () => {
  const client = createClient('https://dav.example')
  const body = '<d:error xmlns:d="DAV:"><d:lock-token-submitted/></d:error>'
  nock('https://dav.example').intercept('/', 'PROPFIND').reply(423, body)
  const { response } = await client
    .getDirectoryContents('/', {
      signal: AbortSignal.timeout(10000),
    })
    .catch((error) => error)
  expect(response.status).toBe(423)
  expect(response.url).toBe('https://dav.example/')
  expect(await response.text()).toBe(body)
})

test.each([
  ['br', brotliCompressSync],
  ['gzip', gzipSync],
  ['deflate', deflateRawSync],
] as const)(
  'distinguishes a missing %s body from an encoded empty file',
  async (coding, encode) => {
    const valid = await download(Readable.from([encode('')]), coding)
    expect(await buffer(valid.stream)).toHaveLength(0)
    const missing = await download(Readable.from([]), coding)
    await expect(buffer(missing.stream)).rejects.toThrow()
  },
)

test('a URL import still checks content encoding on a 204', async () => {
  nock('https://files.example')
    .get('/empty')
    .reply(204, '', { 'Content-Encoding': 'gzip' })
  await expect(
    downloadURL('https://files.example/empty', false).then(({ stream }) =>
      buffer(stream),
    ),
  ).rejects.toThrow(/Encoded upstream/)
})

function mockWebDAVFile(
  length: string | undefined,
  encoding: string,
  status: number,
  body: string | Buffer = '',
) {
  const provider = new WebdavProvider({ allowLocalUrls: false })
  const property =
    length === undefined
      ? ''
      : `<d:getcontentlength>${length}</d:getcontentlength>`
  const xml = `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/empty</d:href>
    <d:propstat><d:prop><d:resourcetype/>${property}</d:prop>
    <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`
  const server = nock('https://files.example')
    .intercept('/public.php/webdav/empty', 'PROPFIND')
    .reply(207, xml)
    .get('/public.php/webdav/empty')
    .reply(status, body, { 'Content-Encoding': encoding })
  const result = provider.download({
    id: 'empty',
    providerUserSession,
  } as never)
  return { server, result }
}

test.each(['gzip', 'x-gzip'])(
  'requires gzip framing for %s and reads all gzip members',
  async (coding) => {
    const invalid = Buffer.concat([deflateSync('a'), deflateSync('b')])
    const wrong = mockWebDAVFile('2', coding, 200, invalid)
    await expect(
      wrong.result.then(({ stream }) => buffer(stream)),
    ).rejects.toThrow()
    wrong.server.done()

    const valid = Buffer.concat([gzipSync('a'), gzipSync('b')])
    const files = mockWebDAVFile('2', coding, 200, valid)
    const { stream } = await files.result
    expect((await buffer(stream)).toString()).toBe('ab')
    files.server.done()
  },
)

async function uploadWebDAVFile(
  deferred: boolean,
  status: number,
  body?: Buffer,
  {
    length,
    fallbackSize,
    encoding = 'gzip',
    protocol = 'tus',
  }: {
    length?: string
    fallbackSize?: number
    encoding?: string
    protocol?: 'tus' | 'multipart'
  } = { length: '0' },
) {
  const { result, server } = mockWebDAVFile(length, encoding, status, body)
  const completed = Promise.withResolvers<unknown>()
  const endpoint = 'https://uploads.example/files/'
  await startDownUpload({
    req: {
      body: { protocol, endpoint, useFormData: false },
      companion: {
        providerName: 'webdav',
        options: {
          ...defaultOptions,
          uploadUrls: [endpoint],
          tusDeferredUploadLength: deferred,
        },
      },
    } as never,
    res: {
      status: () => ({
        json({ token }: { token: string }) {
          emitter().on(token, (event) => {
            if ((event as { action: string }).action === 'progress') return
            emitter().removeAllListeners(token)
            completed.resolve(event)
          })
          emitter().emit(`connection:${token}`)
        },
      }),
    } as never,
    download: () => result,
    getSize: () => fallbackSize,
  })
  server.done()
  return completed.promise
}

test.each([true, false])(
  'creates a zero-length tus upload for an empty WebDAV file with deferred length %s',
  async (deferred) => {
    const uploads = nock('https://uploads.example')
      .post('/files/')
      .reply(function () {
        const headers = this.req.headers
        if (headers['upload-length'] !== '0' || headers['upload-defer-length'])
          return [400]
        return [201, '', { Location: '1' }]
      })
    await expect(
      uploadWebDAVFile(deferred, deferred ? 200 : 204),
    ).resolves.toMatchObject({
      action: 'success',
      payload: { complete: true, url: 'https://uploads.example/files/1' },
    })
    uploads.done()
  },
)

test.each([gzipSync('data'), gzipSync('').subarray(0, 5)])(
  'checks the WebDAV stream before creating an empty tus upload (case %#)',
  async (body) => {
    const uploads = nock('https://uploads.example').post('/files/').reply(400)
    try {
      await expect(uploadWebDAVFile(true, 200, body)).resolves.toMatchObject({
        action: 'error',
      })
      expect(uploads.isDone()).toBe(false)
    } finally {
      nock.cleanAll()
    }
  },
)

test('a zero fallback size leaves a WebDAV upload with unknown length deferred', async () => {
  const uploads = nock('https://uploads.example')
    .post('/files/')
    .matchHeader('upload-defer-length', '1')
    .reply(201, '', { Location: '1' })
    .patch('/files/1', 'hello')
    .reply(204, '', { 'Upload-Offset': '5' })
  try {
    await expect(
      uploadWebDAVFile(true, 200, gzipSync('hello'), { fallbackSize: 0 }),
    ).resolves.toMatchObject({ action: 'success' })
    uploads.done()
  } finally {
    nock.cleanAll()
  }
})

test('raw multipart respects a zero size from the metadata lookup', async () => {
  const uploads = nock('https://uploads.example')
    .post('/files/', 'hello')
    .reply(200, '{}')
  try {
    await expect(
      uploadWebDAVFile(false, 200, gzipSync('hello'), {
        protocol: 'multipart',
        fallbackSize: 0,
      }),
    ).resolves.toMatchObject({ action: 'error' })
    expect(uploads.isDone()).toBe(false)
  } finally {
    nock.cleanAll()
  }
})

test.each([
  ['identity', Buffer.alloc(0)],
  ['gzip', gzipSync('')],
] as const)(
  'uses a clean %s EOF to recognize an empty WebDAV file with no listed length',
  async (encoding, body) => {
    const uploads = nock('https://uploads.example')
      .post('/files/')
      .reply(function () {
        if (this.req.headers['upload-length'] !== '0') return [400]
        return [201, '', { Location: '1' }]
      })
    await expect(
      uploadWebDAVFile(true, 200, body, { encoding }),
    ).resolves.toMatchObject({ action: 'success' })
    uploads.done()
  },
)

test.each([
  [204, '0', 'gzip'],
  [204, '0', 'zstd'],
  [204, undefined, 'gzip'],
  [204, '5', 'gzip'],
  [205, '0', 'gzip'],
  [205, '0', 'zstd'],
  [205, undefined, 'identity'],
  [205, '5', 'gzip'],
] as const)(
  'a WebDAV %i requires an explicit zero size (listing length %s, encoding %s)',
  async (status, length, encoding) => {
    const { server, result } = mockWebDAVFile(length, encoding, status)
    if (length === '0') {
      const { stream } = await result
      expect(await buffer(stream)).toHaveLength(0)
    } else {
      await expect(result).rejects.toThrow(/no content/i)
    }
    server.done()
  },
)

test.each([
  ['identity', Buffer.alloc(0)],
  ['gzip', gzipSync('')],
] as const)(
  'rejects an empty %s download listed as nonempty before deferred tus creation',
  async (encoding, body) => {
    const uploads = nock('https://uploads.example').post('/files/').reply(400)
    try {
      await expect(
        uploadWebDAVFile(true, 200, body, { length: '5', encoding }),
      ).resolves.toMatchObject({ action: 'error' })
      expect(uploads.isDone()).toBe(false)
    } finally {
      nock.cleanAll()
    }
  },
)

test.each(['gzip', 'deflate'])(
  'accepts a zero-byte %s reply for an explicitly empty WebDAV file',
  async (encoding) => {
    const { server, result } = mockWebDAVFile('0', encoding, 200)
    const { stream } = await result
    expect(await buffer(stream)).toHaveLength(0)
    server.done()
  },
)

test.each([
  [undefined, 'gzip', ''],
  ['5', 'deflate', ''],
  ['0', 'br', ''],
  ['0', 'gzip', gzipSync('data').subarray(0, 5)],
] as const)(
  'checks the framing of other %s-byte %s replies (case %#)',
  async (length, coding, body) => {
    const { server, result } = mockWebDAVFile(length, coding, 200, body)
    await expect(result.then(({ stream }) => buffer(stream))).rejects.toThrow()
    server.done()
  },
)

test.each([
  // A raw five-byte stored block with padding, followed by an empty final block.
  ['raw', Buffer.from('080500faff68656c6c6f0300', 'hex')],
  ['zlib', deflateSync('hello')],
] as const)(
  'reads both header bytes across writes for %s deflate',
  async (_, data) => {
    const source = new PassThrough()
    const { stream } = await download(source, 'deflate')
    const decoded = buffer(stream)
    source.write(data.subarray(0, 1))
    await new Promise((resolve) => setImmediate(resolve))
    source.end(data.subarray(1))
    expect((await decoded).toString()).toBe('hello')
  },
)

test('accepts one x-deflate coding and refuses stacked codings', async () => {
  const provider = new WebdavProvider({ allowLocalUrls: false })
  const client = provider.getClient({ providerUserSession })
  vi.spyOn(client, 'stat').mockResolvedValue({ size: 5 } as never)
  vi.spyOn(provider, 'getClient').mockReturnValue(client)
  const data = deflateRawSync('hello')
  nock('https://files.example')
    .get('/public.php/webdav/file')
    .reply(200, data, { 'Content-Encoding': 'x-deflate' })
    .get('/public.php/webdav/stacked')
    .reply(200, deflateRawSync(data), {
      'Content-Encoding': 'x-deflate, x-deflate',
    })
  const { stream } = await provider.download({
    id: 'file',
    providerUserSession,
  } as never)
  expect((await buffer(stream)).toString()).toBe('hello')
  await expect(
    provider.download({ id: 'stacked', providerUserSession } as never),
  ).rejects.toThrow(/Encoded upstream/)
})

test('timed WebDAV batches pause with the reader and resume in order', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const source = new PassThrough()
  const { stream } = await download(source)
  const parts = Array.from({ length: 10 }, (_, n) => Buffer.alloc(4096, n))
  try {
    for (const part of parts) {
      source.write(part)
      await vi.advanceTimersByTimeAsync(1050)
    }
    expect(stream.readableLength).toBeLessThanOrEqual(
      stream.readableHighWaterMark,
    )
    expect(source.isPaused()).toBe(true)
    source.end()
    expect((await buffer(stream)).equals(Buffer.concat(parts))).toBe(true)
  } finally {
    stream.destroy()
    vi.useRealTimers()
  }
})

test('keeps the explicit empty query in a WebDAV redirect target', async () => {
  using send = vi.spyOn(https, 'request')
  const provider = new WebdavProvider({ allowLocalUrls: false })
  const client = provider.getClient({ providerUserSession })
  vi.spyOn(client, 'stat').mockResolvedValue({ size: 5 } as never)
  vi.spyOn(provider, 'getClient').mockReturnValue(client)
  const server = nock('https://files.example')
    .get('/public.php/webdav/file')
    .reply(302, '', { location: '/file?' })
    .get(/\/file/)
    .reply(200, 'hello')
  const { stream } = await provider.download({
    id: 'file',
    providerUserSession,
  } as never)
  expect((await buffer(stream)).toString()).toBe('hello')
  server.done()
  expect(send.mock.results.at(-1)?.value.path).toBe('/file?')
})

test.each(['GET', 'PROPFIND'])(
  'keeps the WebDAV %s status in the log',
  async (method) => {
    using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
    const provider = new WebdavProvider({ allowLocalUrls: false })
    if (method === 'GET') {
      const client = provider.getClient({ providerUserSession })
      vi.spyOn(client, 'stat').mockResolvedValue({ size: 5 } as never)
      vi.spyOn(provider, 'getClient').mockReturnValue(client)
    }
    nock('https://files.example')
      .intercept('/public.php/webdav/file', method)
      .reply(423, '')
    await expect(
      provider.download({ id: 'file', providerUserSession } as never),
    ).rejects.toMatchObject({ statusCode: 423 })
    expect(logged.mock.calls.flat().join(' ')).toContain('{statusCode: 423}')
  },
)
