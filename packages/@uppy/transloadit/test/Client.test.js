import { RateLimitedQueue } from '@uppy/core/utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import Client from '../lib/Client.js'

const API = 'https://api2.transloadit.com'
const status = {
  ok: 'ASSEMBLY_UPLOADING',
  assembly_id: 'a',
  assembly_ssl_url: 'https://api2-region.transloadit.com/assemblies/a',
}
const assemblyOptions = { params: {}, fields: {}, expectedFiles: 1 }

function createClient() {
  return new Client({
    service: API,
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
})
