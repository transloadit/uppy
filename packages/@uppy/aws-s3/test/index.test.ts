import '@uppy-dev/msw-setup'

import type { Meta, UppyFile } from '@uppy/core'

import type { AwsBody, AwsS3Options } from '../lib/index.js'

import { network } from 'virtual:msw'
import Core from '@uppy/core'
import { HttpResponse, http } from 'msw'
import { describe, expect, onTestFinished, test, vi } from 'vitest'

import AwsS3 from '../lib/index.js'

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
  })

  describe('setOptions', () => {
    const addSmallFile = (core: Core<any, any>, name = 'test.txt') =>
      core.addFile({
        source: 'test',
        name,
        type: 'text/plain',
        data: new File([new Uint8Array(100)], name, { type: 'text/plain' }),
      })

    test('rebuilds client when signRequest is updated via setOptions', async () => {
      const uploadedTo: string[] = []
      network.use(
        http.put('https://bucket-a.example.com/:key', ({ request }) => {
          uploadedTo.push(new URL(request.url).host)
          return new HttpResponse('', {
            status: 200,
            headers: { ETag: '"etag-a"' },
          })
        }),
        http.put('https://bucket-b.example.com/:key', ({ request }) => {
          uploadedTo.push(new URL(request.url).host)
          return new HttpResponse('', {
            status: 200,
            headers: { ETag: '"etag-b"' },
          })
        }),
      )

      const signA = vi.fn((req: { key: string }) => ({
        url: `https://bucket-a.example.com/${req.key}`,
      }))
      const signB = vi.fn((req: { key: string }) => ({
        url: `https://bucket-b.example.com/${req.key}`,
      }))

      using core = new Core().use(AwsS3, {
        signRequest: signA,
        shouldUseMultipart: false,
      })

      core.getPlugin<AwsS3<any, any>>('AwsS3')!.setOptions({
        signRequest: signB,
      })

      addSmallFile(core)
      await core.upload()

      expect(signA).not.toHaveBeenCalled()
      expect(signB).toHaveBeenCalledTimes(1)
      expect(uploadedTo).toEqual(['bucket-b.example.com'])
    })

    test('rebuilds client and clears cached credentials when getCredentials, s3Endpoint, or region change', async () => {
      const requestedUrls: string[] = []
      network.use(
        http.put(
          'https://bucket-a.s3.us-east-1.amazonaws.com/:key',
          ({ request }) => {
            requestedUrls.push(request.url)
            return new HttpResponse('', {
              status: 200,
              headers: { ETag: '"etag-a"' },
            })
          },
        ),
        http.put(
          'https://bucket-b.s3.eu-west-1.amazonaws.com/:key',
          ({ request }) => {
            requestedUrls.push(request.url)
            return new HttpResponse('', {
              status: 200,
              headers: { ETag: '"etag-b"' },
            })
          },
        ),
      )

      const getCredsA = vi.fn(() => ({
        credentials: {
          accessKeyId: 'AKIA-A',
          secretAccessKey: 'secret-a',
          sessionToken: 'token-a',
        },
        region: 'us-east-1',
      }))
      const getCredsB = vi.fn(() => ({
        credentials: {
          accessKeyId: 'AKIA-B',
          secretAccessKey: 'secret-b',
          sessionToken: 'token-b',
        },
        region: 'eu-west-1',
      }))

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://bucket-a.s3.us-east-1.amazonaws.com',
        getCredentials: getCredsA,
        shouldUseMultipart: false,
      })

      // First upload caches credentials from getCredsA
      addSmallFile(core, 'a.txt')
      await core.upload()
      expect(getCredsA).toHaveBeenCalledTimes(1)

      // Non-signing option change must not clear cached credentials
      core.getPlugin<AwsS3<any, any>>('AwsS3')!.setOptions({
        shouldUseMultipart: false,
      })
      addSmallFile(core, 'a2.txt')
      await core.upload()
      expect(getCredsA).toHaveBeenCalledTimes(1)

      // Re-passing identical signing options must not clear cached credentials
      core.getPlugin<AwsS3<any, any>>('AwsS3')!.setOptions({
        s3Endpoint: 'https://bucket-a.s3.us-east-1.amazonaws.com',
        getCredentials: getCredsA,
      })
      addSmallFile(core, 'a3.txt')
      await core.upload()
      expect(getCredsA).toHaveBeenCalledTimes(1)

      // Updating s3Endpoint alone rebuilds client and uses new endpoint
      core.getPlugin<AwsS3<any, any>>('AwsS3')!.setOptions({
        s3Endpoint: 'https://bucket-b.s3.eu-west-1.amazonaws.com',
      })
      addSmallFile(core, 'b1.txt')
      await core.upload()
      expect(getCredsA).toHaveBeenCalledTimes(2)
      expect(requestedUrls[3]).toContain(
        'https://bucket-b.s3.eu-west-1.amazonaws.com/',
      )

      // Updating region alone rebuilds client (fallback when credentials omit region)
      const getCredsNoRegion = vi.fn(() => ({
        credentials: {
          accessKeyId: 'AKIA-R',
          secretAccessKey: 'secret-r',
          sessionToken: 'token-r',
        },
        region: '',
      }))
      core.getPlugin<AwsS3<any, any>>('AwsS3')!.setOptions({
        getCredentials: getCredsNoRegion,
        region: 'ap-south-1',
      })
      addSmallFile(core, 'r1.txt')
      await core.upload()
      expect(
        new URL(requestedUrls[4]).searchParams.get('X-Amz-Credential'),
      ).toContain('/ap-south-1/s3/aws4_request')

      core.getPlugin<AwsS3<any, any>>('AwsS3')!.setOptions({
        region: 'eu-central-1',
      })
      addSmallFile(core, 'r2.txt')
      await core.upload()
      expect(getCredsNoRegion).toHaveBeenCalledTimes(2)
      expect(
        new URL(requestedUrls[5]).searchParams.get('X-Amz-Credential'),
      ).toContain('/eu-central-1/s3/aws4_request')

      // Updating getCredentials switches credentials
      core.getPlugin<AwsS3<any, any>>('AwsS3')!.setOptions({
        getCredentials: getCredsB,
      })
      addSmallFile(core, 'b2.txt')
      await core.upload()

      expect(getCredsB).toHaveBeenCalledTimes(1)
      expect(requestedUrls[6]).toContain('AKIA-B')
    })

    test('strips stale s3Endpoint and region when switching from getCredentials to signRequest', () => {
      const signRequest = vi.fn((req: { key: string }) => ({
        url: `https://direct.example.com/${req.key}`,
      }))
      const getCredentials = vi.fn(() => ({
        credentials: {
          accessKeyId: 'AKIA-A',
          secretAccessKey: 'secret-a',
          sessionToken: 'token-a',
        },
        region: 'us-east-1',
      }))

      using core = new Core().use(AwsS3, {
        s3Endpoint: 'https://bucket-a.s3.us-east-1.amazonaws.com',
        region: 'us-east-1',
        getCredentials,
        shouldUseMultipart: false,
      })
      const plugin = core.getPlugin<AwsS3<any, any>>('AwsS3')!

      // Switch to signRequest — must drop stale s3Endpoint & region
      plugin.setOptions({ signRequest })
      expect('s3Endpoint' in plugin.opts).toBe(false)
      expect('region' in plugin.opts).toBe(false)

      // Switching back to getCredentials without s3Endpoint must throw
      expect(() => plugin.setOptions({ getCredentials } as any)).toThrow(
        's3Endpoint must be a string',
      )
      expect(plugin.opts).toMatchObject({ signRequest })
    })

    test('ignores undefined values for inactive signing keys without throwing or evicting credentials', async () => {
      network.use(
        http.put(
          'https://bucket-u.s3.us-east-1.amazonaws.com/:key',
          () =>
            new HttpResponse('', {
              status: 200,
              headers: { ETag: '"etag-u"' },
            }),
        ),
        http.put(
          'https://direct-u.example.com/:key',
          () =>
            new HttpResponse('', {
              status: 200,
              headers: { ETag: '"etag-d"' },
            }),
        ),
      )

      const signRequest = vi.fn((req: { key: string }) => ({
        url: `https://direct-u.example.com/${req.key}`,
      }))
      using signCore = new Core().use(AwsS3, {
        signRequest,
        shouldUseMultipart: false,
      })
      const signPlugin = signCore.getPlugin<AwsS3<any, any>>('AwsS3')!

      // Inactive mode keys passed as undefined (common React/Vue prop pattern)
      signPlugin.setOptions({
        companionEndpoint: undefined,
        getCredentials: undefined,
        s3Endpoint: undefined,
        region: undefined,
        shouldUseMultipart: false,
      } as any)
      addSmallFile(signCore, 'ok.txt')
      await signCore.upload()
      expect(signRequest).toHaveBeenCalledTimes(1)

      // Explicitly clearing the active signRequest throws without mutating opts
      expect(() =>
        signPlugin.setOptions({ signRequest: undefined } as any),
      ).toThrow(TypeError)
      expect((signPlugin.opts as any).signRequest).toBe(signRequest)

      // In getCredentials mode, inactive signRequest: undefined preserves cached credentials
      const getCredentials = vi.fn(() => ({
        credentials: {
          accessKeyId: 'AKIA-U',
          secretAccessKey: 'secret-u',
          sessionToken: 'token-u',
        },
        region: 'us-east-1',
      }))
      using credCore = new Core().use(AwsS3, {
        s3Endpoint: 'https://bucket-u.s3.us-east-1.amazonaws.com',
        getCredentials,
        shouldUseMultipart: false,
      })
      addSmallFile(credCore, 'c1.txt')
      await credCore.upload()
      expect(getCredentials).toHaveBeenCalledTimes(1)

      credCore.getPlugin<AwsS3<any, any>>('AwsS3')!.setOptions({
        signRequest: undefined,
        companionEndpoint: undefined,
      } as any)
      addSmallFile(credCore, 'c2.txt')
      await credCore.upload()
      expect(getCredentials).toHaveBeenCalledTimes(1)
    })

    test('in-flight upload finishes with original client while next upload uses updated signer', async () => {
      let releaseFirst!: () => void
      const firstStarted = new Promise<void>((resolve) => {
        releaseFirst = resolve
      })
      let finishFirst!: () => void
      const firstHold = new Promise<void>((resolve) => {
        finishFirst = resolve
      })

      network.use(
        http.put('https://first.example.com/:key', async () => {
          releaseFirst()
          await firstHold
          return new HttpResponse('', {
            status: 200,
            headers: { ETag: '"etag-1"' },
          })
        }),
        http.put('https://second.example.com/:key', () => {
          return new HttpResponse('', {
            status: 200,
            headers: { ETag: '"etag-2"' },
          })
        }),
      )

      const signFirst = vi.fn((req: { key: string }) => ({
        url: `https://first.example.com/${req.key}`,
      }))
      const signSecond = vi.fn((req: { key: string }) => ({
        url: `https://second.example.com/${req.key}`,
      }))

      using core = new Core().use(AwsS3, {
        signRequest: signFirst,
        shouldUseMultipart: false,
      })
      addSmallFile(core, 'first.txt')
      const firstUpload = core.upload()
      await firstStarted

      // Swap signer while first upload is in flight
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

    test('switches cleanly between companionEndpoint and signRequest modes', async () => {
      const companionHosts: string[] = []
      const directKeys: string[] = []

      network.use(
        http.get('https://companion-a.example.com/s3/params', ({ request }) => {
          companionHosts.push(new URL(request.url).host)
          return HttpResponse.json({
            url: 'https://s3-post.example.com/',
            fields: { key: 'from-companion-a' },
          })
        }),
        http.get('https://companion-b.example.com/s3/params', ({ request }) => {
          companionHosts.push(new URL(request.url).host)
          return HttpResponse.json({
            url: 'https://s3-post.example.com/',
            fields: { key: 'from-companion-b' },
          })
        }),
        http.post('https://s3-post.example.com/', () => {
          return new HttpResponse('', {
            status: 204,
            headers: {
              Location: 'https://s3-post.example.com/uploaded',
            },
          })
        }),
        http.put('https://direct.example.com/:key', () => {
          return new HttpResponse('', {
            status: 200,
            headers: { ETag: '"etag-direct"' },
          })
        }),
      )

      using core = new Core().use(AwsS3, {
        companionEndpoint: 'https://companion-a.example.com',
        generateObjectKey: (file) => `custom-${file.name}`,
        shouldUseMultipart: false,
      })

      const plugin = core.getPlugin<AwsS3<any, any>>('AwsS3')!

      // Update companionEndpoint within companion mode
      plugin.setOptions({
        companionEndpoint: 'https://companion-b.example.com',
      })
      addSmallFile(core, 'one.txt')
      await core.upload()
      expect(companionHosts).toEqual(['companion-b.example.com'])

      // Switch from companionEndpoint mode to signRequest mode
      const signRequest = vi.fn((req: { key: string }) => {
        directKeys.push(req.key)
        return { url: `https://direct.example.com/${req.key}` }
      })
      plugin.setOptions({ signRequest })
      addSmallFile(core, 'two.txt')
      await core.upload()

      expect(signRequest).toHaveBeenCalledTimes(1)
      // Leaving companionEndpoint mode restores generateObjectKey behavior
      expect(directKeys).toEqual(['custom-two.txt'])
    })

    test('rejects invalid or conflicting signing options without corrupting existing client', async () => {
      const signA = vi.fn((req: { key: string }) => ({
        url: `https://bucket-ok.example.com/${req.key}`,
      }))
      network.use(
        http.put('https://bucket-ok.example.com/:key', () => {
          return new HttpResponse('', {
            status: 200,
            headers: { ETag: '"etag-ok"' },
          })
        }),
      )

      using core = new Core().use(AwsS3, {
        signRequest: signA,
        shouldUseMultipart: false,
      })
      const plugin = core.getPlugin<AwsS3<any, any>>('AwsS3')!

      // Mutually exclusive signing modes in one call
      expect(() =>
        plugin.setOptions({
          signRequest: signA,
          companionEndpoint: 'https://companion.example.com',
        } as any),
      ).toThrow(TypeError)

      // Switching to getCredentials without s3Endpoint
      expect(() =>
        plugin.setOptions({
          getCredentials: () => ({
            credentials: {
              accessKeyId: 'a',
              secretAccessKey: 'b',
              sessionToken: 'c',
            },
            region: 'us-east-1',
          }),
        } as any),
      ).toThrow(TypeError)

      // Invalid type for signRequest
      expect(() =>
        plugin.setOptions({ signRequest: 'not-a-fn' } as any),
      ).toThrow(TypeError)

      // plugin.opts and original client remain intact after failed setOptions calls
      expect((plugin.opts as any).signRequest).toBe(signA)
      expect('companionEndpoint' in plugin.opts).toBe(false)
      expect('getCredentials' in plugin.opts).toBe(false)

      addSmallFile(core)
      await core.upload()
      expect(signA).toHaveBeenCalledTimes(1)
    })
  })
})
