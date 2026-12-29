---
sidebar_position: 10
description: Resize and compress images in the browser before upload with @uppy/compressor, avoid mobile memory crashes, and combine cropping with compression.
---

# Compress and resize images before upload

Modern phone cameras routinely produce 5 to 15 MB photos at 4000+ pixels wide.
Adding [`@uppy/compressor`](/docs/compressor) to Uppy resizes and re-encodes
images in the browser before bytes hit your network or object storage, without
requiring `@uppy/dashboard`.

## Headless React setup

Install Uppy Core, the Compressor plugin, the React bindings, and one uploader
plugin (for example [`@uppy/aws-s3`](/docs/aws-s3) or [`@uppy/tus`](/docs/tus)):

```shell
npm install @uppy/core @uppy/compressor @uppy/react @uppy/aws-s3
```

Create and destroy the `Uppy` instance inside `useEffect` so React StrictMode
does not leak listeners or timers, and pass `maxWidth`, `quality`, and `limit`
to `Compressor`:

```tsx title="PhotoUploader.tsx"
'use client'

import AwsS3 from '@uppy/aws-s3'
import Compressor from '@uppy/compressor'
import Uppy from '@uppy/core'
import {
  Dropzone,
  FilesList,
  UploadButton,
  UppyContextProvider,
} from '@uppy/react'
import { useEffect, useState } from 'react'

import '@uppy/react/css/style.css'

export function PhotoUploader() {
  const [uppy, setUppy] = useState<Uppy | null>(null)

  useEffect(() => {
    const instance = new Uppy({
      restrictions: {
        allowedFileTypes: ['image/jpeg', 'image/png', 'image/webp'],
      },
    })
      .use(Compressor, {
        maxWidth: 2048,
        quality: 0.8,
        limit: 2,
      })
      .use(AwsS3, {
        async signRequest(request) {
          const res = await fetch('/api/s3/sign', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(request),
          })
          if (!res.ok) {
            throw new Error(`Could not sign upload (${res.status})`)
          }
          return res.json()
        },
      })

    setUppy(instance)
    return () => instance.destroy()
  }, [])

  if (!uppy) return null

  return (
    <UppyContextProvider uppy={uppy}>
      <Dropzone note="Photos are resized to 2048 px wide before upload" />
      <FilesList imageThumbnail />
      <UploadButton />
    </UppyContextProvider>
  )
}
```

The `/api/s3/sign` route receives Uppy’s `signRequest` payload (`method`, `key`,
and optional `contentType`, `uploadId`, and `partNumber`) and returns a
presigned URL. Authenticate requests to `/api/s3/sign` and validate object keys,
MIME types, and file sizes on your server; Uppy’s client-side `restrictions` are
for UX only, and restricting to explicit raster types (`image/jpeg`,
`image/png`, `image/webp`) instead of `image/*` avoids accepting `image/svg+xml`
uploads that can introduce stored XSS if served inline. See
[`@uppy/aws-s3` `signRequest`](/docs/aws-s3#signrequestrequest)
and the [Node S3 signing example](https://github.com/transloadit/uppy/blob/main/examples/aws-nodejs/routes/presign.ts)
for a complete server handler, and
[Bucket and CORS setup](/docs/aws-s3#bucket-and-cors-setup) for the required
bucket CORS configuration. If uploads fail with CORS, signed-URL, or
empty-MIME-type errors, see
[Troubleshooting uploads](./troubleshooting-uploads.md). To style these headless
components with Tailwind CSS or build a custom `shadcn/ui` uploader, see
[Custom upload UI with Tailwind CSS and shadcn/ui](./headless-tailwind-shadcn.md).

Common options passed through to Compressor.js:

- `maxWidth` / `maxHeight` (default `Infinity`): shrinks images that exceed the
  limit while preserving aspect ratio and leaving smaller images untouched.
- `quality` (default `0.6`): applies to `image/jpeg` and `image/webp` (note that
  Safari’s `canvas.toBlob(..., 'image/webp')` falls back to lossless PNG, so
  `quality` has no effect for WebP encoding in Safari). A value
  between `0.75` and `0.85` is a practical starting point for user photos; test
  with your own images to pick the right trade-off between visual fidelity and
  file size.
- `checkOrientation` (default `true`): auto-rotates JPEGs using their EXIF
  orientation tag so phone photos upload right-side up.
- `convertSize` (default `5000000`, 5 MB): PNGs larger than 5 MB are converted
  to JPEG by default (`convertTypes: ['image/png']`). Set
  `convertSize: Infinity` if you need to keep PNG transparency.

`@uppy/compressor` runs automatically when `uppy.upload()` is called and emits
`compressor:complete` once compression finishes.

## Prevent memory crashes on large photo batches

If your app crashes or reloads the tab when a user selects four or five large
phone photos at once, lower `limit`:

```ts
uppy.use(Compressor, {
  maxWidth: 2048,
  quality: 0.8,
  limit: 1,
})
```

`@uppy/compressor` compresses up to 10 images in parallel by default
(`limit: 10`). For each active job, the browser decodes the full source image
into an uncompressed RGBA bitmap in memory (roughly 48 MB for a single
12-megapixel 4000 × 3000 photo) and allocates a `<canvas>` for the output image
plus encoding buffers. Running four or five of those jobs at the same time can
exhaust tab memory on iOS Safari and other mobile browsers.

Setting `limit: 2` (or `limit: 1` for mobile-heavy flows) keeps peak memory
bounded while photos compress one or two at a time before upload.

## Avatar flow: crop first, then compress

For profile photos and avatars, let the user crop first with
[`@uppy/image-editor`](/docs/image-editor), then let `@uppy/compressor` resize
and compress the cropped result before upload.

```shell
npm install @uppy/core @uppy/image-editor @uppy/compressor @uppy/react @uppy/aws-s3
```

```tsx title="AvatarUploader.tsx"
'use client'

import AwsS3 from '@uppy/aws-s3'
import Compressor from '@uppy/compressor'
import Uppy, { type UppyFile } from '@uppy/core'
import ImageEditor from '@uppy/image-editor'
import {
  Dropzone,
  FilesList,
  UploadButton,
  UppyContextProvider,
  useImageEditor,
} from '@uppy/react'
import { useEffect, useState } from 'react'

import '@uppy/react/css/style.css'
import '@uppy/react/css/image-editor.css'

function AvatarCropModal({
  file,
  onClose,
}: {
  file: UppyFile<any, any>
  onClose: () => void
}) {
  const editor = useImageEditor({ file })
  const [saving, setSaving] = useState(false)
  const rotateProps = editor.getRotateButtonProps(90)
  const resetProps = editor.getResetButtonProps()
  const cancelProps = editor.getCancelButtonProps({ onClick: onClose })
  const saveProps = editor.getSaveButtonProps({
    onClick: () => setSaving(true),
  })

  return (
    <div>
      <div>
        <img
          {...editor.getImageProps()}
          style={{ display: 'block', maxWidth: '100%' }}
        />
      </div>
      <div>
        <button {...rotateProps} disabled={rotateProps.disabled || saving}>
          Rotate
        </button>
        <button {...resetProps} disabled={resetProps.disabled || saving}>
          Reset
        </button>
        <button {...cancelProps} disabled={cancelProps.disabled || saving}>
          Cancel
        </button>
        <button {...saveProps} disabled={saveProps.disabled || saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  )
}

export function AvatarUploader() {
  const [uppy, setUppy] = useState<Uppy | null>(null)
  const [editing, setEditing] = useState<UppyFile<any, any> | null>(null)

  useEffect(() => {
    const instance = new Uppy({
      restrictions: {
        maxNumberOfFiles: 1,
        allowedFileTypes: ['image/jpeg', 'image/png', 'image/webp'],
      },
    })
      .use(ImageEditor, {
        quality: 0.9,
        cropperOptions: {
          aspectRatio: 1,
          initialAspectRatio: 1,
        },
      })
      .use(Compressor, {
        maxWidth: 512,
        maxHeight: 512,
        quality: 0.8,
        limit: 1,
      })
      .use(AwsS3, {
        async signRequest(request) {
          const res = await fetch('/api/s3/sign', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(request),
          })
          if (!res.ok) {
            throw new Error(`Could not sign upload (${res.status})`)
          }
          return res.json()
        },
      })

    instance.on('file-editor:complete', () => setEditing(null))

    setUppy(instance)
    return () => instance.destroy()
  }, [])

  if (!uppy) return null

  return (
    <UppyContextProvider uppy={uppy}>
      {editing ? (
        <AvatarCropModal
          key={editing.id}
          file={editing}
          onClose={() => setEditing(null)}
        />
      ) : (
        <>
          <Dropzone />
          <FilesList
            imageThumbnail
            editFile={(file) => {
              if (Object.keys(uppy.getState().currentUploads).length > 0) {
                return
              }
              const current = uppy.getFile(file.id)
              if (
                current &&
                !current.progress?.uploadComplete &&
                uppy.getPlugin('ImageEditor')?.canEditFile(current)
              ) {
                setEditing(current)
              }
            }}
          />
          <UploadButton />
        </>
      )}
    </UppyContextProvider>
  )
}
```

Set a higher `quality` on `ImageEditor` (such as `0.9`, compared to its `0.8`
default) so the crop step does not introduce visible artifacts before
`Compressor` performs the final resize and encode. Setting both `aspectRatio: 1`
and `initialAspectRatio: 1` keeps the square crop locked even if the user clicks
**Reset**. The `/api/s3/sign` handler follows the same
[`signRequest`](/docs/aws-s3#signrequestrequest) contract as the photo uploader
above.

### How pipeline and preprocessor ordering works

`@uppy/image-editor` is an interactive editor, not a preprocessor: when the user
clicks **Save**, `ImageEditor.save()` encodes the cropped canvas asynchronously
via `canvas.toBlob`, replaces `file.data` in Uppy’s state with the cropped
`File`, and emits `file-editor:complete`. Replacing the upload controls with the
crop modal while `editing` is set, disabling the modal buttons until
`file-editor:complete` fires, and ignoring `editFile` while `currentUploads` is
nonempty (or after `uploadComplete`) keeps cropping and uploading mutually
exclusive so `uppy.upload()` always compresses and sends the cropped file.

When `uppy.upload()` runs, Uppy executes three stages in order:

1. Every registered preprocessor (`#preProcessors`)
2. Every registered uploader (`#uploaders`)
3. Every registered postprocessor (`#postProcessors`)

Uppy stores `#preProcessors` in a `Set` and awaits each function sequentially in
insertion order. If you combine `@uppy/compressor` with another preprocessor
(such as a custom format converter or watermark plugin), register that
preprocessor with `.use(...)` or `uppy.addPreProcessor(...)` before
`.use(Compressor)` so `@uppy/compressor` receives the transformed file.

## When you get the original file back

`@uppy/compressor` does not guarantee that every uploaded image was re-encoded.
In several cases Uppy uploads the original file unchanged (see
[When you get the original file back](/docs/compressor#when-you-get-the-original-file-back)
in the Compressor reference):

- `strict: true` (the default): when the compressed output is larger than the
  original, Compressor.js silently returns the original file, provided
  `retainExif` is `false`, `mimeType` is unchanged, and none of these dimension
  overrides apply: `maxWidth` or `maxHeight` smaller than the image’s natural
  dimensions, or `width`, `height`, `minWidth`, or `minHeight` larger than its
  natural dimensions. Downscaling with `width` or `height` alone does not bypass
  this guard.
- Canvas failure: if `canvas.toBlob` returns `null`, Compressor.js returns the
  original file regardless of `strict`.
- Unsupported formats: formats the browser cannot decode natively (such as HEIC
  in browsers without native HEIC support) cause Compressor.js to throw.
  `@uppy/compressor` catches the error, logs a warning, and leaves the original
  file in the upload. See
  [Handle iPhone HEIC and HEIF photo uploads](/docs/guides/heic-uploads) for
  converting HEIC reliably with Transloadit or a server-side worker.
- Remote files: files imported through [Companion](/docs/companion)
  (`file.isRemote`) are skipped because their bytes never pass through the
  browser.
- Non-image files: any file whose MIME type does not start with `image/` is
  skipped.

`compressor:complete` includes files where Compressor.js resolved with the
original file, and omits skipped or errored files.

### Do not rely on client compression for EXIF stripping or hard limits

Although `retainExif` defaults to `false` (so canvas re-encoding drops EXIF tags
when compression succeeds), any of the fallback cases above uploads the
untouched original file with its EXIF metadata (including GPS coordinates) still
intact. If privacy, security, or storage rules require stripped EXIF, maximum
dimensions, or a specific image format, enforce and re-encode them on your
server or processing pipeline.

## `@uppy/compressor` vs. `browser-image-compression`

[`browser-image-compression`](https://www.npmjs.com/package/browser-image-compression)
compresses images on its own and does not handle uploads. Choose based on how
much upload infrastructure your app needs:

- Use `browser-image-compression` on its own when you have a single-file form
  posting to an existing `fetch()` endpoint, want built-in Web Worker offloading
  (`useWebWorker: true`), or want iterative re-encoding toward a target byte cap
  (`maxSizeMB`) without adopting an upload manager.
- Use `@uppy/compressor` inside Uppy when you already want Uppy’s upload
  pipeline: resumable transfers with [`@uppy/tus`](/docs/tus), direct presigned
  and multipart uploads to S3 or R2 with [`@uppy/aws-s3`](/docs/aws-s3),
  multi-file queues with per-file progress, restrictions, or interactive
  cropping with [`@uppy/image-editor`](/docs/image-editor).

If you want Uppy’s upload pipeline together with `browser-image-compression`’s
Web Worker or `maxSizeMB` behavior, call `browser-image-compression` inside a
custom `uppy.addPreProcessor(...)` function instead of installing
`@uppy/compressor`.
