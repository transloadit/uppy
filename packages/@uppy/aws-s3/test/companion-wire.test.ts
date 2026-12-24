import '@uppy-dev/msw-setup'

import { network } from 'virtual:msw'
import { HttpResponse, http } from 'msw'
import { describe, expect, test } from 'vitest'

import multipartJson from '../../companion-protocol/test/wire/s3-multipart.json?raw'
import paramsJson from '../../companion-protocol/test/wire/s3-params.json?raw'
import S3Companion from '../lib/s3-client/CompanionS3.js'

interface WireCase {
  name: string
  request: { method: string; path: string; body?: unknown }
  response?: { status: number; body: unknown }
}

const companion = 'https://companion.example.com'
// The recorded Companion wire, which Companion's own wire test replays too.
const fixtures: Record<string, { cases: WireCase[] }> = {
  's3-multipart': JSON.parse(multipartJson),
  's3-params': JSON.parse(paramsJson),
}

interface SentRequest {
  method: string
  path: string
  contentType: string | null
  body: string
}

/**
 * Answers requests to Companion with the recorded response of case `name` in
 * fixture file `file`.
 * `sent` collects the requests the client made, to compare with `expected`,
 * the recorded request, byte for byte.
 */
function replay(file: string, name: string) {
  const c = fixtures[file]?.cases.find((wireCase) => wireCase.name === name)
  if (!c?.response) throw new Error(`no recorded case ${file}: ${name}`)
  const { request, response } = c
  const sent: SentRequest[] = []
  network.use(
    http.all(`${companion}/s3/*`, async ({ request: req }) => {
      const url = new URL(req.url)
      sent.push({
        method: req.method,
        path: `${url.pathname}${url.search}`,
        contentType: req.headers.get('content-type'),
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
    contentType: request.body === undefined ? null : 'application/json',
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
    const { sent, expected } = replay('s3-multipart', name)
    const result = await client().createMultipartUpload({
      key: 'photo.jpg',
      fileType: 'image/jpeg',
      ...(metadata && { metadata }),
    })
    expect(sent).toEqual([expected])
    expect(result).toEqual(target)
  })

  test('list parts: success', async () => {
    const { sent, expected } = replay('s3-multipart', 'list parts: success')
    const result = await client().listParts(target)
    expect(sent).toEqual([expected])
    expect(result).toEqual([
      { partNumber: 1, etag: '"etag-1"' },
      { partNumber: 2, etag: '"etag-2"' },
    ])
  })

  test('sign part: success', async () => {
    const { sent, expected, response } = replay(
      's3-multipart',
      'sign part: success',
    )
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
    const { sent, expected } = replay('s3-multipart', 'complete: success')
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
    const { sent, expected } = replay('s3-multipart', 'abort: success')
    await client().abortMultipartUpload(target)
    expect(sent).toEqual([expected])
  })

  test.each([
    ['list parts', (c: S3Companion) => c.listParts(target)],
    [
      'complete',
      (c: S3Companion) =>
        c.completeMultipartUpload({
          ...target,
          parts: [
            { partNumber: 1, etag: 'etag-1' },
            { partNumber: 2, etag: 'etag-2' },
          ],
        }),
    ],
    ['abort', (c: S3Companion) => c.abortMultipartUpload(target)],
  ])('%s: the upload does not exist', async (operation, run) => {
    const { sent, expected } = replay(
      's3-multipart',
      `${operation}: the upload does not exist`,
    )
    // S3Uploader starts over when listing parts fails with this code
    await expect(run(client())).rejects.toMatchObject({
      status: 404,
      code: 'NoSuchUpload',
    })
    expect(sent).toEqual([expected])
  })

  test('params: success', async () => {
    const { sent, expected, response } = replay('s3-params', 'success')
    const { url } = response as { url: string }
    network.use(http.post(url, () => new HttpResponse(null, { status: 201 })))
    const result = await client().putObject({
      key: 'photo.jpg',
      data: new Blob(['file']),
      fileType: 'image/jpeg',
      metadata: { name: 'photo.jpg', type: 'image/jpeg' },
    })
    expect(sent).toEqual([expected])
    expect(result.location).toBe(
      'https://test-bucket.s3.us-east-1.amazonaws.com/00000000-0000-4000-8000-000000000000-photo.jpg',
    )
  })
})
