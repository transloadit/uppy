import { network } from 'virtual:msw'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, test } from 'vitest'

import mutateJson from '../../../companion-protocol/test/wire/s3-mutate.json?raw'
import BasePlugin from '../../lib/BasePlugin.js'
import Provider from '../../lib/companion-client/Provider.js'
import Uppy from '../../lib/index.js'

network.configure({ context: { quiet: true } })
await network.enable()

afterEach(() => {
  network.resetHandlers()
})

interface WireCase {
  name: string
  /** Companion's wire test sends a token when this is set. */
  authToken?: unknown
  request: { method: string; path: string; body?: unknown }
  response?: { status: number; body?: unknown; text?: string }
}

// The recorded Companion wire, which Companion's own wire test replays too.
const { cases }: { cases: WireCase[] } = JSON.parse(mutateJson)
const companion = 'http://companion.test'

/** A provider plugin with what `Provider` needs of one: token storage. */
class S3Plugin extends BasePlugin<any, any, any> {
  storage = {
    getItem: () => 'token',
    setItem: () => {},
    removeItem: () => {},
  }

  constructor(uppy: Uppy) {
    super(uppy, {})
    this.id = 'S3'
    this.type = 'acquirer'
  }
}

/**
 * Answers requests to Companion with the recorded response of case `name`,
 * and returns the requests the client made, to compare with the recorded one.
 */
function replay(name: string) {
  const c = cases.find((wireCase) => wireCase.name === name)
  if (!c?.response) throw new Error(`no recorded case ${name}`)
  const { request, response } = c
  const sent: {
    method: string
    path: string
    authToken: string | null
    contentType: string | null
    body: string
  }[] = []
  network.use(
    http.all(`${companion}/*`, async ({ request: req }) => {
      const url = new URL(req.url)
      sent.push({
        method: req.method,
        path: `${url.pathname}${url.search}`,
        authToken: req.headers.get('uppy-auth-token'),
        contentType: req.headers.get('content-type'),
        body: await req.text(),
      })
      return response.body === undefined
        ? new HttpResponse(response.text ?? null, { status: response.status })
        : HttpResponse.json(response.body as never, {
            status: response.status,
          })
    }),
  )
  const expected = {
    method: request.method,
    path: request.path,
    // the token S3Plugin's storage holds
    authToken: c.authToken === undefined ? null : 'token',
    contentType: 'application/json',
    body: JSON.stringify(request.body),
  }
  return { sent, expected }
}

function provider() {
  const uppy = new Uppy()
  uppy.use(S3Plugin)
  return new Provider(uppy, {
    companionUrl: companion,
    provider: 's3',
    pluginId: 'S3',
  })
}

describe('Provider mutations against the recorded Companion wire', () => {
  test('delete: a file', async () => {
    const { sent, expected } = replay('delete: a file')
    await expect(provider().deleteItem('photos/cat.jpg')).resolves.toBe(
      undefined,
    )
    expect(sent).toEqual([expected])
  })

  test('move: a file', async () => {
    const { sent, expected } = replay('move: a file')
    const result = await provider().moveItem(
      'photos/cat.jpg',
      'archive/cat 1.jpg',
    )
    expect(sent).toEqual([expected])
    expect(result).toEqual({
      id: 'archive/cat 1.jpg',
      requestPath: 'archive%2Fcat%201.jpg',
    })
  })

  test.each([
    ['create-folder: at the root', null, 'New folder', 'New folder/'],
    ['create-folder: in a folder', 'photos/', '2026', 'photos/2026/'],
  ])('%s', async (name, parentId, folderName, id) => {
    const { sent, expected } = replay(name)
    const result = await provider().createFolder(parentId, folderName)
    expect(sent).toEqual([expected])
    expect(result.id).toBe(id)
  })

  test("delete: a folder that isn't empty", async () => {
    const { sent, expected } = replay("delete: a folder that isn't empty")
    await expect(provider().deleteItem('photos/')).rejects.toMatchObject({
      name: 'UserFacingApiError',
      code: 'S3_FOLDER_NOT_EMPTY',
    })
    expect(sent).toEqual([expected])
  })

  test('delete: a session from another configuration', async () => {
    const { sent, expected } = replay(
      'delete: a session from another configuration',
    )
    await expect(provider().deleteItem('user-2/cat.jpg')).rejects.toMatchObject(
      { isAuthError: true },
    )
    expect(sent).toEqual([expected])
  })
})
