import '@uppy-dev/msw-setup'

import type { Meta, UppyFile } from '@uppy/core'

import type { AwsBody, AwsS3Options } from '../lib/index.js'

import { network } from 'virtual:msw'
import Core from '@uppy/core'
import { HttpResponse, http } from 'msw'
import { describe, expect, onTestFinished, test, vi } from 'vitest'

import AwsS3 from '../lib/index.js'
import S3mini from '../lib/s3-client/S3mini.js'

const KB = 1024
const MB = KB * KB

// ---------------------------------------------------------------------------
// Helpers for multipart upload tests
// ---------------------------------------------------------------------------

/** Minimal XML responses that S3 returns for multipart operations */
const s3Responses = {
  createMultipart: (uploadId: string, key: string) =>
    `<?xml version="1.0" encoding="UTF-8"?>
     <InitiateMultipartUploadResult>
       <UploadId>${uploadId}</UploadId>
       <Key>${key}</Key>
     </InitiateMultipartUploadResult>`,

  uploadPart: () => '',

  listParts: (parts: { partNumber: number; etag: string }[]) =>
    `<?xml version="1.0" encoding="UTF-8"?>
     <ListPartsResult>
       ${parts.map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`).join('')}
     </ListPartsResult>`,

  completeMultipart: (location: string, key: string) =>
    `<?xml version="1.0" encoding="UTF-8"?>
     <CompleteMultipartUploadResult>
       <Location>${location}</Location>
       <Key>${key}</Key>
       <Bucket>test-bucket</Bucket>
     </CompleteMultipartUploadResult>`,

  abortMultipart: () => '',
}

const s3Url = 'https://test-bucket.s3.us-east-1.amazonaws.com/:key'

/**
 * Creates signRequest + MSW handler state for multipart upload tests.
 */
function createMultipartMocks(opts: { uploadId?: string; key?: string } = {}) {
  const uploadId = opts.uploadId ?? 'test-upload-id'
  const key = opts.key ?? 'test-key'

  // signRequest encodes operation details in the URL for MSW routing
  const signRequest = vi.fn().mockImplementation((req: any) => {
    const params = new URLSearchParams()
    if (req.uploadId) params.set('uploadId', req.uploadId)
    if (req.partNumber != null) params.set('partNumber', String(req.partNumber))
    params.set('method', req.method)
    return {
      url: `https://test-bucket.s3.us-east-1.amazonaws.com/${req.key || key}?${params}`,
    }
  })

  const operations: string[] = []

  const registerHandlers = ({
    hangNonCreate = false,
    listParts = [] as { partNumber: number; etag: string }[],
  } = {}) => {
    const maybeHang = () =>
      hangNonCreate ? (new Promise(() => {}) as Promise<any>) : null

    network.use(
      http.post(s3Url, ({ request }) => {
        const hasUploadId = new URL(request.url).searchParams.has('uploadId')
        if (!hasUploadId) {
          operations.push('createMultipart')
          return new HttpResponse(s3Responses.createMultipart(uploadId, key), {
            status: 200,
            headers: { 'Content-Type': 'application/xml' },
          })
        }

        operations.push('completeMultipart')
        const hung = maybeHang()
        if (hung) return hung

        return new HttpResponse(
          s3Responses.completeMultipart(
            `https://test-bucket.s3.amazonaws.com/${key}`,
            key,
          ),
          { status: 200, headers: { 'Content-Type': 'application/xml' } },
        )
      }),
      http.put(s3Url, () => {
        operations.push('uploadPart')
        const hung = maybeHang()
        if (hung) return hung
        return new HttpResponse('', {
          status: 200,
          headers: { ETag: '"etag-1"' },
        })
      }),
      http.get(s3Url, ({ request }) => {
        const hasUploadId = new URL(request.url).searchParams.has('uploadId')
        if (!hasUploadId) {
          return new HttpResponse('Not Found', { status: 404 })
        }

        operations.push('listParts')
        const hung = maybeHang()
        if (hung) return hung

        return new HttpResponse(s3Responses.listParts(listParts), {
          status: 200,
          headers: { 'Content-Type': 'application/xml' },
        })
      }),
      http.delete(s3Url, () => {
        operations.push('abortMultipart')
        return new HttpResponse('', { status: 204 })
      }),
    )
  }

  return { signRequest, operations, uploadId, key, registerHandlers }
}

describe('AwsS3', () => {
  test('Registers AwsS3 upload plugin', () => {
    using core = new Core().use(AwsS3, {
      region: 'us-east-1',
      s3Endpoint: 'https://companion.example.com',
      companionEndpoint: 'https://companion.example.com',
    })

    // @ts-expect-error TODO fix this type error
    const pluginNames = core[Symbol.for('uppy test: getPlugins')](
      'uploader',
    ).map((plugin: AwsS3<Meta, AwsBody>) => plugin.constructor.name)
    expect(pluginNames).toContain('AwsS3')
  })

  describe('configuration validation', () => {
    test('throws if no signing method is provided', () => {
      using core = new Core()

      expect(() => {
        // @ts-expect-error - testing runtime validation, so omit required options
        core.use(AwsS3, {
          s3Endpoint: 'https://companion.example.com',
          region: 'us-east-1',
        })
      }).toThrow(
        'One of options `companionEndpoint`, `signRequest`, or `getCredentials` is required',
      )
    })

    test('accepts endpoint option', () => {
      using core = new Core()
      core.use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        companionEndpoint: 'https://companion.example.com',
      })
      expect(core.getPlugin('AwsS3')).toBeDefined()
    })

    test('accepts signRequest option', () => {
      using core = new Core()
      core.use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest: vi.fn(),
      })
      expect(core.getPlugin('AwsS3')).toBeDefined()
    })

    test('accepts getCredentials option', () => {
      using core = new Core()
      core.use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        getCredentials: vi.fn(),
      })
      expect(core.getPlugin('AwsS3')).toBeDefined()
    })
  })

  describe('shouldUseMultipart', () => {
    const MULTIPART_THRESHOLD = 100 * MB

    // Helper that creates a mock file without allocating memory
    const createFile = (size: number): UppyFile<Meta, AwsBody> =>
      ({
        name: 'test.dat',
        size,
        data: { size } as Blob,
      }) as unknown as UppyFile<Meta, AwsBody>

    test('defaults to multipart for files > 100MB', () => {
      using core = new Core<Meta, AwsBody>().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        companionEndpoint: 'https://companion.example.com',
      })
      const opts = core.getPlugin('AwsS3')!.opts as AwsS3Options<Meta, AwsBody>
      const shouldUseMultipart = opts.shouldUseMultipart as (
        file: UppyFile<Meta, AwsBody>,
      ) => boolean

      expect(shouldUseMultipart(createFile(MULTIPART_THRESHOLD + 1))).toBe(true)
      expect(shouldUseMultipart(createFile(MULTIPART_THRESHOLD))).toBe(false)
      expect(shouldUseMultipart(createFile(MULTIPART_THRESHOLD - 1))).toBe(
        false,
      )
      expect(shouldUseMultipart(createFile(0))).toBe(false)
    })

    test('handles very large files', () => {
      using core = new Core<Meta, AwsBody>().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        companionEndpoint: 'https://companion.example.com',
      })
      const opts = core.getPlugin('AwsS3')!.opts as AwsS3Options<Meta, AwsBody>
      const shouldUseMultipart = opts.shouldUseMultipart as (
        file: UppyFile<Meta, AwsBody>,
      ) => boolean

      expect(shouldUseMultipart(createFile(70 * 1024 * MB))).toBe(true) // 70GB
      expect(shouldUseMultipart(createFile(400 * 1024 * MB))).toBe(true) // 400GB
    })

    test('uses multipart for a file below the 5 MiB part minimum when asked to', async () => {
      const { signRequest, operations, registerHandlers } =
        createMultipartMocks()
      registerHandlers()

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: true,
      })
      core.addFile({
        source: 'test',
        name: 'small.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(KB)], 'small.txt'),
      })

      const result = await core.upload()
      expect(result?.successful).toHaveLength(1)
      expect(operations).toEqual([
        'createMultipart',
        'uploadPart',
        'completeMultipart',
      ])
    })

    test('sends an empty file with a single PUT even when asked for multipart', async () => {
      const { signRequest, operations, registerHandlers } =
        createMultipartMocks()
      registerHandlers()

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: true,
      })
      core.addFile({
        source: 'test',
        name: 'empty.txt',
        type: 'text/plain',
        data: new File([], 'empty.txt'),
      })

      const result = await core.upload()
      expect(result?.successful).toHaveLength(1)
      // A multipart upload of zero parts cannot be completed, so expect one
      // plain PUT (the mock logs every PUT as 'uploadPart').
      expect(operations).toEqual(['uploadPart'])
    })
  })

  describe('server-generated object key (#6496)', () => {
    const bucketUrl = 'https://test-bucket.s3.us-east-1.amazonaws.com'

    test('single-part: reports the key the signer actually used', async () => {
      const { signRequest, registerHandlers } = createMultipartMocks()
      registerHandlers()
      signRequest.mockImplementation((req: any) => {
        const serverKey = `server-${req.key}`
        return {
          url: `${bucketUrl}/${serverKey}?method=${req.method}`,
          key: serverKey,
        }
      })

      using core = new Core().use(AwsS3, {
        s3Endpoint: bucketUrl,
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: false,
        generateObjectKey: () => 'client-photo.jpg',
      })
      core.addFile({
        source: 'test',
        name: 'photo.jpg',
        type: 'image/jpeg',
        data: new File([new Uint8Array(KB)], 'photo.jpg'),
      })

      const onSuccess = vi.fn()
      core.on('upload-success', onSuccess)
      await core.upload()

      expect(onSuccess).toHaveBeenCalledTimes(1)
      const response = onSuccess.mock.calls[0][1]
      expect(response.body.key).toBe('server-client-photo.jpg')
      expect(response.uploadURL).toBe(`${bucketUrl}/server-client-photo.jpg`)
    })

    test('multipart: uses the key returned on create for every later request', async () => {
      const serverKey = 'server-big.dat'
      const { signRequest, registerHandlers } = createMultipartMocks({
        key: serverKey,
      })
      registerHandlers()
      // Mints the key on create, then only signs for that key.
      signRequest.mockImplementation((req: any) => {
        const isCreate = req.method === 'POST' && !req.uploadId
        if (!isCreate && req.key !== serverKey) {
          throw new Error(`unexpected key: ${req.key}`)
        }
        const params = new URLSearchParams({ method: req.method })
        if (req.uploadId) params.set('uploadId', req.uploadId)
        if (req.partNumber != null)
          params.set('partNumber', String(req.partNumber))
        return {
          url: `${bucketUrl}/${serverKey}?${params}`,
          ...(isCreate ? { key: serverKey } : {}),
        }
      })

      using core = new Core().use(AwsS3, {
        s3Endpoint: bucketUrl,
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: true,
        generateObjectKey: () => 'client-big.dat',
      })
      core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })

      const onSuccess = vi.fn()
      core.on('upload-success', onSuccess)
      await core.upload()

      expect(onSuccess).toHaveBeenCalledTimes(1)
      expect(onSuccess.mock.calls[0][1].body.key).toBe(serverKey)
      const keys = signRequest.mock.calls.map((c: any) => c[0].key)
      expect(keys[0]).toBe('client-big.dat')
      expect(keys.length).toBeGreaterThan(1)
      expect(keys.slice(1).every((k: string) => k === serverKey)).toBe(true)
    })

    test('multipart: persists the key returned on create in s3Multipart', async () => {
      const serverKey = 'server-big.dat'
      const { signRequest, registerHandlers } = createMultipartMocks({
        key: serverKey,
      })
      registerHandlers({ hangNonCreate: true })
      signRequest.mockImplementation((req: any) => {
        const params = new URLSearchParams({ method: req.method })
        if (req.uploadId) params.set('uploadId', req.uploadId)
        return {
          url: `${bucketUrl}/${serverKey}?${params}`,
          ...(req.uploadId ? {} : { key: serverKey }),
        }
      })

      using core = new Core().use(AwsS3, {
        s3Endpoint: bucketUrl,
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: true,
        generateObjectKey: () => 'client-big.dat',
      })
      const fileId = core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })

      const uploadPromise = core.upload()
      await vi.waitFor(
        () => expect(core.getFile(fileId).s3Multipart?.key).toBe(serverKey),
        { timeout: 10_000 },
      )

      core.cancelAll()
      await uploadPromise
    })

    test('multipart: a signer that only returns url keeps getting the client key', async () => {
      // Prefixes on every request. Works today because the client key is
      // re-sent each time, so the plugin must not adopt S3's echoed <Key>.
      const { signRequest, registerHandlers } = createMultipartMocks({
        key: 'dir-client-big.dat',
      })
      registerHandlers()
      signRequest.mockImplementation((req: any) => {
        const params = new URLSearchParams({ method: req.method })
        if (req.uploadId) params.set('uploadId', req.uploadId)
        if (req.partNumber != null)
          params.set('partNumber', String(req.partNumber))
        return { url: `${bucketUrl}/dir-${req.key}?${params}` }
      })

      using core = new Core().use(AwsS3, {
        s3Endpoint: bucketUrl,
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: true,
        generateObjectKey: () => 'client-big.dat',
      })
      core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })
      const onSuccess = vi.fn()
      core.on('upload-success', onSuccess)
      await core.upload()

      const keys = signRequest.mock.calls.map((c: any) => c[0].key)
      expect(keys.length).toBeGreaterThan(1)
      expect(keys.every((k: string) => k === 'client-big.dat')).toBe(true)

      // Every request was signed for the client key, but the reported key comes
      // from the <Key> S3 echoes on complete, so it is the server's.
      expect(onSuccess.mock.calls[0][1].body.key).toBe('dir-client-big.dat')
    })

    test('single-part: a signer that only returns url reports the client key', async () => {
      // The counterpart to the multipart case above, with the same signer.
      // A plain PUT echoes no key back, so there is nothing to correct the
      // client key with: `upload-success` reports the key Uppy proposed, not
      // the one the object is stored under. Returning `key` from the signer is
      // the only way to make both paths agree.
      const { signRequest, registerHandlers } = createMultipartMocks()
      registerHandlers()
      signRequest.mockImplementation((req: any) => ({
        url: `${bucketUrl}/dir-${req.key}?method=${req.method}`,
      }))

      using core = new Core().use(AwsS3, {
        s3Endpoint: bucketUrl,
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: false,
        generateObjectKey: () => 'client-photo.jpg',
      })
      core.addFile({
        source: 'test',
        name: 'photo.jpg',
        type: 'image/jpeg',
        data: new File([new Uint8Array(KB)], 'photo.jpg'),
      })

      const onSuccess = vi.fn()
      core.on('upload-success', onSuccess)
      await core.upload()

      const response = onSuccess.mock.calls[0][1]
      expect(response.body.key).toBe('client-photo.jpg')
      // The object really went to `dir-client-photo.jpg`, as the URL shows.
      expect(response.uploadURL).toBe(`${bucketUrl}/dir-client-photo.jpg`)
    })

    test.for(['', '   '])(
      'ignores a blank key from the signer (%j)',
      async (key) => {
        const { signRequest, registerHandlers } = createMultipartMocks()
        registerHandlers()
        signRequest.mockImplementation(async (req: any) => ({
          url: `${bucketUrl}/${req.key}?method=${req.method}`,
          key,
        }))

        using core = new Core().use(AwsS3, {
          s3Endpoint: bucketUrl,
          region: 'us-east-1',
          signRequest,
          shouldUseMultipart: false,
          generateObjectKey: () => 'client-photo.jpg',
        })
        core.addFile({
          source: 'test',
          name: 'photo.jpg',
          type: 'image/jpeg',
          data: new File([new Uint8Array(KB)], 'photo.jpg'),
        })

        const onSuccess = vi.fn()
        core.on('upload-success', onSuccess)
        await core.upload()

        expect(onSuccess.mock.calls[0][1].body.key).toBe('client-photo.jpg')
      },
    )
  })

  describe('signed headers (#6548)', () => {
    test('sends the headers returned by the signer', async () => {
      let seen: Headers | undefined
      network.use(
        http.put(s3Url, ({ request }) => {
          seen = request.headers
          return new HttpResponse('', {
            status: 200,
            headers: { ETag: '"etag-1"' },
          })
        }),
      )

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://test-bucket.s3.us-east-1.amazonaws.com',
        region: 'us-east-1',
        signRequest: async (req) => ({
          url: `https://test-bucket.s3.us-east-1.amazonaws.com/${req.key}`,
          headers: {
            'Content-Disposition': 'inline; filename="a.pdf"',
            // lowercase on purpose: it must replace the built-in header, not
            // be appended to it
            'content-type': 'application/pdf',
          },
        }),
        shouldUseMultipart: false,
      })
      core.addFile({
        source: 'test',
        name: 'a.pdf',
        type: 'text/plain',
        data: new File([new Uint8Array(KB)], 'a.pdf'),
      })

      const onSuccess = vi.fn()
      core.on('upload-success', onSuccess)
      await core.upload()

      expect(onSuccess).toHaveBeenCalledTimes(1)
      expect(seen?.get('content-disposition')).toBe('inline; filename="a.pdf"')
      expect(seen?.get('content-type')).toBe('application/pdf')
    })

    test('falls back to the file type when the signer sends no headers', async () => {
      let seen: Headers | undefined
      network.use(
        http.put(s3Url, ({ request }) => {
          seen = request.headers
          return new HttpResponse('', {
            status: 200,
            headers: { ETag: '"etag-1"' },
          })
        }),
      )

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://test-bucket.s3.us-east-1.amazonaws.com',
        region: 'us-east-1',
        signRequest: async (req) => ({
          url: `https://test-bucket.s3.us-east-1.amazonaws.com/${req.key}`,
        }),
        shouldUseMultipart: false,
      })
      core.addFile({
        source: 'test',
        name: 'a.pdf',
        type: 'text/plain',
        data: new File([new Uint8Array(KB)], 'a.pdf'),
      })

      const onSuccess = vi.fn()
      core.on('upload-success', onSuccess)
      await core.upload()

      expect(onSuccess).toHaveBeenCalledTimes(1)
      expect(seen?.get('content-type')).toBe('text/plain')
    })
  })

  describe('POST policy (#6536)', () => {
    test('uploads with a multipart/form-data POST when the signer returns fields', async () => {
      const rawKey = 'uploads/a b#1/../ü.jpg'
      const seen: {
        method: string
        contentType: string
        extra: string | null
        entries: string[]
      }[] = []
      network.use(
        http.post('https://bucket.test/', async ({ request }) => {
          const form = await request.formData()
          seen.push({
            method: request.method,
            contentType: request.headers.get('content-type') ?? '',
            extra: request.headers.get('x-extra'),
            entries: [...form.keys()],
          })
          return new HttpResponse('', {
            status: 204,
            headers: { ETag: '"post-etag"' },
          })
        }),
      )

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://bucket.test',
        region: 'us-east-1',
        signRequest: (req) => {
          // the signer needs the type to put it in the policy
          expect(req).toMatchObject({
            method: 'PUT',
            contentType: 'image/jpeg',
          })
          return {
            url: 'https://bucket.test/',
            fields: { key: rawKey, policy: 'p', 'x-amz-signature': 's' },
            // Content-Type is dropped on the POST path (it would replace the
            // form boundary); any other header still goes out.
            headers: { 'Content-Type': 'image/jpeg', 'X-Extra': 'yes' },
          }
        },
        shouldUseMultipart: false,
      })
      core.addFile({
        source: 'test',
        name: 'photo.jpg',
        type: 'image/jpeg',
        data: new File([new Uint8Array(KB)], 'photo.jpg'),
      })

      const onSuccess = vi.fn()
      core.on('upload-success', onSuccess)
      await core.upload()

      expect(seen).toHaveLength(1)
      expect(seen[0].method).toBe('POST')
      expect(seen[0].contentType).toMatch(/^multipart\/form-data; boundary=/)
      expect(seen[0].extra).toBe('yes')
      expect(seen[0].entries).toContain('policy')
      expect(seen[0].entries.at(-1)).toBe('file')

      expect(onSuccess).toHaveBeenCalledTimes(1)
      const response = onSuccess.mock.calls[0][1]
      expect(response.body.key).toBe(rawKey)
      expect(response.uploadURL).toBe(
        'https://bucket.test/uploads/a%20b%231/../%C3%BC.jpg',
      )
    })

    test('keeps a leading slash from fields.key in the location', async () => {
      network.use(
        http.post(
          'https://bucket.test/',
          () => new HttpResponse('', { status: 204 }),
        ),
      )
      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://bucket.test',
        region: 'us-east-1',
        signRequest: async () => ({
          url: 'https://bucket.test/',
          fields: { key: '/leading.txt', policy: 'p' },
        }),
        shouldUseMultipart: false,
      })
      core.addFile({
        source: 'test',
        name: 'leading.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(KB)], 'leading.txt'),
      })

      const onSuccess = vi.fn()
      core.on('upload-success', onSuccess)
      await core.upload()

      // `/leading.txt` is the object's exact key; the double slash is real.
      expect(onSuccess.mock.calls[0][1].body.key).toBe('/leading.txt')
      expect(onSuccess.mock.calls[0][1].uploadURL).toBe(
        'https://bucket.test//leading.txt',
      )
    })

    test.for([
      [{ key: '' }, 'fields.key must be a concrete object key'],
      [
        { key: 'u/\u0024{filename}' },
        'fields.key must be a concrete object key',
      ],
      [{ key: 'a', FILE: 'x' }, 'fields must not contain "file"'],
      [{ key: 'a', Success_Action_Redirect: 'x' }, 'success_action_status'],
      [{ key: 'a', redirect: 'x' }, 'success_action_status'],
    ] as const)('rejects unsafe fields %o', async ([fields, message]) => {
      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://bucket.test',
        region: 'us-east-1',
        signRequest: async () => ({ url: 'https://bucket.test/', fields }),
        shouldUseMultipart: false,
      })
      core.addFile({
        source: 'test',
        name: 'a.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(KB)], 'a.txt'),
      })

      const onError = vi.fn()
      core.on('upload-error', onError)
      await core.upload()

      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError.mock.calls[0][1]).toBeInstanceOf(TypeError)
      expect(onError.mock.calls[0][1].message).toContain(message)
    })

    test('rejects fields returned for a request other than PutObject', async () => {
      const { signRequest, operations, registerHandlers } =
        createMultipartMocks()
      registerHandlers()
      signRequest.mockImplementation(async (req: any) => ({
        url: `https://test-bucket.s3.us-east-1.amazonaws.com/${req.key}?method=${req.method}`,
        fields: { key: req.key, policy: 'p' },
      }))

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://test-bucket.s3.us-east-1.amazonaws.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: true,
      })
      core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })

      const onError = vi.fn()
      core.on('upload-error', onError)
      await core.upload()

      expect(onError).toHaveBeenCalledTimes(1)
      const error = onError.mock.calls[0][1]
      expect(error).toBeInstanceOf(TypeError)
      expect(error.message).toContain(
        'signRequest may only return fields for the PutObject request',
      )
      expect(operations).toHaveLength(0)
    })
  })

  describe('upload events', () => {
    test('emits upload-start when upload begins', async () => {
      const signRequest = vi.fn().mockRejectedValue(new Error('Test stop'))

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: false,
      })

      core.addFile({
        source: 'test',
        name: 'test.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(1024)], 'test.txt'),
      })

      const uploadStartHandler = vi.fn()
      core.on('upload-start', uploadStartHandler)

      try {
        await core.upload()
      } catch {
        // Expected
      }

      expect(uploadStartHandler).toHaveBeenCalledTimes(1)
    })

    test('emits upload-error on failure', async () => {
      const signRequest = vi.fn().mockRejectedValue(new Error('Sign failed'))

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: false,
      })

      core.addFile({
        source: 'test',
        name: 'test.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(1024)], 'test.txt'),
      })

      const uploadErrorHandler = vi.fn()
      core.on('upload-error', uploadErrorHandler)

      try {
        await core.upload()
      } catch {
        // Expected
      }

      expect(uploadErrorHandler).toHaveBeenCalledTimes(1)
    })

    test('emits upload-error when the upload fails before it starts', async () => {
      const signRequest = vi.fn()

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: false,
      })

      core.addFile({
        source: 'test',
        name: 'test.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(1024)], 'test.txt'),
      })

      const uploadErrorHandler = vi.fn()
      core.on('upload-error', uploadErrorHandler)

      // Insecure contexts (plain HTTP on a non-localhost host) have no `crypto.randomUUID`
      vi.stubGlobal('crypto', {
        getRandomValues: crypto.getRandomValues.bind(crypto),
      })
      onTestFinished(() => {
        vi.unstubAllGlobals()
      })
      const result = await core.upload()

      expect(signRequest).not.toHaveBeenCalled()
      expect(uploadErrorHandler).toHaveBeenCalledTimes(1)
      expect(uploadErrorHandler.mock.calls[0][1]).toBeInstanceOf(TypeError)
      expect(uploadErrorHandler.mock.calls[0][1].message).toMatch(/randomUUID/)
      expect(result?.successful).toHaveLength(0)
      expect(result?.failed).toHaveLength(1)
    })
  })

  describe('companionEndpoint (#6669)', () => {
    const companion = 'https://companion.example.com'
    const bucketUrl = 'https://test-bucket.s3.us-east-1.amazonaws.com'

    function createMultipartCore() {
      const core = new Core().use(AwsS3, {
        companionEndpoint: companion,
        shouldUseMultipart: true,
      })
      core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })
      return core
    }

    test('retries transient Companion failures on create, sign part and complete', async () => {
      const calls: Record<string, number> = {}
      /** Answers the first call with `status`, later ones with `body`. */
      const failFirst = (name: string, status: number, body: object) => () => {
        calls[name] = (calls[name] ?? 0) + 1
        return calls[name] === 1
          ? new HttpResponse(null, { status })
          : HttpResponse.json(body)
      }
      network.use(
        http.post(
          `${companion}/s3/multipart`,
          failFirst('create', 503, { uploadId: 'up-1', key: 'big.dat' }),
        ),
        http.get(
          `${companion}/s3/multipart/up-1/:partNumber`,
          failFirst('sign', 502, { url: `${bucketUrl}/big.dat` }),
        ),
        http.post(
          `${companion}/s3/multipart/up-1/complete`,
          failFirst('complete', 429, {
            location: `${bucketUrl}/big.dat`,
            key: 'big.dat',
          }),
        ),
        http.put(
          `${bucketUrl}/big.dat`,
          () => new HttpResponse('', { headers: { ETag: '"etag-1"' } }),
        ),
      )

      using core = createMultipartCore()
      const onSuccess = vi.fn()
      core.on('upload-success', onSuccess)
      await core.upload()

      expect(onSuccess).toHaveBeenCalledTimes(1)
      // Each first call fails once; signing covers two 5 MB+ parts.
      expect(calls).toEqual({ create: 2, sign: 3, complete: 2 })
    })

    test('does not retry Companion client errors', async () => {
      const create = vi.fn(() => new HttpResponse(null, { status: 400 }))
      network.use(http.post(`${companion}/s3/multipart`, create))

      using core = createMultipartCore()
      const onError = vi.fn()
      core.on('upload-error', onError)
      await core.upload()

      expect(onError).toHaveBeenCalledTimes(1)
      const error = onError.mock.calls[0][1]
      expect(error.message).toBe('Companion request failed with status 400')
      expect(error.request.status).toBe(400)
      expect(create).toHaveBeenCalledTimes(1)
    })
  })

  describe('dropped connections and expired signatures (#7172)', () => {
    const companion = 'https://companion.example.com'
    const bucketUrl = 'https://test-bucket.s3.us-east-1.amazonaws.com'
    const s3Error = (code: string, message: string) =>
      new HttpResponse(
        `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`,
        { status: 403, headers: { 'Content-Type': 'application/xml' } },
      )
    const expired = () => s3Error('AccessDenied', 'Request has expired')
    const stored = () => new HttpResponse('', { headers: { ETag: '"etag-1"' } })

    /** Fakes the browser's connection state. */
    function fakeConnection() {
      const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
      onTestFinished(() => onLine.mockRestore())
      return {
        drop: () => onLine.mockReturnValue(false),
        restore: () => {
          onLine.mockReturnValue(true)
          window.dispatchEvent(new Event('online'))
        },
        /**
         * Reconnects as soon as the client waits for it. Core listens too, so
         * call this after creating it.
         */
        restoreOnWait() {
          const listen = window.addEventListener.bind(window)
          const spy = vi
            .spyOn(window, 'addEventListener')
            .mockImplementation(
              (type: string, listener: any, options?: any) => {
                listen(type, listener, options)
                if (type === 'online') setTimeout(this.restore)
              },
            )
          onTestFinished(() => spy.mockRestore())
        },
      }
    }

    /**
     * Companion in front of a bucket. Every signed URL has its own `sig`.
     * `put` answers part uploads; `attempt` counts from 1 for each part.
     */
    function mockCompanion(put: (part: string, attempt: number) => Response) {
      const signed: string[] = []
      const sent: { part: string; sig: string }[] = []
      const complete = vi.fn(() =>
        HttpResponse.json({ location: `${bucketUrl}/big.dat`, key: 'big.dat' }),
      )
      const abort = vi.fn(() => HttpResponse.json({}))
      network.use(
        http.post(`${companion}/s3/multipart`, () =>
          HttpResponse.json({ uploadId: 'up-1', key: 'big.dat' }),
        ),
        http.get(`${companion}/s3/multipart/up-1`, () => HttpResponse.json([])),
        http.get(`${companion}/s3/multipart/up-1/:part`, ({ params }) => {
          const part = String(params.part)
          signed.push(part)
          return HttpResponse.json({
            url: `${bucketUrl}/big.dat?part=${part}&sig=${signed.length}`,
          })
        }),
        http.post(`${companion}/s3/multipart/up-1/complete`, complete),
        http.delete(`${companion}/s3/multipart/up-1`, abort),
        http.put(`${bucketUrl}/big.dat`, ({ request }) => {
          const { searchParams } = new URL(request.url)
          const part = searchParams.get('part')!
          sent.push({ part, sig: searchParams.get('sig')! })
          return put(part, sent.filter((s) => s.part === part).length)
        }),
      )
      return { signed, sent, complete, abort }
    }

    /** A 6 MB file: part 1 is 5 MB, part 2 is 1 MB. */
    function createCore({
      signing = { companionEndpoint: companion },
      shouldUseMultipart = true,
    }: {
      signing?:
        | { companionEndpoint: string }
        | { signRequest: (request: any) => Promise<{ url: string }> }
      shouldUseMultipart?: boolean
    } = {}) {
      const core = new Core().use(AwsS3, { ...signing, shouldUseMultipart })
      const fileId = core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })
      const onError = vi.fn()
      core.on('upload-error', onError)
      return { core, fileId, onError }
    }

    /** Long enough for a wrong resend or error to show up. */
    const settle = () => new Promise((resolve) => setTimeout(resolve, 300))

    test('sends a part again once the connection is back', async () => {
      const connection = fakeConnection()
      const { sent, complete } = mockCompanion((part, attempt) => {
        if (part !== '1' || attempt > 1) return stored()
        connection.drop()
        return HttpResponse.error()
      })
      const { core, onError } = createCore()
      const progress: number[] = []
      core.on('upload-progress', (_file, { bytesUploaded }) => {
        progress.push(Number(bytesUploaded))
      })

      const upload = core.upload()
      const part1 = () => sent.filter((s) => s.part === '1')
      await vi.waitFor(() => expect(part1()).toHaveLength(1))
      await settle()
      expect(part1()).toHaveLength(1)
      expect(onError).not.toHaveBeenCalled()

      connection.restore()
      const result = await upload
      expect(result?.successful).toHaveLength(1)
      expect(onError).not.toHaveBeenCalled()
      expect(part1()).toHaveLength(2)
      // The first URL may have expired while offline.
      expect(part1()[0].sig).not.toBe(part1()[1].sig)
      expect(complete).toHaveBeenCalledTimes(1)
      expect(Math.max(...progress)).toBe(6 * MB)
    })

    test('gives up on a request cut off by every reconnect', async () => {
      const connection = fakeConnection()
      const { core, onError } = createCore({
        signing: { signRequest: async () => ({ url: `${bucketUrl}/big.dat` }) },
        shouldUseMultipart: false,
      })
      connection.restoreOnWait()
      const put = vi.fn(() => {
        connection.drop()
        return HttpResponse.error()
      })
      network.use(http.put(`${bucketUrl}/big.dat`, put))

      await core.upload()
      expect(onError).toHaveBeenCalledTimes(1)
      expect(put).toHaveBeenCalledTimes(11)
    })

    test('gives up on a Companion signer cut off by every reconnect', async () => {
      const connection = fakeConnection()
      const { core, onError } = createCore({ shouldUseMultipart: false })
      connection.restoreOnWait()
      const params = vi.fn(() => {
        connection.drop()
        return HttpResponse.error()
      })
      network.use(http.get(`${companion}/s3/params`, params))

      await core.upload()
      expect(onError).toHaveBeenCalledTimes(1)
      expect(params).toHaveBeenCalledTimes(11)
    })

    test('cancelling while offline sends nothing more but the abort', async () => {
      const connection = fakeConnection()
      const { sent, complete, abort } = mockCompanion(() => {
        connection.drop()
        return HttpResponse.error()
      })
      const { core, onError } = createCore()

      const upload = core.upload()
      await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0))
      await settle()
      const sentBefore = sent.length
      core.cancelAll()
      await upload
      expect(abort).not.toHaveBeenCalled()

      connection.restore()
      await vi.waitFor(() => expect(abort).toHaveBeenCalledTimes(1))
      await settle()
      expect(sent).toHaveLength(sentBefore)
      expect(complete).not.toHaveBeenCalled()
      expect(onError).not.toHaveBeenCalled()
    })

    test('pausing while offline holds the upload until it is resumed', async () => {
      const connection = fakeConnection()
      let cutOff = true
      const { sent } = mockCompanion(() => {
        if (!cutOff) return stored()
        connection.drop()
        return HttpResponse.error()
      })
      const { core, fileId, onError } = createCore()

      const upload = core.upload()
      await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0))
      await settle()
      const sentBefore = sent.length
      core.pauseResume(fileId)
      cutOff = false
      connection.restore()
      await settle()
      expect(sent).toHaveLength(sentBefore)

      core.pauseResume(fileId)
      const result = await upload
      expect(result?.successful).toHaveLength(1)
      expect(onError).not.toHaveBeenCalled()
    })

    test('gets a new URL for a part whose URL expired', async () => {
      const { signed, sent } = mockCompanion((_part, attempt) =>
        attempt === 1 ? expired() : stored(),
      )
      const { core, onError } = createCore()

      const result = await core.upload()
      expect(onError).not.toHaveBeenCalled()
      expect(result?.successful).toHaveLength(1)
      expect([...signed].sort()).toEqual(['1', '1', '2', '2'])
      // No URL was used twice.
      expect(new Set(sent.map((s) => s.sig)).size).toBe(4)
    })

    test('signs a part only once more when new URLs are expired too', async () => {
      const { signed, sent } = mockCompanion((part) =>
        part === '1' ? expired() : stored(),
      )
      const { core, onError } = createCore()

      await core.upload()
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError.mock.calls[0][1].message).toBe(
        'S3 returned 403 – AccessDenied',
      )
      expect(signed.filter((part) => part === '1')).toHaveLength(2)
      expect(sent.filter((s) => s.part === '1')).toHaveLength(2)
    })

    test('fails at once with the S3 error on a permission 403', async () => {
      const { signed, sent } = mockCompanion((part) =>
        part === '1' ? s3Error('AccessDenied', 'Access Denied') : stored(),
      )
      const { core, onError } = createCore()

      await core.upload()
      expect(onError).toHaveBeenCalledTimes(1)
      const error = onError.mock.calls[0][1]
      expect(error.message).toBe('S3 returned 403 – AccessDenied')
      expect(error.request.status).toBe(403)
      expect(signed.filter((part) => part === '1')).toHaveLength(1)
      expect(sent.filter((s) => s.part === '1')).toHaveLength(1)
    })

    test('gets a new policy for a single-part Companion upload', async () => {
      let signatures = 0
      network.use(
        http.get(`${companion}/s3/params`, () => {
          signatures++
          return HttpResponse.json({
            url: bucketUrl,
            fields: { key: `big-${signatures}.dat` },
          })
        }),
        http.post(`${bucketUrl}/`, () =>
          signatures === 1
            ? s3Error(
                'AccessDenied',
                'Invalid according to Policy: Policy expired.',
              )
            : new HttpResponse('', { status: 201 }),
        ),
      )
      const { core } = createCore({ shouldUseMultipart: false })

      const result = await core.upload()
      expect(signatures).toBe(2)
      expect(result?.successful?.[0].response?.body?.key).toBe('big-2.dat')
    })

    test('sends a single-part Companion upload to the same key after a drop', async () => {
      const connection = fakeConnection()
      let signatures = 0
      const post = vi.fn(() => {
        if (post.mock.calls.length > 1) {
          return new HttpResponse('', { status: 201 })
        }
        connection.drop()
        return HttpResponse.error()
      })
      network.use(
        http.get(`${companion}/s3/params`, () => {
          signatures++
          return HttpResponse.json({
            url: bucketUrl,
            fields: { key: `big-${signatures}.dat` },
          })
        }),
        http.post(`${bucketUrl}/`, post),
      )
      const { core } = createCore({ shouldUseMultipart: false })
      connection.restoreOnWait()

      const result = await core.upload()
      expect(post).toHaveBeenCalledTimes(2)
      // S3 may have stored the first one, so a new key could leave a copy.
      expect(result?.successful?.[0].response?.body?.key).toBe('big-1.dat')
      expect(signatures).toBe(1)
    })

    test('gets a new URL when only the header says the token expired', async () => {
      const { signed } = mockCompanion((_part, attempt) =>
        attempt === 1
          ? new HttpResponse('', {
              status: 400,
              headers: { 'x-amz-error-code': 'ExpiredToken' },
            })
          : stored(),
      )
      const { core, onError } = createCore()

      await core.upload()
      expect(onError).not.toHaveBeenCalled()
      expect([...signed].sort()).toEqual(['1', '1', '2', '2'])
    })

    test('does not sign again when something else expired', async () => {
      const { signed } = mockCompanion((part) =>
        part === '1'
          ? s3Error('AccessDenied', 'The account subscription expired')
          : stored(),
      )
      const { core, onError } = createCore()

      await core.upload()
      expect(onError).toHaveBeenCalledTimes(1)
      expect(signed.filter((part) => part === '1')).toHaveLength(1)
    })

    /**
     * Signs each part once, then fails with `error`. The first request for
     * part 1 is cut off.
     */
    function mockSignerThatFailsLater(error: Error) {
      const connection = fakeConnection()
      const xml = (body: string) =>
        new HttpResponse(body, { headers: { 'Content-Type': 'text/xml' } })
      const sent: string[] = []
      network.use(
        http.post(`${bucketUrl}/big.dat`, ({ request }) =>
          new URL(request.url).searchParams.has('complete')
            ? xml(
                `<CompleteMultipartUploadResult><Location>${bucketUrl}/big.dat</Location><Key>big.dat</Key><ETag>"etag"</ETag></CompleteMultipartUploadResult>`,
              )
            : xml(
                '<InitiateMultipartUploadResult><UploadId>up-1</UploadId></InitiateMultipartUploadResult>',
              ),
        ),
        http.delete(`${bucketUrl}/big.dat`, () => new HttpResponse('')),
        http.put(`${bucketUrl}/big.dat`, ({ request }) => {
          const part = new URL(request.url).searchParams.get('part')!
          sent.push(part)
          if (part !== '1' || sent.filter((p) => p === '1').length > 1) {
            return stored()
          }
          connection.drop()
          return HttpResponse.error()
        }),
      )
      const signedParts = new Set<number>()
      const signRequest = (request: any) => {
        const { method, partNumber, uploadId } = request
        if (partNumber == null) {
          const query = method === 'POST' && uploadId ? '?complete' : ''
          return Promise.resolve({ url: `${bucketUrl}/big.dat${query}` })
        }
        if (signedParts.has(partNumber)) return Promise.reject(error)
        signedParts.add(partNumber)
        return Promise.resolve({
          url: `${bucketUrl}/big.dat?part=${partNumber}`,
        })
      }
      const { core, onError } = createCore({ signing: { signRequest } })
      connection.restoreOnWait()
      return { core, onError, sent }
    }

    test('signRequest: a refusal after a reconnect fails the upload', async () => {
      const { core, onError, sent } = mockSignerThatFailsLater(
        new Error('Not allowed'),
      )

      await core.upload()
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError.mock.calls[0][1].message).toBe('Not allowed')
      expect(sent.filter((part) => part === '1')).toHaveLength(1)
    })

    test('signRequest: uses the previous URL if signing fails after a reconnect', async () => {
      const { core, onError, sent } = mockSignerThatFailsLater(
        new TypeError('Failed to fetch'),
      )

      expect((await core.upload())?.successful).toHaveLength(1)
      expect(onError).not.toHaveBeenCalled()
      expect(sent.filter((part) => part === '1')).toHaveLength(2)
    })

    test('signRequest: sends a single request to the same key after a drop', async () => {
      const connection = fakeConnection()
      const keys: string[] = []
      network.use(
        http.put(`${bucketUrl}/:key`, ({ params }) => {
          keys.push(String(params.key))
          if (keys.length > 1) return stored()
          connection.drop()
          return HttpResponse.error()
        }),
      )
      let signatures = 0
      const { core } = createCore({
        signing: {
          signRequest: async () => ({
            url: `${bucketUrl}/big-${++signatures}.dat`,
          }),
        },
        shouldUseMultipart: false,
      })
      connection.restoreOnWait()

      expect((await core.upload())?.successful).toHaveLength(1)
      expect(keys).toEqual(['big-1.dat', 'big-1.dat'])
    })

    test('signRequest: a signer cut off by a drop runs again once back', async () => {
      const connection = fakeConnection()
      network.use(http.put(`${bucketUrl}/big.dat`, stored))
      const signRequest = vi
        .fn(() => Promise.resolve({ url: `${bucketUrl}/big.dat` }))
        .mockImplementationOnce(() => {
          connection.drop()
          return Promise.reject(new TypeError('Failed to fetch'))
        })
      const { core, onError } = createCore({
        signing: { signRequest },
        shouldUseMultipart: false,
      })

      const upload = core.upload()
      await vi.waitFor(() => expect(signRequest).toHaveBeenCalledTimes(1))
      await settle()
      expect(signRequest).toHaveBeenCalledTimes(1)
      expect(onError).not.toHaveBeenCalled()

      connection.restore()
      expect((await upload)?.successful).toHaveLength(1)
      expect(signRequest).toHaveBeenCalledTimes(2)
    })

    test('signRequest: survives two drops with an expired URL in between', async () => {
      const connection = fakeConnection()
      const cutOff = () => {
        connection.drop()
        return HttpResponse.error()
      }
      const responses = [cutOff, expired, cutOff, stored]
      const put = vi.fn(() => responses.shift()!())
      network.use(http.put(`${bucketUrl}/big.dat`, put))
      const signRequest = vi.fn(async () => ({ url: `${bucketUrl}/big.dat` }))
      const { core, onError } = createCore({
        signing: { signRequest },
        shouldUseMultipart: false,
      })

      const upload = core.upload()
      await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(1))
      await settle()
      expect(put).toHaveBeenCalledTimes(1)
      connection.restore()
      await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(3))
      await settle()
      expect(put).toHaveBeenCalledTimes(3)
      connection.restore()

      const result = await upload
      expect(onError).not.toHaveBeenCalled()
      expect(result?.successful).toHaveLength(1)
      expect(put).toHaveBeenCalledTimes(4)
      // Only the expired URL is replaced.
      expect(signRequest).toHaveBeenCalledTimes(2)
    })
  })

  describe('abort', () => {
    test('aborts when file is removed', async () => {
      const signRequest = vi
        .fn()
        .mockImplementation(
          () => new Promise((resolve) => setTimeout(resolve, 100)),
        )

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: false,
      })

      core.addFile({
        source: 'test',
        name: 'test.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(1024)], 'test.txt'),
      })

      const fileId = Object.keys(core.getState().files)[0]
      const uploadPromise = core.upload()
      setTimeout(() => core.removeFile(fileId), 10)

      const result = await uploadPromise
      // When a file is removed mid-upload, it should not appear in successful uploads
      expect(result).toBeDefined()
      expect(result?.successful).toHaveLength(0)
    })

    test('skips a file removed by an upload-start listener', async () => {
      const { signRequest, registerHandlers } = createMultipartMocks()
      registerHandlers()

      const core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: false,
      })
      const fileId = core.addFile({
        source: 'test',
        name: 'test.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(KB)], 'test.txt'),
      })
      core.on('upload-start', () => core.removeFile(fileId))

      const result = await core.upload()
      expect(result?.successful).toHaveLength(0)
      expect(signRequest).not.toHaveBeenCalled()
    })

    test('uses file changes made by an upload-start listener', async () => {
      const { signRequest, registerHandlers } = createMultipartMocks()
      registerHandlers()

      const core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: false,
        generateObjectKey: (file) =>
          `${String(file.meta['folder'] ?? 'none')}-${file.name}`,
      })
      core.addFile({
        source: 'test',
        name: 'photo.jpg',
        type: 'image/jpeg',
        data: new File([new Uint8Array(KB)], 'photo.jpg'),
      })
      core.on('upload-start', (files) => {
        for (const file of files)
          core.setFileMeta(file.id, { folder: 'chosen' })
      })

      await core.upload()
      expect(signRequest.mock.calls[0][0].key).toBe('chosen-photo.jpg')
    })

    test('aborts when cancelAll is called', async () => {
      const signRequest = vi
        .fn()
        .mockImplementation(
          () => new Promise((resolve) => setTimeout(resolve, 100)),
        )

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: false,
      })

      core.addFile({
        source: 'test',
        name: 'test.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(1024)], 'test.txt'),
      })

      const uploadPromise = core.upload()
      setTimeout(() => core.cancelAll(), 10)

      const result = await uploadPromise
      // When cancelAll is called, no files should complete successfully
      expect(result).toBeDefined()
      expect(result?.successful).toHaveLength(0)
    })
  })

  describe('concurrency', { timeout: 15_000 }, () => {
    test('uploads parts in parallel, bounded by limit', async () => {
      const { signRequest, registerHandlers } = createMultipartMocks()
      registerHandlers()

      const held: (() => void)[] = []
      let inFlight = 0
      let peak = 0
      let completedParts: number[] = []
      network.use(
        // Records the part list sent to CompleteMultipartUpload, then falls
        // through to the handler installed above.
        http.post(s3Url, async ({ request }) => {
          if (!new URL(request.url).searchParams.has('uploadId')) return
          const body = await request.clone().text()
          completedParts = [
            ...body.matchAll(/<PartNumber>(\d+)<\/PartNumber>/g),
          ].map((m) => Number(m[1]))
        }),
        // Holds the first `limit` parts; later parts pass straight through.
        http.put(s3Url, async () => {
          inFlight += 1
          peak = Math.max(peak, inFlight)
          try {
            if (held.length < 2) {
              await new Promise<void>((resolve) => held.push(resolve))
            }
            return new HttpResponse('', {
              status: 200,
              headers: { ETag: '"etag-1"' },
            })
          } finally {
            inFlight -= 1
          }
        }),
      )

      const core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: true,
        limit: 2,
      })
      core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        // Parts are at least 5 MB: three parts, two in flight, one waiting.
        data: new File([new Uint8Array(11 * MB)], 'big.dat'),
      })

      const uploadPromise = core.upload()
      await vi.waitFor(() => expect(held).toHaveLength(2), { timeout: 10_000 })
      // Reverse so parts finish out of order.
      for (const release of held.reverse()) release()
      const result = await uploadPromise

      expect(result?.successful).toHaveLength(1)
      expect(peak).toBe(2)
      // The completion list must be ascending whatever the finish order.
      expect(completedParts).toEqual([1, 2, 3])
    })

    test('a hung signer does not pin a queue slot after cancel', async () => {
      const { signRequest, registerHandlers } = createMultipartMocks()
      registerHandlers()
      signRequest.mockImplementationOnce(() => new Promise(() => {}))

      const core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: false,
        limit: 1,
      })
      core.addFile({
        source: 'test',
        name: 'hung.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(KB)], 'hung.txt'),
      })

      const uploadPromise = core.upload()
      // Cancel only once the request is parked inside the hung signer.
      await vi.waitFor(() => expect(signRequest).toHaveBeenCalledTimes(1))
      core.cancelAll()
      await uploadPromise

      core.addFile({
        source: 'test',
        name: 'second.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(KB)], 'second.txt'),
      })
      const result = await core.upload()
      expect(result?.successful).toHaveLength(1)
    })

    test('a failed part aborts its in-flight siblings', async () => {
      const { signRequest, registerHandlers } = createMultipartMocks()
      registerHandlers()

      const held: { part: string; release: () => void }[] = []
      network.use(
        http.put(s3Url, async ({ request }) => {
          const part = new URL(request.url).searchParams.get('partNumber')!
          await new Promise<void>((release) => held.push({ part, release }))
          return part === '1'
            ? new HttpResponse('', { status: 403 })
            : new HttpResponse('', {
                status: 200,
                headers: { ETag: '"etag-1"' },
              })
        }),
      )

      const core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: true,
      })
      core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(11 * MB)], 'big.dat'),
      })

      const onError = vi.fn()
      const partUploaded = vi.fn()
      core.on('upload-error', onError)
      core.on('s3-multipart:part-uploaded', partUploaded)
      const uploadPromise = core.upload()

      // Fail part 1 only once its siblings are in flight.
      await vi.waitFor(() => expect(held).toHaveLength(3), { timeout: 10_000 })
      held.find((h) => h.part === '1')!.release()
      await uploadPromise
      expect(onError).toHaveBeenCalledTimes(1)

      // The siblings were aborted with the failed attempt, so releasing
      // their responses now must not complete any part.
      for (const { release } of held) release()
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(partUploaded).not.toHaveBeenCalled()
    })

    test('pause then immediate resume does not abort the new attempt', async () => {
      const { signRequest, operations, registerHandlers } =
        createMultipartMocks()
      registerHandlers()

      // Holds the first attempt's two parts; the pause aborts those fetches,
      // so they are never released. The resumed attempt's parts pass through.
      const held: (() => void)[] = []
      network.use(
        http.put(s3Url, async () => {
          if (held.length < 2) {
            await new Promise<void>((resolve) => held.push(resolve))
          }
          return new HttpResponse('', {
            status: 200,
            headers: { ETag: '"etag-1"' },
          })
        }),
      )

      const core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: true,
      })
      const fileId = core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })

      const uploadPromise = core.upload()
      await vi.waitFor(() => expect(held).toHaveLength(2), { timeout: 10_000 })
      core.pauseResume(fileId)
      core.pauseResume(fileId)
      const result = await uploadPromise

      expect(result?.successful).toHaveLength(1)
      expect(operations.filter((o) => o === 'createMultipart')).toHaveLength(1)
      expect(operations.filter((o) => o === 'listParts')).toHaveLength(1)
    })

    test('a retry started from an upload-error listener stays abortable', async () => {
      const { signRequest, registerHandlers } = createMultipartMocks()
      registerHandlers()
      signRequest
        .mockRejectedValueOnce(new Error('first attempt fails'))
        .mockImplementationOnce(() => new Promise(() => {}))

      const core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: false,
      })
      const fileId = core.addFile({
        source: 'test',
        name: 'test.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(KB)], 'test.txt'),
      })

      // Retry synchronously, while the failed attempt is still unwinding.
      let retry: Promise<unknown> | undefined
      core.once('upload-error', () => {
        retry = core.retryUpload(fileId)
      })
      await core.upload()
      await vi.waitFor(() => expect(signRequest).toHaveBeenCalledTimes(2))

      // The retry hangs in its signer; removing the plugin must still abort it.
      core.removePlugin(core.getPlugin('AwsS3')!)
      await expect(retry).resolves.toBeDefined()
    })

    test('removing the plugin mid-upload settles the upload as failed', async () => {
      const { signRequest, registerHandlers } = createMultipartMocks()
      registerHandlers({ hangNonCreate: true })

      const core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: false,
      })
      core.addFile({
        source: 'test',
        name: 'test.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(KB)], 'test.txt'),
      })

      const uploadPromise = core.upload()
      // Remove only once the request is in flight, so an uploader exists.
      await vi.waitFor(() => expect(signRequest).toHaveBeenCalledTimes(1))
      core.removePlugin(core.getPlugin('AwsS3')!)
      const result = await uploadPromise
      expect(result?.successful).toHaveLength(0)
      expect(result?.failed).toHaveLength(1)
    })

    test('removing the plugin mid-multipart drops the resume state it aborted', async () => {
      const { signRequest, operations, registerHandlers } =
        createMultipartMocks()
      registerHandlers({ hangNonCreate: true })

      const core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: true,
      })
      const fileId = core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })

      const uploadPromise = core.upload()
      await vi.waitFor(
        () => expect(core.getFile(fileId).s3Multipart).toBeDefined(),
        { timeout: 10_000 },
      )
      core.removePlugin(core.getPlugin('AwsS3')!)
      await uploadPromise

      // The upload is gone in S3, so a retry has to start a new one.
      expect(core.getFile(fileId).s3Multipart).toBeUndefined()
      // The abort request is sent without being awaited, and on CI it has
      // taken longer than waitFor's default 1s to reach the mock server.
      await vi.waitFor(() => expect(operations).toContain('abortMultipart'), {
        timeout: 10_000,
      })
    })

    test('a file added later does not wait behind every part of a big file', async () => {
      const { signRequest, registerHandlers } = createMultipartMocks()
      registerHandlers()
      const held: (() => void)[] = []
      const puts: string[] = []
      network.use(
        http.put(s3Url, async ({ request }) => {
          const { pathname } = new URL(request.url)
          // A part that an earlier test aborted can still arrive here. Leave
          // it to the default handler, so it is neither counted nor held.
          if (pathname !== '/big.dat' && pathname !== '/small.txt') return
          puts.push(pathname)
          // Hold the big file's first two parts.
          if (puts.length <= 2) {
            await new Promise<void>((resolve) => held.push(resolve))
          }
          return new HttpResponse('', {
            status: 200,
            headers: { ETag: '"etag-1"' },
          })
        }),
      )

      const core = new Core().use(AwsS3, {
        signRequest,
        limit: 2,
        generateObjectKey: (file) => file.name!,
        shouldUseMultipart: (file) => file.size! > MB,
      })
      core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        // Five parts: two in flight, three still to go.
        data: new File([new Uint8Array(21 * MB)], 'big.dat'),
      })
      const bigUpload = core.upload()
      await vi.waitFor(() => expect(held).toHaveLength(2), { timeout: 10_000 })

      core.addFile({
        source: 'test',
        name: 'small.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(KB)], 'small.txt'),
      })
      const started = new Promise((resolve) =>
        core.once('upload-start', resolve),
      )
      const smallUpload = core.upload()
      await started

      // The first free slot goes to the small file, not to the big file's
      // third part.
      held.shift()!()
      // On CI this request has taken longer than waitFor's default 1s to
      // reach the mock server.
      await vi.waitFor(() => expect(puts.length).toBeGreaterThanOrEqual(3), {
        timeout: 10_000,
      })
      expect(puts[2]).toBe('/small.txt')

      for (const release of held) release()
      expect((await smallUpload)?.successful).toHaveLength(1)
      expect((await bigUpload)?.successful).toHaveLength(1)
    })

    test('removing the plugin survives an upload-error listener that removes the file', async () => {
      const { signRequest, registerHandlers } = createMultipartMocks()
      registerHandlers({ hangNonCreate: true })

      const core = new Core().use(AwsS3, {
        signRequest,
        shouldUseMultipart: false,
      })
      for (const name of ['a.txt', 'b.txt']) {
        core.addFile({
          source: 'test',
          name,
          type: 'text/plain',
          data: new File([new Uint8Array(KB)], name),
        })
      }
      core.on('upload-error', (file) => core.removeFile(file!.id))

      const uploadPromise = core.upload()
      await vi.waitFor(() => expect(signRequest).toHaveBeenCalledTimes(2))
      expect(() => core.removePlugin(core.getPlugin('AwsS3')!)).not.toThrow()
      // Both uploaders were aborted, so the upload settles.
      await expect(uploadPromise).resolves.toBeDefined()
      expect(core.getFiles()).toHaveLength(0)
    })

    test('removing the plugin from an upload-success listener keeps the file successful', async () => {
      const { signRequest, registerHandlers } = createMultipartMocks()
      registerHandlers()

      const core = new Core().use(AwsS3, { signRequest })
      core.addFile({
        source: 'test',
        name: 'test.txt',
        type: 'text/plain',
        data: new File([new Uint8Array(KB)], 'test.txt'),
      })
      core.once('upload-success', () =>
        core.removePlugin(core.getPlugin('AwsS3')!),
      )

      const result = await core.upload()
      expect(result?.successful).toHaveLength(1)
      expect(result?.failed).toHaveLength(0)
    })
  })

  describe('Golden Retriever resume state (s3Multipart)', () => {
    test('persists s3Multipart on file state after creating multipart upload', async () => {
      const { signRequest, uploadId, registerHandlers } = createMultipartMocks()
      // After createMultipart succeeds, hang on subsequent requests so we can inspect state
      registerHandlers({ hangNonCreate: true })

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: true,
      })

      const fileId = core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })

      const uploadPromise = core.upload()

      // Wait for createMultipart to complete and state to be persisted
      await vi.waitFor(
        () => expect(core.getFile(fileId).s3Multipart).toBeDefined(),
        { timeout: 10_000 },
      )

      expect(core.getFile(fileId).s3Multipart?.uploadId).toBe(uploadId)

      // Clean up
      core.cancelAll()
      await uploadPromise
    })

    test('aborts the multipart upload in S3 when cancelled via cancelAll', async () => {
      const { signRequest, operations, registerHandlers } =
        createMultipartMocks({
          uploadId: 'cancel-test-id',
          key: 'cancel-key',
        })
      registerHandlers({ hangNonCreate: true })

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: true,
      })

      const fileId = core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })

      const uploadPromise = core.upload()

      // Wait for createMultipart to persist state, then cancel
      await vi.waitFor(
        () => expect(core.getFile(fileId).s3Multipart).toBeDefined(),
        { timeout: 10_000 },
      )
      core.cancelAll()
      await uploadPromise

      // cancelAll removes the file; the multipart upload must be aborted in S3
      // so a dead uploadId is not left behind.
      expect(core.getFile(fileId)).toBeUndefined()
      await vi.waitFor(() => expect(operations).toContain('abortMultipart'), {
        timeout: 10_000,
      })
    })

    test('uses persisted s3Multipart key for resume (listParts, not createMultipart)', async () => {
      const persistedKey = 'persisted-object-key'
      const persistedUploadId = 'persisted-upload-id'
      const { signRequest, operations, registerHandlers } =
        createMultipartMocks({
          uploadId: persistedUploadId,
          key: persistedKey,
        })
      registerHandlers()

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://companion.example.com',
        region: 'us-east-1',
        signRequest,
        shouldUseMultipart: false, // Would normally be simple upload
      })

      const fileId = core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })

      // Simulate Golden Retriever restoring s3Multipart state
      core.setFileState(fileId, {
        s3Multipart: { uploadId: persistedUploadId, key: persistedKey },
      })

      await core.upload()

      // Should have resumed (listParts) instead of creating a new multipart upload
      expect(operations).toContain('listParts')
      expect(operations).not.toContain('createMultipart')

      // The signRequest calls should use the persisted key, not a generated one
      const signedKeys = signRequest.mock.calls.map((call: any) => call[0].key)
      expect(signedKeys.every((k: string) => k === persistedKey)).toBe(true)
    })

    test('restarts multipart upload when listParts returns 404 NoSuchUpload (signRequest)', async () => {
      const staleUploadId = 'stale-upload-id'
      const freshUploadId = 'fresh-upload-id'
      const staleKey = 'stale-key'
      const freshKey = 'fresh-key'
      const operations: string[] = []

      const signRequest = vi.fn().mockImplementation((req: any) => {
        const params = new URLSearchParams()
        if (req.uploadId) params.set('uploadId', req.uploadId)
        if (req.partNumber != null)
          params.set('partNumber', String(req.partNumber))
        return {
          url: `https://test-bucket.s3.us-east-1.amazonaws.com/${req.key}?${params}`,
        }
      })

      network.use(
        http.get(s3Url, () => {
          operations.push('listParts')
          return new HttpResponse(
            `<?xml version="1.0" encoding="UTF-8"?>
             <Error>
               <Code>NoSuchUpload</Code>
               <Message>The specified upload does not exist.</Message>
             </Error>`,
            {
              status: 404,
              headers: { 'Content-Type': 'application/xml; charset=utf-8' },
            },
          )
        }),
        http.post(s3Url, ({ request }) => {
          const hasUploadId = new URL(request.url).searchParams.has('uploadId')
          if (!hasUploadId) {
            operations.push('createMultipart')
            return new HttpResponse(
              s3Responses.createMultipart(freshUploadId, freshKey),
              { status: 200, headers: { 'Content-Type': 'application/xml' } },
            )
          }
          operations.push('completeMultipart')
          return new HttpResponse(
            s3Responses.completeMultipart(
              `https://test-bucket.s3.us-east-1.amazonaws.com/${freshKey}`,
              freshKey,
            ),
            { status: 200, headers: { 'Content-Type': 'application/xml' } },
          )
        }),
        http.put(s3Url, () => {
          operations.push('uploadPart')
          return new HttpResponse('', {
            status: 200,
            headers: { ETag: '"etag-fresh-1"' },
          })
        }),
      )

      using core = new Core().use(AwsS3, {
        signRequest,
        shouldUseMultipart: true,
        generateObjectKey: () => freshKey,
      })

      const fileId = core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })

      core.setFileState(fileId, {
        s3Multipart: { uploadId: staleUploadId, key: staleKey },
      })

      const result = await core.upload()

      expect(result?.failed).toHaveLength(0)
      expect(result?.successful).toHaveLength(1)
      expect(operations).toEqual([
        'listParts',
        'createMultipart',
        'uploadPart',
        'uploadPart',
        'completeMultipart',
      ])
      expect(core.getFile(fileId).s3Multipart).toBeUndefined()
    })

    test('restarts multipart upload when Companion returns 404 NoSuchUpload', async () => {
      const companion = 'https://companion.example.com'
      const operations: string[] = []

      network.use(
        http.get(`${companion}/s3/multipart/:uploadId`, () => {
          operations.push('listParts')
          return HttpResponse.json(
            {
              error: 'The specified multipart upload does not exist.',
              code: 'NoSuchUpload',
            },
            { status: 404 },
          )
        }),
        http.post(`${companion}/s3/multipart`, () => {
          operations.push('createMultipart')
          return HttpResponse.json({
            uploadId: 'fresh-companion-upload',
            key: 'fresh-companion-key',
          })
        }),
        http.get(
          `${companion}/s3/multipart/:uploadId/:partNumber`,
          ({ params }) => {
            operations.push(`signPart:${params.partNumber}`)
            return HttpResponse.json({
              url: `https://test-bucket.s3.us-east-1.amazonaws.com/fresh-companion-key?partNumber=${params.partNumber}`,
            })
          },
        ),
        http.put(s3Url, () => {
          operations.push('uploadPart')
          return new HttpResponse('', {
            status: 200,
            headers: { ETag: '"etag-c1"' },
          })
        }),
        http.post(`${companion}/s3/multipart/:uploadId/complete`, () => {
          operations.push('completeMultipart')
          return HttpResponse.json({
            location:
              'https://test-bucket.s3.us-east-1.amazonaws.com/fresh-companion-key',
            key: 'fresh-companion-key',
            bucket: 'test-bucket',
          })
        }),
      )

      using core = new Core().use(AwsS3, {
        companionEndpoint: companion,
        shouldUseMultipart: true,
      })

      const fileId = core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })

      core.setFileState(fileId, {
        s3Multipart: {
          uploadId: 'stale-companion-upload',
          key: 'stale-companion-key',
        },
      })

      const result = await core.upload()

      expect(result?.failed).toHaveLength(0)
      expect(result?.successful).toHaveLength(1)
      // 404 is not retried; listParts runs once and falls through to createMultipart
      expect(operations.filter((op) => op === 'listParts')).toHaveLength(1)
      expect(operations).toContain('createMultipart')
      expect(operations).toContain('completeMultipart')
      expect(core.getFile(fileId).s3Multipart).toBeUndefined()
    })

    test('does not restart upload on non-NoSuchUpload 404 (e.g. NoSuchBucket)', async () => {
      const operations: string[] = []
      const signRequest = vi.fn().mockImplementation((req: any) => ({
        url: `https://test-bucket.s3.us-east-1.amazonaws.com/${req.key}?uploadId=${req.uploadId ?? ''}`,
      }))

      network.use(
        http.get(s3Url, () => {
          operations.push('listParts')
          return new HttpResponse(
            `<?xml version="1.0" encoding="UTF-8"?>
             <Error>
               <Code>NoSuchBucket</Code>
               <Message>The specified bucket does not exist.</Message>
             </Error>`,
            { status: 404, headers: { 'Content-Type': 'application/xml' } },
          )
        }),
        http.post(s3Url, () => {
          operations.push('createMultipart')
          return new HttpResponse(s3Responses.createMultipart('id', 'k'), {
            status: 200,
            headers: { 'Content-Type': 'application/xml' },
          })
        }),
      )

      using core = new Core().use(AwsS3, {
        signRequest,
        shouldUseMultipart: true,
      })

      const fileId = core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })

      core.setFileState(fileId, {
        s3Multipart: { uploadId: 'some-upload', key: 'some-key' },
      })

      const result = await core.upload()

      expect(result?.failed).toHaveLength(1)
      expect(operations).toEqual(['listParts'])
      expect(core.getFile(fileId).s3Multipart).toEqual({
        uploadId: 'some-upload',
        key: 'some-key',
      })
    })

    test('resets 100% restored progress and emits fresh uploadId on part-uploaded after NoSuchUpload', async () => {
      const freshUploadId = 'fresh-progress-upload'
      const freshKey = 'fresh-progress-key'
      const partUploadIds: Array<string | undefined> = []
      const observedPercentages: number[] = []

      const signRequest = vi.fn().mockImplementation((req: any) => {
        const params = new URLSearchParams()
        if (req.uploadId) params.set('uploadId', req.uploadId)
        if (req.partNumber != null)
          params.set('partNumber', String(req.partNumber))
        return {
          url: `https://test-bucket.s3.us-east-1.amazonaws.com/${req.key}?${params}`,
        }
      })

      network.use(
        http.get(
          s3Url,
          () =>
            new HttpResponse(
              `<?xml version="1.0" encoding="UTF-8"?>
               <Error><Code>NoSuchUpload</Code></Error>`,
              { status: 404, headers: { 'Content-Type': 'application/xml' } },
            ),
        ),
        http.post(s3Url, ({ request }) => {
          const hasUploadId = new URL(request.url).searchParams.has('uploadId')
          if (!hasUploadId) {
            return new HttpResponse(
              s3Responses.createMultipart(freshUploadId, freshKey),
              { status: 200, headers: { 'Content-Type': 'application/xml' } },
            )
          }
          return new HttpResponse(
            s3Responses.completeMultipart(
              `https://test-bucket.s3.us-east-1.amazonaws.com/${freshKey}`,
              freshKey,
            ),
            { status: 200, headers: { 'Content-Type': 'application/xml' } },
          )
        }),
        http.put(
          s3Url,
          () =>
            new HttpResponse('', {
              status: 200,
              headers: { ETag: '"etag-p"' },
            }),
        ),
      )

      using core = new Core().use(AwsS3, {
        signRequest,
        shouldUseMultipart: true,
        generateObjectKey: () => freshKey,
      })

      core.on('s3-multipart:part-uploaded', (file) => {
        partUploadIds.push(file.s3Multipart?.uploadId)
      })
      core.on('upload-progress', (file) => {
        if (file) {
          observedPercentages.push(
            core.getFile(file.id)?.progress.percentage ?? -1,
          )
        }
      })

      const fileId = core.addFile({
        source: 'test',
        name: 'big.dat',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'big.dat'),
      })

      // Simulate Golden Retriever restoring an in-progress upload whose parts
      // had reached 100% before reload (uploadComplete is still false).
      const existing = core.getFile(fileId)
      core.setFileState(fileId, {
        isRestored: true,
        s3Multipart: { uploadId: 'stale-100-upload', key: 'stale-key' },
        progress: {
          ...existing.progress,
          uploadStarted: Date.now() - 1000,
          uploadComplete: false,
          percentage: 100,
          bytesUploaded: 6 * MB,
        },
      })
      core.setState({
        currentUploads: {
          'restored-upload': {
            fileIDs: [fileId],
            step: 0,
            result: {},
          },
        },
      })

      const result = await core.restore('restored-upload')

      expect(result?.failed).toHaveLength(0)
      expect(result?.successful).toHaveLength(1)
      expect(partUploadIds).toEqual([freshUploadId, freshUploadId])
      expect(observedPercentages).toContain(0)
    })
  })

  describe('setOptions', () => {
    const addSmallFile = (core: Core<any, any>, name: string) =>
      core.addFile({
        source: 'test',
        name,
        type: 'text/plain',
        data: new File([new Uint8Array(100)], name, { type: 'text/plain' }),
      })
    const okPut = () =>
      new HttpResponse('', { status: 200, headers: { ETag: '"etag"' } })
    const signer = (host: string) =>
      vi.fn((req: { key: string }) => ({ url: `https://${host}/${req.key}` }))

    test('swapping signRequest: in-flight upload keeps the old signer, later uploads use the new one', async () => {
      let firstStarted!: () => void
      const started = new Promise<void>((resolve) => {
        firstStarted = resolve
      })
      let finishFirst!: () => void
      const hold = new Promise<void>((resolve) => {
        finishFirst = resolve
      })
      network.use(
        http.put('https://first.example.com/:key', async () => {
          firstStarted()
          await hold
          return okPut()
        }),
        http.put('https://second.example.com/:key', okPut),
      )
      const signFirst = signer('first.example.com')
      const signSecond = signer('second.example.com')

      using core = new Core().use(AwsS3, {
        signRequest: signFirst,
        shouldUseMultipart: false,
      })
      addSmallFile(core, 'first.txt')
      const firstUpload = core.upload()
      await started

      core.getPlugin<AwsS3<any, any>>('AwsS3')!.setOptions({
        signRequest: signSecond,
      })
      finishFirst()
      await firstUpload

      addSmallFile(core, 'second.txt')
      await core.upload()

      expect(signFirst).toHaveBeenCalledTimes(1)
      expect(signSecond).toHaveBeenCalledTimes(1)
    })

    test('changing s3Endpoint rebuilds the client, unchanged options keep cached credentials', async () => {
      const requestedHosts: string[] = []
      network.use(
        http.put(/\.s3\.us-east-1\.amazonaws\.com\//, ({ request }) => {
          requestedHosts.push(new URL(request.url).host)
          return okPut()
        }),
      )

      const getCredentials = vi.fn(() => ({
        credentials: {
          accessKeyId: 'AKIA',
          secretAccessKey: 'secret',
          sessionToken: 'token',
        },
        region: 'us-east-1',
      }))
      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://bucket-a.s3.us-east-1.amazonaws.com',
        getCredentials,
        shouldUseMultipart: false,
      })
      const plugin = core.getPlugin<AwsS3<any, any>>('AwsS3')!

      addSmallFile(core, 'a1.txt')
      await core.upload()

      // Re-passing the same signing options keeps the cached credentials
      plugin.setOptions({
        s3Endpoint: 'https://bucket-a.s3.us-east-1.amazonaws.com',
        getCredentials,
      })
      addSmallFile(core, 'a2.txt')
      await core.upload()
      expect(getCredentials).toHaveBeenCalledTimes(1)

      plugin.setOptions({
        s3Endpoint: 'https://bucket-b.s3.us-east-1.amazonaws.com',
      })
      addSmallFile(core, 'b1.txt')
      await core.upload()
      expect(getCredentials).toHaveBeenCalledTimes(2)
      expect(requestedHosts).toEqual([
        'bucket-a.s3.us-east-1.amazonaws.com',
        'bucket-a.s3.us-east-1.amazonaws.com',
        'bucket-b.s3.us-east-1.amazonaws.com',
      ])
    })

    test('setting another signing mode switches to it', async () => {
      const companionHosts: string[] = []
      network.use(
        http.get('https://companion-a.example.com/s3/params', ({ request }) => {
          companionHosts.push(new URL(request.url).host)
          return HttpResponse.json({
            url: 'https://s3-post.example.com/',
            fields: { key: 'from-companion' },
          })
        }),
        http.post(
          'https://s3-post.example.com/',
          () =>
            new HttpResponse('', {
              status: 204,
              headers: { Location: 'https://s3-post.example.com/uploaded' },
            }),
        ),
        http.put('https://direct.example.com/:key', okPut),
      )

      const signRequest = signer('direct.example.com')
      using core = new Core().use(AwsS3, {
        signRequest,
        generateObjectKey: (file) => `custom-${file.name}`,
        shouldUseMultipart: false,
      })
      const plugin = core.getPlugin<AwsS3<any, any>>('AwsS3')!

      plugin.setOptions({
        companionEndpoint: 'https://companion-a.example.com',
      })
      addSmallFile(core, 'one.txt')
      await core.upload()
      expect(companionHosts).toEqual(['companion-a.example.com'])
      expect(signRequest).not.toHaveBeenCalled()

      // Leaving companion mode brings back generateObjectKey
      plugin.setOptions({ signRequest })
      addSmallFile(core, 'two.txt')
      await core.upload()
      expect(signRequest).toHaveBeenCalledTimes(1)
      expect(signRequest.mock.calls[0][0].key).toBe('custom-two.txt')
    })

    test('with several signing modes, warns and uses companionEndpoint', async () => {
      let companionRequests = 0
      network.use(
        http.get('https://companion.example.com/s3/params', () => {
          companionRequests++
          return HttpResponse.json({
            url: 'https://s3-post.example.com/',
            fields: { key: 'from-companion' },
          })
        }),
        http.post(
          'https://s3-post.example.com/',
          () =>
            new HttpResponse('', {
              status: 204,
              headers: { Location: 'https://s3-post.example.com/uploaded' },
            }),
        ),
      )
      const signRequest = signer('direct.example.com')
      const warn = vi.fn()
      const bothModes = {
        signRequest,
        companionEndpoint: 'https://companion.example.com',
      }
      using core = new Core({
        logger: { debug: () => {}, warn, error: () => {} },
      }).use(AwsS3, { ...bothModes, shouldUseMultipart: false })
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toContain('Pass only one of')
      addSmallFile(core, 'one.txt')
      await core.upload()

      const plugin = core.getPlugin<AwsS3<any, any>>('AwsS3')!
      plugin.setOptions({ signRequest })
      plugin.setOptions(bothModes)
      expect(warn).toHaveBeenCalledTimes(2)
      addSmallFile(core, 'two.txt')
      await core.upload()

      expect(companionRequests).toBe(2)
      expect(signRequest).not.toHaveBeenCalled()
    })

    test('invalid signing options throw and leave the old options and client intact', async () => {
      network.use(http.put('https://bucket-ok.example.com/:key', okPut))
      const signA = signer('bucket-ok.example.com')
      using core = new Core().use(AwsS3, {
        signRequest: signA,
        shouldUseMultipart: false,
      })
      const plugin = core.getPlugin<AwsS3<any, any>>('AwsS3')!
      const optsBefore = plugin.opts

      expect(() =>
        plugin.setOptions({ signRequest: 'not-a-fn' } as any),
      ).toThrow('signRequest must be a function')
      expect(() =>
        plugin.setOptions({ signRequest: undefined } as any),
      ).toThrow('is required')

      expect(plugin.opts).toBe(optsBefore)
      addSmallFile(core, 'ok.txt')
      await core.upload()
      expect(signA).toHaveBeenCalledTimes(1)
    })

    test('clears stale s3Endpoint and region when switching away from getCredentials', () => {
      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://old-bucket.s3.us-east-1.amazonaws.com',
        region: 'us-east-1',
        getCredentials: async () => ({
          credentials: {
            accessKeyId: 'AKIAOLD',
            secretAccessKey: 'secret',
            sessionToken: 'token',
          },
          region: 'us-east-1',
        }),
      })
      const plugin = core.getPlugin('AwsS3')!

      plugin.setOptions({
        signRequest: () => ({
          url: 'https://other.example.com/key',
        }),
      })

      expect(() =>
        plugin.setOptions({
          getCredentials: async () => ({
            credentials: {
              accessKeyId: 'AKIANEW',
              secretAccessKey: 'secret',
              sessionToken: 'token',
            },
            region: 'eu-west-1',
          }),
        }),
      ).toThrow('s3Endpoint must be a string')
    })

    test('keeps active client in sync if a state-update listener calls setOptions reentrantly', async () => {
      const signA = vi.fn().mockImplementation((req: any) => ({
        url: `https://a.example.com/${req.key}`,
      }))
      const signB = vi.fn().mockImplementation((req: any) => ({
        url: `https://b.example.com/${req.key}`,
      }))
      const signC = vi.fn().mockImplementation((req: any) => ({
        url: `https://c.example.com/${req.key}`,
      }))
      network.use(
        http.put(
          'https://c.example.com/:key',
          () =>
            new HttpResponse('', {
              status: 200,
              headers: { ETag: '"etag-c"' },
            }),
        ),
      )

      using core = new Core().use(AwsS3, {
        signRequest: signA,
        shouldUseMultipart: false,
      })
      const plugin = core.getPlugin('AwsS3')!

      let redirected = false
      core.on('state-update', () => {
        if (
          !redirected &&
          'signRequest' in plugin.opts &&
          plugin.opts.signRequest === signB
        ) {
          redirected = true
          plugin.setOptions({ signRequest: signC })
        }
      })

      plugin.setOptions({ signRequest: signB })
      addSmallFile(core, 'reentrant.txt')
      const result = await core.upload()

      expect(result?.failed).toHaveLength(0)
      expect(signB).not.toHaveBeenCalled()
      expect(signC).toHaveBeenCalledTimes(1)
    })
  })

  describe('completeMultipartUpload response handling', () => {
    /**
     * Returns a Core with a 6 MB file added, uploading multipart to
     * `signedUrl` (absolute or relative), whose CompleteMultipartUpload
     * responds with `completeXml`.
     */
    function setupCompleteResponse({
      signedUrl,
      key,
      completeXml,
    }: {
      signedUrl: string
      key: string
      completeXml: string
    }) {
      const objectUrl = new URL(signedUrl, window.location.href).href

      const signRequest = vi.fn().mockImplementation((req: any) => {
        const params = new URLSearchParams()
        if (req.uploadId) params.set('uploadId', req.uploadId)
        if (req.partNumber != null)
          params.set('partNumber', String(req.partNumber))
        params.set('X-Amz-Signature', 'deadbeef')
        return { url: `${signedUrl}?${params}` }
      })

      network.use(
        http.post(
          objectUrl,
          ({ request }) =>
            new HttpResponse(
              new URL(request.url).searchParams.has('uploadId')
                ? completeXml
                : s3Responses.createMultipart('test-upload-id', key),
              { status: 200, headers: { 'Content-Type': 'application/xml' } },
            ),
        ),
        http.put(
          objectUrl,
          () =>
            new HttpResponse('', {
              status: 200,
              headers: { ETag: '"part-etag-1"' },
            }),
        ),
      )

      const core = new Core().use(AwsS3, {
        signRequest,
        shouldUseMultipart: true,
        generateObjectKey: () => key,
      })
      core.addFile({
        source: 'test',
        name: 'file.bin',
        type: 'application/octet-stream',
        data: new File([new Uint8Array(6 * MB)], 'file.bin'),
      })
      return core
    }

    test('succeeds and derives location from request URL when <Location> is omitted', async () => {
      const key = 'uploads/file.m4a'
      const objectUrl = `https://t3.storageapi.dev/my-bucket/${key}`

      using core = setupCompleteResponse({
        signedUrl: objectUrl,
        key,
        completeXml: `<?xml version="1.0" encoding="UTF-8"?>
          <CompleteMultipartUploadResult>
            <Bucket>my-bucket</Bucket>
            <Key>${key}</Key>
            <ETag>"baa6b12ad13d3ce815aeeb872c45e597-18"</ETag>
          </CompleteMultipartUploadResult>`,
      })

      const result = await core.upload()

      expect(result?.failed).toHaveLength(0)
      expect(result?.successful).toHaveLength(1)
      const uploaded = core.getFiles()[0]
      expect(uploaded.response?.uploadURL).toBe(objectUrl)
      expect(uploaded.response?.body).toEqual({
        location: objectUrl,
        key,
      })
    })

    test('falls back to request URL when <Location> is empty or presigned URL is relative', async () => {
      const key = 'uploads/proxy-file.m4a'
      const relativePath = `/s3-proxy/my-bucket/${key}`

      using core = setupCompleteResponse({
        signedUrl: relativePath,
        key,
        completeXml: `<?xml version="1.0" encoding="UTF-8"?>
          <CompleteMultipartUploadResult>
            <Location></Location>
            <Bucket>my-bucket</Bucket>
            <Key>${key}</Key>
            <ETag>"etag-empty-loc"</ETag>
          </CompleteMultipartUploadResult>`,
      })

      const result = await core.upload()

      expect(result?.failed).toHaveLength(0)
      expect(result?.successful).toHaveLength(1)
      expect(core.getFiles()[0].response?.uploadURL).toBe(
        new URL(relativePath, window.location.href).href,
      )
    })

    test.each([
      [
        'CompleteMultipartUploadResult missing <Key>',
        `<?xml version="1.0" encoding="UTF-8"?>
         <CompleteMultipartUploadResult>
           <Bucket>test-bucket</Bucket>
           <ETag>"etag-no-key"</ETag>
         </CompleteMultipartUploadResult>`,
      ],
      [
        'HTTP 200 <Error> XML body',
        `<?xml version="1.0" encoding="UTF-8"?>
         <Error>
           <Code>InternalError</Code>
           <Message>We encountered an internal error. Please try again.</Message>
         </Error>`,
      ],
    ])(
      'fails when CompleteMultipartUpload returns %s',
      async (_label, completeXml) => {
        using core = setupCompleteResponse({
          signedUrl:
            'https://test-bucket.s3.us-east-1.amazonaws.com/uploads/broken.bin',
          key: 'uploads/broken.bin',
          completeXml,
        })

        const result = await core.upload()

        expect(result?.successful).toHaveLength(0)
        expect(result?.failed).toHaveLength(1)
        expect(result?.failed?.[0].error).toContain('missing Key')
      },
    )
  })
})

describe('S3mini listParts', () => {
  const listPartsPage = (partNumbers: number[], nextMarker?: number | string) =>
    `<?xml version="1.0" encoding="UTF-8"?>
     <ListPartsResult>
       <IsTruncated>${nextMarker != null}</IsTruncated>
       ${nextMarker != null ? `<NextPartNumberMarker>${nextMarker}</NextPartNumberMarker>` : ''}
       ${partNumbers.map((n) => `<Part><PartNumber>${n}</PartNumber><ETag>"etag-${n}"</ETag></Part>`).join('')}
     </ListPartsResult>`

  test('follows NextPartNumberMarker across multiple pages including an empty page', async () => {
    const markers: (string | null)[] = []
    network.use(
      http.get(s3Url, ({ request }) => {
        const marker = new URL(request.url).searchParams.get(
          'part-number-marker',
        )
        markers.push(marker)
        const body =
          marker == null
            ? listPartsPage([1, 2], 2)
            : marker === '2'
              ? listPartsPage([], 3)
              : listPartsPage([4])
        return new HttpResponse(body, {
          status: 200,
          headers: { 'Content-Type': 'application/xml' },
        })
      }),
    )

    const s3 = new S3mini({
      endpoint: 'https://test-bucket.s3.us-east-1.amazonaws.com',
      getCredentials: () => ({
        credentials: {
          accessKeyId: 'test-access-key',
          secretAccessKey: 'test-secret-key',
          sessionToken: 'test-session-token',
        },
        region: 'us-east-1',
      }),
    })

    const parts = await s3.listParts({ uploadId: 'upload-id', key: 'big.dat' })

    expect(parts).toEqual([
      { partNumber: 1, etag: '"etag-1"' },
      { partNumber: 2, etag: '"etag-2"' },
      { partNumber: 4, etag: '"etag-4"' },
    ])
    expect(markers).toEqual([null, '2', '3'])
  })

  test('passes partNumberMarker to signRequest only for later pages', async () => {
    network.use(
      http.get(s3Url, ({ request }) => {
        const marker = new URL(request.url).searchParams.get(
          'part-number-marker',
        )
        const body = marker == null ? listPartsPage([1], 1) : listPartsPage([2])
        return new HttpResponse(body, {
          status: 200,
          headers: { 'Content-Type': 'application/xml' },
        })
      }),
    )

    const signRequest = vi.fn((req: any) => {
      const params = new URLSearchParams({ uploadId: req.uploadId })
      if (req.partNumberMarker != null) {
        params.set('part-number-marker', String(req.partNumberMarker))
      }
      return {
        url: `https://test-bucket.s3.us-east-1.amazonaws.com/${req.key}?${params}`,
      }
    })
    const s3 = new S3mini({ signRequest })

    const parts = await s3.listParts({ uploadId: 'upload-id', key: 'big.dat' })

    expect(parts.map((p) => p.partNumber)).toEqual([1, 2])
    expect(signRequest.mock.calls.map(([req]) => req)).toStrictEqual([
      { method: 'GET', key: 'big.dat', uploadId: 'upload-id' },
      {
        method: 'GET',
        key: 'big.dat',
        uploadId: 'upload-id',
        partNumberMarker: 1,
      },
    ])
  })

  test('stops paginating and deduplicates parts if NextPartNumberMarker does not advance', async () => {
    let calls = 0
    network.use(
      http.get(s3Url, () => {
        calls++
        // Simulates a legacy custom signer that ignores partNumberMarker
        return new HttpResponse(listPartsPage([1], 1), {
          status: 200,
          headers: { 'Content-Type': 'application/xml' },
        })
      }),
    )

    const s3 = new S3mini({
      signRequest: (req: any) => ({
        url: `https://test-bucket.s3.us-east-1.amazonaws.com/${req.key}?uploadId=${req.uploadId}`,
      }),
    })

    const parts = await s3.listParts({ uploadId: 'upload-id', key: 'big.dat' })

    expect(calls).toBe(2)
    expect(parts).toEqual([{ partNumber: 1, etag: '"etag-1"' }])
  })
})
