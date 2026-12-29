---
name: uppy
description: Integrate, configure, migrate, or debug Uppy v6, the open source JavaScript file uploader, in React, Next.js, Vue, Svelte, Angular, or vanilla JS. Use when adding file uploads to an app, such as direct browser uploads to Amazon S3, Cloudflare R2, or MinIO with @uppy/aws-s3, resumable tus uploads to tusd or Supabase Storage with @uppy/tus, Vercel Blob or plain HTTP uploads with @uppy/xhr-upload, the Dashboard UI, headless components and hooks, Tailwind CSS and shadcn/ui registry components, Companion remote sources such as Google Drive and Dropbox, image compression before upload, or Transloadit processing. Also use when upgrading from Uppy 5, or when fixing missing CSS exports, removed @uppy/aws-s3 options, presigned URL failures, or Companion CORS errors.
license: MIT
---

# Uppy

Uppy is a modular, MIT-licensed file uploader for the browser. You create one
`Uppy` instance, add exactly one uploader plugin, and add UI or source plugins
around it. This skill covers Uppy 6. Many examples online target Uppy 3 to 5 and
use APIs that no longer exist; prefer the rules below over older snippets.

## Choose packages

Pick one uploader:

| Goal                                                          | Package             |
| ------------------------------------------------------------- | ------------------- |
| Upload straight to S3, Cloudflare R2, MinIO, Spaces           | `@uppy/aws-s3`      |
| Resumable uploads (tusd, `@tus/server`, Supabase Storage)     | `@uppy/tus`         |
| Plain HTTP `POST`/`PUT` to your server, Vercel Blob, PHP      | `@uppy/xhr-upload`  |
| Upload and process (resize, transcode, thumbnails) via a host | `@uppy/transloadit` |

- `@uppy/aws-s3` is the uploader for S3 and S3-compatible storage. `@uppy/s3`
  (experimental) browses, imports, and optionally manages existing files in a
  bucket; it is not an uploader. Do not install `@uppy/s3` when you want to
  upload.
- `@uppy/aws-s3-multipart` is gone. Multipart is built into `@uppy/aws-s3` and
  kicks in automatically for files larger than 100 MiB (`shouldUseMultipart`).
- One core: `@uppy/utils`, `@uppy/store-default`, `@uppy/companion-client`, and
  `@uppy/provider-views` were merged into `@uppy/core`. Import from
  `@uppy/core/utils`, `@uppy/core/store-default`, `@uppy/core/companion-client`,
  and `@uppy/core/provider-views`. Never install the deprecated standalone
  packages.
- `@uppy/instagram` was removed in Uppy 6. There is no replacement.

## CSS and subpath imports

Import only paths that exist in each package’s `exports` map:

- Core and UI plugins (`@uppy/core`, `@uppy/dashboard`, `@uppy/status-bar`,
  `@uppy/webcam`, `@uppy/image-editor`, `@uppy/drag-drop`,
  `@uppy/screen-capture`, `@uppy/audio`) export `./css/style.min.css` and
  `./css/style.css`.
- Never use legacy `/dist/` paths. `@uppy/core/dist/style.min.css` is not
  exported and fails to resolve.
- Headless and framework packages (`@uppy/components`, `@uppy/react`,
  `@uppy/vue`, `@uppy/svelte`) export only `./css/style.css` and
  `./css/image-editor.css`. There is no `.min.css` in these packages.
- `@uppy/angular` exports no CSS. Import `@uppy/core/css/style.css` and
  `@uppy/dashboard/css/style.css` in your global styles.
- Provider-views CSS lives at `@uppy/core/provider-views/css/style.min.css`. It
  is already bundled in `@uppy/dashboard/css/style.min.css`.
- The Dashboard, DashboardModal, and StatusBar wrappers live on subpaths:
  `@uppy/react/dashboard`, `@uppy/react/dashboard-modal`,
  `@uppy/react/status-bar` (same for `@uppy/vue/…` and `@uppy/svelte/…`). Write
  `import Dashboard from '@uppy/react/dashboard'`, never
  `import { Dashboard } from '@uppy/react'`. Install `@uppy/dashboard` or
  `@uppy/status-bar` as well; they are peer dependencies.
- Dashboard option: `hideProgressDetails` (default `false`, so remaining size
  and time are shown). `showProgressDetails` belongs to standalone
  `@uppy/status-bar` only.

```js
import Uppy from '@uppy/core'
import Dashboard from '@uppy/dashboard'
import Tus from '@uppy/tus'

import '@uppy/core/css/style.min.css'
import '@uppy/dashboard/css/style.min.css'

const uppy = new Uppy()
  .use(Dashboard, { inline: true, target: '#uppy' })
  .use(Tus, { endpoint: 'https://tusd.tusdemo.net/files/' })
```

## Framework lifecycle

- Always `new Uppy()`, never `Uppy()`.
- Never construct `new Uppy()` in a React render body or a lazy `useState`
  initializer: `new Uppy()` attaches `window` listeners and a timer, so React
  StrictMode’s double-invoked initializer leaks the discarded instance. Create
  the instance inside `useEffect`, store it in `useState<Uppy | null>(null)`,
  and return `() => instance.destroy()` (or lift a long-lived instance to a
  module or provider).
- Mark Next.js App Router components that touch Uppy with `'use client'`.
- Change options on a live instance with `uppy.setOptions({...})` or
  `uppy.getPlugin('Tus')?.setOptions({...})` instead of recreating it.
- Clean up with `uppy.destroy()` when the owner unmounts. Vue:
  `onBeforeUnmount(() => uppy.destroy())`. Angular: call `this.uppy.destroy()`
  in `ngOnDestroy()`.

## Headless components and hooks

Wrap everything in `<UppyContextProvider uppy={uppy}>`.

- Shared components (`@uppy/react`, `@uppy/vue`, `@uppy/svelte`): `Dropzone`,
  `FilesList`, `FilesGrid`, `UploadButton`, `Thumbnail`, `ProviderIcon`.
- Shared hooks and composables (`@uppy/react`, `@uppy/vue`, `@uppy/svelte`):
  `useDropzone`, `useFileInput`, `useWebcam`, `useScreenCapture`,
  `useImageEditor`, `useRemoteSource`, `useGooglePicker`.
- React-only hooks (`@uppy/react` only; do not import them from `@uppy/vue` or
  `@uppy/svelte`): `useUppyState`, `useUppyEvent`, `useUppyContext`, and the
  experimental `useS3Manager`.

```tsx
'use client'

import Uppy from '@uppy/core'
import {
  Dropzone,
  FilesList,
  UploadButton,
  UppyContextProvider,
} from '@uppy/react'
import Tus from '@uppy/tus'
import { useEffect, useState } from 'react'

import '@uppy/react/css/style.css'

export function Uploader() {
  const [uppy, setUppy] = useState<Uppy | null>(null)

  useEffect(() => {
    const instance = new Uppy().use(Tus, {
      endpoint: 'https://tusd.tusdemo.net/files/',
    })
    setUppy(instance)
    return () => instance.destroy()
  }, [])

  if (!uppy) return null

  return (
    <UppyContextProvider uppy={uppy}>
      <Dropzone />
      <FilesList />
      <UploadButton />
    </UppyContextProvider>
  )
}
```

### `shadcn/ui` registry

For React or Next.js apps already using `shadcn/ui`, install copy-pasteable
Uppy 6 components directly from Uppy’s static registry at
`https://uppy.io/r/registry.json`:

```shell
npx shadcn@latest add https://uppy.io/r/s3-uploader.json
```

Available items (replace `s3-uploader` in the URL). All four install
`@uppy/core`, `@uppy/react`, `lucide-react`, and the `shadcn/ui` `Button` and
`Progress` components; the uploader blocks also pull in `UppyDropzone` and
their Uppy plugins:

- `dropzone`: `UppyDropzone` (`@/components/uppy-dropzone`) — drop area, file
  list or thumbnail grid (`layout="grid"`), per-file progress, retry, cancel,
  clear, and pause/resume when supported by the uploader; pass your own `Uppy`
  instance.
- `image-uploader`: `ImageUploader` (`@/components/image-uploader`) +
  `UppyDropzone` (`@uppy/compressor`, `@uppy/xhr-upload`) — thumbnail-grid
  image uploader. Pass an HTTP `endpoint` for `@uppy/xhr-upload` (expects JSON
  by default, or pass `getResponseData`) with raster defaults (`image/jpeg`,
  `image/png`, `image/webp`) and `@uppy/compressor` compression, or pass your
  own `Uppy` instance (configure `restrictions` and `@uppy/compressor` on that
  instance for S3, R2, or tus).
- `s3-uploader`: `S3Uploader` (`@/components/s3-uploader`) + `UppyDropzone`
  (`@uppy/aws-s3`) — direct S3/R2 single-part and multipart uploads via a
  configurable server signing route (`signEndpoint`, `/api/s3/sign` by default).
  The CLI does not install the signing route: create `POST /api/s3/sign`
  implementing the `signRequest` contract below and configure bucket CORS.
- `tus-uploader`: `TusUploader` (`@/components/tus-uploader`) + `UppyDropzone`
  (`@uppy/tus`) — resumable uploads against a required tus `endpoint` (changing
  `endpoint` recreates the Uppy instance and drops queued files).

## `@uppy/aws-s3` in Uppy 6

Configure exactly one of three mutually exclusive signing modes. All three work
with S3-compatible services (R2, MinIO, DigitalOcean Spaces).

1. **`signRequest`** (recommended default). Uppy performs the S3 calls; your
   server only presigns. The function receives one request and returns
   `{ url, key?, headers?, fields? }`:
   - `PutObject`: `{ method: 'PUT', key, contentType? }`
   - `CreateMultipartUpload`: `{ method: 'POST', key }`
   - `UploadPart`: `{ method: 'PUT', key, uploadId, partNumber }`
   - `CompleteMultipartUpload` (`POST`), `AbortMultipartUpload` (`DELETE`),
     and `ListParts` (`GET`, with optional `partNumberMarker` on pages after the
     first) also carry `uploadId`.
2. **`getCredentials` + `s3Endpoint`**: client-side SigV4 with temporary
   credentials. `getCredentials()` must return `{ credentials, region }`;
   `region` is required by the `CredentialsResponse` type.
3. **`companionEndpoint`**: Companion signs. The 5.x `endpoint` option maps to
   `companionEndpoint`, **not** `s3Endpoint`. Remote source plugins such as
   `@uppy/dropbox` still use `companionUrl`.

```js
import AwsS3 from '@uppy/aws-s3'

uppy.use(AwsS3, {
  async signRequest(request) {
    const res = await fetch('/api/s3/sign', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    })
    if (!res.ok) throw new Error(`Signing failed (${res.status})`)
    return res.json() // { url, key?, headers? }
  },
})
```

The bucket needs a CORS rule that allows your origin, permits the `GET`, `PUT`, `POST`, and `DELETE` methods,
includes `content-type` (plus any header your `signRequest` returns) in
`AllowedHeaders`, and exposes `ETag` and `Location` in `ExposeHeaders`.

Removed in Uppy 6 (do not generate these): `getUploadParameters`,
`createMultipartUpload`, `signPart`, `listParts`, `completeMultipartUpload`,
`abortMultipartUpload`, `getTemporarySecurityCredentials`, `uploadPartBytes`,
`retryDelays`, `endpoint`, `companionUrl`, `headers`, `cookiesRule`, and the
whole `@uppy/aws-s3-multipart` package.

## Resumable uploads, Companion, and Transloadit

- `@uppy/tus` is Uppy’s tus client. It wraps `tus-js-client` and works with
  `tusd`, `@tus/server`, Supabase Storage, and Transloadit. Use it instead of
  calling `tus-js-client` yourself in a web app.
- Companion is the server for remote sources (Google Drive, Dropbox, OneDrive,
  URL import). Uppy 6 clients require Companion 7 or later, which hands OAuth
  tokens over a WebSocket.
- Companion 7 runs on Express 5, needs `corsOrigins` set explicitly (it throws
  on a missing value or `'*'`; the standalone server reads
  `COMPANION_CLIENT_ORIGINS`), and needs
  `companion.socket(server, companionOptions)` with the same options object you
  pass to `companion.app()`.
- `@uppy/transloadit`: never put `TRANSLOADIT_SECRET` in client code, and don’t
  send unsigned assembly params from the browser. Pass `assemblyOptions` as an
  async function that calls your server, which returns signed
  `{ params, signature }`.

```js
import Transloadit from '@uppy/transloadit'

uppy.use(Transloadit, {
  async assemblyOptions() {
    const res = await fetch('/api/transloadit-params', { method: 'POST' })
    if (!res.ok) throw new Error(`Could not prepare upload (${res.status})`)
    return res.json() // { params, signature }
  },
})
```

## Debugging checklist

- `Package subpath './dist/style.min.css' is not defined`: switch to
  `./css/style.min.css` (or `./css/style.css` for framework packages).
- Uploads restart or files vanish on every render: the Uppy instance is being
  recreated. Move creation into `useEffect` (with `instance.destroy()` in its
  cleanup) or into a persistent provider.
- S3 or R2 rejects the presigned `PUT` (`400`, `403`, or
  `SignatureDoesNotMatch`): check the region (R2 expects `auto`), `s3:PutObject`
  permissions, that returned `headers` match what the URL was signed with, and
  that the presigned URL has not expired. A bucket CORS failure shows up as a
  network error (`S3NetworkError`) instead.
- Multipart fails at the first part with `NoSuchUpload`: your server changed the
  object key on a request that carries an `uploadId`, or signed it for a
  different bucket. Return the new `key` only from the request that creates the
  upload, and sign later requests for the key they arrive with.
- Companion CORS or OAuth popup never resolves: confirm `corsOrigins` includes
  your app origin and that Companion is version 7 or later.

## Reference

- Documentation index for agents: [llms.txt](https://uppy.io/llms.txt)
- [Custom upload UI with Tailwind CSS and shadcn/ui](https://uppy.io/docs/guides/headless-tailwind-shadcn.md)
- [Direct multipart uploads to Cloudflare R2 and AWS S3](https://uppy.io/docs/guides/cloudflare-r2-s3-multipart.md)
- [Next.js uploads to S3 or Cloudflare R2](https://uppy.io/docs/guides/nextjs-s3.md)
- [Resumable uploads to Supabase Storage](https://uppy.io/docs/guides/supabase-storage.md)
- [Direct uploads to Vercel Blob](https://uppy.io/docs/guides/vercel-blob.md)
- [Handle iPhone HEIC and HEIF photo uploads](https://uppy.io/docs/guides/heic-uploads.md)
- [`@uppy/aws-s3`](https://uppy.io/docs/aws-s3.md)
- [`@uppy/tus`](https://uppy.io/docs/tus.md)
- [Uppy with Transloadit](https://uppy.io/docs/guides/uppy-transloadit.md)
- [Troubleshooting uploads](https://uppy.io/docs/guides/troubleshooting-uploads.md)
- [Migration guides](https://uppy.io/docs/guides/migration-guides.md)
