import { NetworkError, RateLimitedQueue } from '@uppy/core/utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import Assembly from '../lib/Assembly.js'
import Client from '../lib/Client.js'

const API = 'https://api2.transloadit.com'
const status = {
  ok: 'ASSEMBLY_UPLOADING',
  assembly_id: 'a',
  assembly_ssl_url: 'https://api2-region.transloadit.com/assemblies/a',
}
const assemblyOptions = { params: {}, fields: {}, expectedFiles: 1 }

function createClient(service = API) {
  return new Client({
    service,
    rateLimitedQueue: new RateLimitedQueue(),
    errorReporting: false,
  })
}

describe('Transloadit/Client', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockImplementation(async () => Response.json(status))
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    fetchMock.mockReset()
  })

  it('creates an Assembly from a Template with a `redirect_url`', async () => {
    // API2 only answers without a redirect if the query asks for it.
    fetchMock.mockImplementation((url) => {
      if (new URL(url).searchParams.get('redirect') !== 'false') {
        return Promise.reject(new TypeError('Failed to fetch'))
      }
      return Promise.resolve(Response.json(status))
    })

    await expect(
      createClient().createAssembly(assemblyOptions),
    ).resolves.toEqual(status)
  })

  it('keeps the details of a failed Assembly creation', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json(
        { error: 'INVALID_SIGNATURE', message: 'No match', assembly_id: 'a' },
        { status: 400 },
      ),
    )

    await expect(
      createClient().createAssembly(assemblyOptions),
    ).rejects.toMatchObject({
      message: 'INVALID_SIGNATURE',
      details: 'No match Assembly ID: a',
    })
  })

  it.each([
    ['createAssembly', (client) => client.createAssembly(assemblyOptions)],
    [
      'getAssemblyStatus',
      (client) => client.getAssemblyStatus(status.assembly_ssl_url),
    ],
    ['cancelAssembly', (client) => client.cancelAssembly(status)],
    ['reserveFile', (client) => client.reserveFile(status, { size: 1 })],
    [
      'addFile',
      (client) =>
        client.addFile(status, { size: 1, uploadURL: 'https://example.com/f' }),
    ],
    [
      'Assembly polling',
      () => new Assembly(status, new RateLimitedQueue()).update(),
    ],
  ])('does not follow redirects from Transloadit: %s', async (_, call) => {
    await call(createClient())

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'error' })
  })

  it('reports a refused redirect as a network error', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))

    await expect(
      createClient().getAssemblyStatus(status.assembly_ssl_url),
    ).rejects.toBeInstanceOf(NetworkError)
  })

  it.each([
    'https://uploads.example.com',
    'http://localhost:3020',
    'https://transloadit.com.example.com',
  ])('leaves redirects of a custom service alone: %s', async (service) => {
    await createClient(service).createAssembly(assemblyOptions)

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`${service}/assemblies?redirect=false`)
    expect(init.redirect).toBeUndefined()
  })
})
