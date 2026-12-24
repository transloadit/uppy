---
sidebar_position: 15
description: Set up unit and integration tests for Uppy uploads with Vitest, jsdom, and MSW, work around jsdom limitations, and mock XHR and AWS S3 requests.
---

# Testing uploads

Uppy’s uploaders (`@uppy/xhr-upload`, `@uppy/aws-s3`, `@uppy/tus`) use
`XMLHttpRequest` under the hood, so unit tests need a DOM environment such as
`jsdom` (or a real browser via Vitest Browser Mode). Intercepting requests with
[MSW (Mock Service Worker)](https://mswjs.io/) lets you test Uppy’s real upload
pipeline without hitting a live server.

Install the test dependencies:

```shell
npm install -D vitest jsdom msw
```

## `jsdom` limitations and workarounds

`jsdom` omits or stubs several browser APIs that Uppy plugins use:

- **`XMLHttpRequest` environment:** Vitest defaults to `environment: 'node'`,
  where `XMLHttpRequest` does not exist. Add `// @vitest-environment jsdom` at
  the top of your test file (or set `test.environment: 'jsdom'` in
  `vitest.config.ts`).
- **Cross-origin CORS preflights in `jsdom`:** Because Uppy attaches upload
  progress listeners to `XMLHttpRequest`, `jsdom` sends an `OPTIONS` preflight
  for cross-origin URLs and enforces CORS headers on responses. Add an
  `http.options` handler and `Access-Control-Allow-Origin` headers in your MSW
  mocks (and `Access-Control-Expose-Headers: ETag` for `@uppy/aws-s3` `PUT`
  responses) so requests are not rejected before reaching your handler.
- **Dashboard modal close animations:** Dashboard’s `closeModal()` waits for a
  CSS `animationend` event when `animateOpenClose` is `true` (the default).
  `jsdom` does not run CSS animations, so pass `animateOpenClose: false` in
  tests (or dispatch `animationend` manually) so `closeModal()` resolves and
  `isModalOpen()` updates immediately. Note that without Dashboard’s CSS,
  Dashboard’s delayed focus timer can also move focus after close in `jsdom`.
- **Dashboard Escape / Tab key events:** Dashboard checks `event.keyCode`
  (`27` for Escape, `9` for Tab) rather than `event.key`. When dispatching
  synthetic `KeyboardEvent`s in `jsdom`, include `keyCode`:

  ```js
  document.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }),
  )
  ```

- **Object URLs and `ResizeObserver`:** `jsdom` does not implement
  `ResizeObserver` or full `URL.createObjectURL` / `URL.revokeObjectURL`
  behavior. Stub them in your test setup if you mount UI plugins
  (`@uppy/dashboard`, `@uppy/image-editor`, `@uppy/thumbnail-generator`).
- **Canvas, Web Workers, and real drag-and-drop folders:** Image compression
  (`@uppy/compressor`), thumbnail generation, image cropping, and directory
  drops (`webkitGetAsEntry`) rely on real browser engines. Use a real browser
  runner such as [Vitest Browser Mode](https://vitest.dev/guide/browser/) or
  Playwright for those flows.

## Mocking `@uppy/xhr-upload` requests

Use MSW (`msw/node`) with `// @vitest-environment jsdom` to intercept
`XMLHttpRequest` calls made by `@uppy/xhr-upload`, then assert on
`await uppy.upload()` and Uppy’s events. Always call `uppy.destroy()` in cleanup
so timers and listeners do not leak between tests.

```ts
// @vitest-environment jsdom
import Uppy from '@uppy/core'
import XHRUpload from '@uppy/xhr-upload'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': '*',
}

const server = setupServer()

// On MSW v2, pass `onUnhandledRequest: 'error'` instead of `onUnhandledFrame`.
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe('XHRUpload', () => {
  it('uploads a file and emits upload-success', async () => {
    server.use(
      http.options('https://example.test/upload', () =>
        new HttpResponse(null, { status: 204, headers: corsHeaders }),
      ),
      http.post('https://example.test/upload', () =>
        HttpResponse.json(
          { url: 'https://example.test/files/hello.txt' },
          { headers: corsHeaders },
        ),
      ),
    )

    const uppy = new Uppy().use(XHRUpload, {
      endpoint: 'https://example.test/upload',
    })
    const onSuccess = vi.fn()
    uppy.on('upload-success', onSuccess)

    try {
      const id = uppy.addFile({
        name: 'hello.txt',
        type: 'text/plain',
        data: new Blob(['hello world'], { type: 'text/plain' }),
      })

      const result = await uppy.upload()

      expect(result?.successful).toHaveLength(1)
      expect(result?.failed).toHaveLength(0)
      expect(onSuccess).toHaveBeenCalledTimes(1)
      expect(uppy.getFile(id).response?.uploadURL).toBe(
        'https://example.test/files/hello.txt',
      )
    } finally {
      uppy.destroy()
    }
  })

  it('reports failures on upload-error and result.failed', async () => {
    server.use(
      http.options('https://example.test/upload', () =>
        new HttpResponse(null, { status: 204, headers: corsHeaders }),
      ),
      http.post('https://example.test/upload', () =>
        HttpResponse.json(
          { message: 'Storage full' },
          { status: 500, headers: corsHeaders },
        ),
      ),
    )

    const uppy = new Uppy().use(XHRUpload, {
      endpoint: 'https://example.test/upload',
      shouldRetry: () => false,
    })
    const onError = vi.fn()
    uppy.on('upload-error', onError)

    try {
      uppy.addFile({
        name: 'hello.txt',
        type: 'text/plain',
        data: new Blob(['hello world'], { type: 'text/plain' }),
      })

      const result = await uppy.upload()

      expect(result?.successful).toHaveLength(0)
      expect(result?.failed).toHaveLength(1)
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError.mock.calls[0][2]?.status).toBe(500)
    } finally {
      uppy.destroy()
    }
  })
})
```

## Mocking `@uppy/aws-s3` requests

In Uppy 6, when using direct signing (`signRequest` or `getCredentials`),
`@uppy/aws-s3` signs each S3 request and sends `PUT` / multipart XML requests
directly to the signed URL. By default in direct-signing mode, `@uppy/aws-s3`
prepends `crypto.randomUUID()` to the object key; pass `generateObjectKey` if
you want a deterministic key in tests:

```ts
// @vitest-environment jsdom
import AwsS3 from '@uppy/aws-s3'
import Uppy from '@uppy/core'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const s3CorsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'PUT, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': 'ETag',
}

const server = setupServer()

// On MSW v2, pass `onUnhandledRequest: 'error'` instead of `onUnhandledFrame`.
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe('AwsS3 single-part upload', () => {
  it('signs and uploads a file with PUT', async () => {
    server.use(
      http.options('https://test-bucket.s3.us-east-1.amazonaws.com/:key', () =>
        new HttpResponse(null, { status: 204, headers: s3CorsHeaders }),
      ),
      http.put('https://test-bucket.s3.us-east-1.amazonaws.com/:key', () =>
        new HttpResponse(null, {
          status: 200,
          headers: { ...s3CorsHeaders, ETag: '"abc123"' },
        }),
      ),
    )

    const signRequest = vi.fn(({ key }: { key: string }) => ({
      url: `https://test-bucket.s3.us-east-1.amazonaws.com/${key}`,
    }))

    const uppy = new Uppy().use(AwsS3, {
      shouldUseMultipart: false,
      generateObjectKey: (file) => file.name ?? 'file',
      signRequest,
    })

    try {
      const id = uppy.addFile({
        name: 'avatar.png',
        type: 'image/png',
        data: new Blob([new Uint8Array(1024)], { type: 'image/png' }),
      })

      const result = await uppy.upload()

      expect(signRequest).toHaveBeenCalledTimes(1)
      expect(result?.successful).toHaveLength(1)
      expect(result?.failed).toHaveLength(0)
      expect(uppy.getFile(id).response?.uploadURL).toBe(
        'https://test-bucket.s3.us-east-1.amazonaws.com/avatar.png',
      )
    } finally {
      uppy.destroy()
    }
  })
})
```

For direct-signing multipart tests (`shouldUseMultipart: true`), return S3 XML
responses for `POST` (create/complete multipart), `PUT` (upload part with an
`ETag` header), `GET` (`ListPartsResult` when testing resume), and `DELETE`
(when testing cancellation/abort) in your MSW handlers. If you use
`companionEndpoint` instead of direct signing, Companion ignores
`generateObjectKey` and coordinates uploads through its own JSON endpoints (and
presigned form `POST` for single-part uploads), so mock both those Companion
routes and the presigned S3 upload requests (`POST` for single-part, `PUT` for
multipart parts).

## Verifying upload outcomes

- **`await uppy.upload()`:** Inspect `result?.successful` and `result?.failed`
  (note that `upload()` resolves rather than rejecting on individual file HTTP
  errors; failed files appear in `result?.failed` with `file.error` set).
- **Events:** Attach spies (`vi.fn()`) to `upload-progress`, `upload-success`,
  `upload-error`, and `restriction-failed`.
- **Retries:** Disable or shorten retries in unit tests (`shouldRetry: () => false`
  on `@uppy/xhr-upload`, `retryDelays: []` on `@uppy/tus`) so error-path tests
  finish immediately. Note that `@uppy/aws-s3` always retries `429` and `5xx`
  responses three times (no `shouldRetry` option), so return a non-`429` `4xx`
  status (such as `400` or `403`) or use fake timers for fast `AwsS3` error
  tests.
