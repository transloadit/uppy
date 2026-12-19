import '@uppy-dev/msw-setup'

import { network } from 'virtual:msw'
import { HttpResponse, http } from 'msw'
import { describe, expect, test } from 'vitest'

import wireJson from '../../companion-protocol/test/wire/s3-multipart.json?raw'
import S3Companion from '../lib/s3-client/CompanionS3.js'

interface WireCase {
  name: string
  request: { method: string; path: string; body?: unknown }
  response?: { status: number; body: unknown }
}

const companion = 'https://companion.example.com'
// The recorded Companion wire, which Companion's own wire test replays too.
const cases: WireCase[] = JSON.parse(wireJson).cases

interface SentRequest {
  method: string
  path: string
  body: string
}

/**
 * Answers requests to Companion with the recorded response of case `name`.
 * `sent` collects the requests the client made, to compare with `expected`,
 * the recorded request, byte for byte.
 */
function replay(name: string) {
  const c = cases.find((wireCase) => wireCase.name === name)
  if (!c?.response) throw new Error(`no recorded case ${name}`)
  const { request, response } = c
  const sent: SentRequest[] = []
  network.use(
    http.all(`${companion}/s3/*`, async ({ request: req }) => {
      const url = new URL(req.url)
      sent.push({
        method: req.method,
        path: `${url.pathname}${url.search}`,
        body: await req.text(),
      })
      return HttpResponse.json(response.body as never, {
        status: response.status,
      })
    }),
  )
  const expected: SentRequest = {
    method: request.method,
    path: request.path,
    body: request.body === undefined ? '' : JSON.stringify(request.body),
  }
  return { sent, expected, response: response.body }
}

describe('CompanionS3 against the recorded Companion wire', () => {
  const client = () => new S3Companion({ companionEndpoint: companion })
  const target = { key: 'photo.jpg', uploadId: 'upload-1' }

  test.each([
    ['create: success', { name: 'photo.jpg', type: 'image/jpeg' }],
    ['create: success without metadata', undefined],
  ])('%s', async (name, metadata) => {
    const { sent, expected } = replay(name)
    const result = await client().createMultipartUpload({
      key: 'photo.jpg',
      fileType: 'image/jpeg',
      ...(metadata && { metadata }),
    })
    expect(sent).toEqual([expected])
    expect(result).toEqual(target)
  })

  test('list parts: success', async () => {
    const { sent, expected } = replay('list parts: success')
    const result = await client().listParts(target)
    expect(sent).toEqual([expected])
    expect(result).toEqual([
      { partNumber: 1, etag: '"etag-1"' },
      { partNumber: 2, etag: '"etag-2"' },
    ])
  })

  test('sign part: success', async () => {
    const { sent, expected, response } = replay('sign part: success')
    const { url } = response as { url: string }
    network.use(
      http.put(
        url.split('?')[0]!,
        () => new HttpResponse('', { headers: { ETag: '"etag-1"' } }),
      ),
    )
    const result = await client().uploadPart({
      ...target,
      partNumber: 1,
      data: new Blob(['part']),
    })
    expect(sent).toEqual([expected])
    expect(result).toEqual({ etag: 'etag-1' })
  })

  test('complete: success', async () => {
    const { sent, expected } = replay('complete: success')
    const result = await client().completeMultipartUpload({
      ...target,
      parts: [
        { partNumber: 1, etag: 'etag-1' },
        { partNumber: 2, etag: 'etag-2' },
      ],
    })
    expect(sent).toEqual([expected])
    expect(result).toEqual({
      location: 'https://test-bucket.s3.us-east-1.amazonaws.com/photo.jpg',
      bucket: 'test-bucket',
      key: 'photo.jpg',
    })
  })

  test('abort: success', async () => {
    const { sent, expected } = replay('abort: success')
    await client().abortMultipartUpload(target)
    expect(sent).toEqual([expected])
  })
})
