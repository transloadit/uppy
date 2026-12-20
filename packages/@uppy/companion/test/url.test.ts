import { Resolver } from 'node:dns/promises'

import nock from 'nock'
import request from 'supertest'
import { afterAll, afterEach, describe, expect, test, vi } from 'vitest'

import { getServer } from './mockserver.js'

vi.mock('express-prom-bundle')
vi.mock('tus-js-client')

const getMockServer = async () =>
  getServer({ COMPANION_CLIENT_SOCKET_CONNECT_TIMEOUT: '0' })

const nockUrl = () =>
  nock('http://url.myendpoint.com')
    .get('/files')
    .reply(200, () => '')

afterEach(() => {
  nock.cleanAll()
})
afterAll(() => {
  nock.restore()
})

const invalids = [
  // no url at all or unsupported protocol
  null,
  '',
  123,
  'ftp://url.myendpoint.com/files',
]

const cannotConnect = {
  code: 'URL_CANNOT_CONNECT',
  message: 'Cannot connect to the server hosting this file',
}
const metaFailure = { message: 'failed to fetch URL metadata' }
const connectionError = (code: string) =>
  Object.assign(new Error(code), { code })

test.each([
  ['meta', 'ENOTFOUND', 502, cannotConnect],
  ['meta', 'EHOSTUNREACH', 502, cannotConnect],
  ['get', 'ECONNREFUSED', 502, cannotConnect],
  ['get', 'ENETUNREACH', 502, cannotConnect],
  ['meta', 'ETIMEDOUT', 500, metaFailure],
  ['meta', 'EAI_AGAIN', 500, metaFailure],
  ['meta', ['ECONNREFUSED', 'ETIMEDOUT'], 500, metaFailure],
  ['meta', ['ETIMEDOUT', 'ECONNREFUSED'], 500, metaFailure],
  ['meta', ['ECONNREFUSED', 'EHOSTUNREACH'], 502, cannotConnect],
])('/url/%s reports %s as a %i', async (route, code, status, body) => {
  const error = Array.isArray(code)
    ? Object.assign(new AggregateError(code.map(connectionError)), {
        code: code[0],
      })
    : connectionError(code)
  const upstream = nock('http://url.myendpoint.com')
    .intercept('/files', route === 'meta' ? 'HEAD' : 'GET')
    .replyWithError(error)

  await request(await getMockServer())
    .post(`/url/${route}`)
    .send({
      url: 'http://url.myendpoint.com/files',
      endpoint: 'http://tusd.tusdemo.net/files',
      protocol: 'tus',
    })
    .expect(status, body)

  upstream.done()
})

test.each([
  ['ENOTFOUND', 502, cannotConnect],
  ['ESERVFAIL', 500, metaFailure],
])(
  'no IPv6 address and an IPv4 lookup returning %s',
  async (code, status, body) => {
    using _ipv4 = vi
      .spyOn(Resolver.prototype, 'resolve4')
      .mockRejectedValue({ code })
    using _ipv6 = vi
      .spyOn(Resolver.prototype, 'resolve6')
      .mockRejectedValue({ code: 'ENODATA' })

    await request(await getMockServer())
      .post('/url/meta')
      .send({ url: 'http://url.example.com/files' })
      .expect(status, body)
  },
)

describe('url meta', () => {
  test("return a url's meta data", async () => {
    nock('http://url.myendpoint.com')
      .head('/files')
      .reply(200, '', { 'Content-Length': '7580', 'Content-Type': 'image/jpg' })

    const res = await request(await getMockServer())
      .post('/url/meta')
      .set('Content-Type', 'application/json')
      .send({
        url: 'http://url.myendpoint.com/files',
      })
      .expect(200)

    expect(res.body.size).toBe(7580)
    expect(res.body.type).toBe('image/jpg')
  })

  test('reports the remote GET status when HEAD and GET both fail', async () => {
    const upstream = nock('http://url.myendpoint.com')
      .head('/files')
      .reply(405, '', { 'Content-Length': '18' })
      .get('/files')
      .reply(403, 'Forbidden')

    const res = await request(await getMockServer())
      .post('/url/meta')
      .send({ url: 'http://url.myendpoint.com/files' })
      .expect(500)

    upstream.done()
    expect(res.body).toEqual({
      message: 'failed to fetch URL metadata',
      statusCode: 403,
    })
  })

  test.each(invalids)('return 400 for invalid url', async (urlCase) => {
    nockUrl()

    const res = await request(await getMockServer())
      .post('/url/meta')
      .set('Content-Type', 'application/json')
      .send({
        url: urlCase,
      })
      .expect(400)

    expect(res.body.error).toBe('Invalid request body')
  })

  test('return 400 when there is no JSON body', async () => {
    const res = await request(await getMockServer())
      .post('/url/meta')
      .expect(400)

    expect(res.body.error).toBe('Invalid request body')
  })
})

describe('url get', () => {
  test('url download gets instanitated', async () => {
    nockUrl()

    const res = await request(await getMockServer())
      .post('/url/get')
      .set('Content-Type', 'application/json')
      .send({
        url: 'http://url.myendpoint.com/files',
        endpoint: 'http://tusd.tusdemo.net/files',
        protocol: 'tus',
      })
      .expect(200)

    expect(res.body.token).toBeTruthy()
  })

  test.each(invalids)(
    'downloads are not instantiated for invalid urls',
    async (urlCase) => {
      nockUrl()

      const res = await request(await getMockServer())
        .post('/url/get')
        .set('Content-Type', 'application/json')
        .send({
          url: urlCase,
          endpoint: 'http://tusd.tusdemo.net/files',
          protocol: 'tus',
        })
        .expect(400)

      expect(res.body.error).toBe('Invalid request body')
    },
  )

  test('return 400 when there is no JSON body', async () => {
    const res = await request(await getMockServer())
      .post('/url/get')
      .expect(400)

    expect(res.body.error).toBe('Invalid request body')
  })
})
