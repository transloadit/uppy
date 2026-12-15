import { once } from 'node:events'
import { Agent as HttpsAgent } from 'node:https'
import { PassThrough, Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { createSecureContext, DEFAULT_CIPHERS } from 'node:tls'
import { deflateRawSync, gzipSync } from 'node:zlib'

import nock from 'nock'
import { afterAll, afterEach, expect, test, vi } from 'vitest'

import * as requests from '../dist/server/helpers/request.js'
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

function download(body: Readable) {
  const provider = new WebdavProvider({ allowLocalUrls: false })
  const client = provider.getClient({ providerUserSession })
  vi.spyOn(client, 'stat').mockResolvedValue({ size: 5 } as never)
  vi.spyOn(provider, 'getClient').mockReturnValue(client)
  vi.spyOn(requests, 'openProtectedStream').mockResolvedValue({
    response: { statusCode: 200, headers: {} },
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
