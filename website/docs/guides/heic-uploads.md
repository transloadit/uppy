---
sidebar_position: 15
description: Accept and convert iPhone HEIC and HEIF photo uploads in Uppy without broken browser previews, sharp decode errors, sideways EXIF rotation, or leaked GPS metadata.
---

# Handle iPhone HEIC and HEIF photo uploads

iPhones save photos as HEIC (`.heic` / `.heif`) by default, using HEVC
compression to cut file sizes roughly in half compared to JPEG. That saves
storage on the phone, but it breaks many web upload pipelines once real users
start uploading photos from Apple devices.

## Why HEIC uploads break web apps

1. **Chrome and Firefox cannot display HEIC natively.** Safari 17+ renders
   HEIC, while Chrome and Firefox do not (largely due to HEVC patent
   licensing). Client-side `<img>` previews and thumbnails show up blank or
   broken unless the UI falls back to an icon.
2. **Server image libraries often reject HEIC by default.** Prebuilt `sharp`
   binaries omit HEIC/HEVC decoding for patent-licensing reasons, so an image
   resize route that works on JPEG and PNG throws on an iPhone photo.
3. **iOS conversion hides the bug during testing.** iOS Safari often transcodes
   photos to JPEG when the file input’s `accept` attribute only allows JPEG/PNG.
   Photos arriving from AirDrop, macOS, email, cloud storage, or the iOS Files
   app can still arrive as raw `.heic` bytes instead. Adding `.heic` or
   `image/heic` to `accept` can also cause iOS to hand over the original HEIC
   instead of transcoding it.
4. **EXIF orientation and GPS metadata can leak through.** Phone photos often
   carry EXIF rotation flags and optional GPS coordinates. Re-serving or
   naively processing them produces sideways images and can expose the user’s
   location.
5. **Native HEIF decoders expand your server attack surface.** Decoding
   untrusted `.heic` bytes with `libheif` in your main application process puts
   native C/C++ image parsers directly on your web servers, so transcoding
   should run in an isolated worker or managed media pipeline.

## Recommended: convert and strip metadata with Uppy + Transloadit

If you want HEIC photos accepted from every browser, converted to JPEG or WebP,
auto-oriented, stripped of EXIF/GPS metadata, and stored in your own S3, R2, or
GCS bucket without maintaining `libheif` workers yourself, pair Uppy with
[`@uppy/transloadit`](/docs/transloadit).

Note that server-side stripping protects the stored output JPEG or WebP:
Transloadit still receives the original uploaded photo (including any EXIF or
GPS metadata it contains) in order to transcode and strip it.

### 1. Create a Transloadit Template

Configure a [Transloadit Template][first-app] with [`/image/resize`][image-resize]
to convert incoming HEIC/HEIF photos, normalize EXIF orientation, strip metadata
(including GPS), and export the result to your private bucket (for example with
[`/s3/store`][s3-robot]):

```json
{
  "steps": {
    "convert": {
      "use": ":original",
      "robot": "/image/resize",
      "width": 2048,
      "height": 2048,
      "resize_strategy": "fit",
      "zoom": false,
      "format": "jpg",
      "strip": true
    },
    "exported": {
      "use": "convert",
      "robot": "/s3/store",
      "credentials": "my_s3_credentials",
      "acl": "bucket-default",
      "result": true
    }
  }
}
```

- `/image/resize` auto-orients images according to EXIF orientation by default,
  `"zoom": false` prevents upscaling smaller photos, and `"strip": true`
  removes EXIF and GPS tags from the output JPEG (replace `"format": "jpg"`
  with `"webp"` if your app serves WebP).
- Setting `"acl": "bucket-default"` on `/s3/store` avoids Transloadit’s default
  `public-read` ACL, keeping user photos private in buckets with S3 Block
  Public Access enabled; serve them through presigned URLs or your own CDN.

### 2. Upload with Uppy and signed Assembly options

Sign the Template options on your server as shown in the
[Uppy + Transloadit guide](/docs/guides/uppy-transloadit), then allow HEIC and
HEIF files in Uppy:

```ts
import Uppy from '@uppy/core'
import Dashboard from '@uppy/dashboard'
import Transloadit from '@uppy/transloadit'

import '@uppy/core/css/style.min.css'
import '@uppy/dashboard/css/style.min.css'

const uppy = new Uppy({
  restrictions: {
    allowedFileTypes: [
      'image/jpeg',
      'image/png',
      'image/webp',
      '.heic',
      '.heif',
      '.hif',
    ],
  },
})
  .use(Dashboard, { inline: true, target: '#uppy' })
  .use(Transloadit, {
    waitForEncoding: true,
    async assemblyOptions() {
      const res = await fetch('/api/transloadit-params', { method: 'POST' })
      if (!res.ok) throw new Error(`Could not sign upload (${res.status})`)
      return res.json()
    },
  })

uppy.on('transloadit:complete', (assembly) => {
  if (assembly.ok !== 'ASSEMBLY_COMPLETED') return
  const exported = assembly.results?.exported ?? []
  console.log(
    'Stored objects:',
    exported.map((file) => file.name),
  )
})
```

With `waitForEncoding: true`, Uppy uploads the smaller original HEIC over
resumable tus and resolves once the oriented, metadata-stripped JPEG has been
exported to your bucket. If you mark `convert` with `"result": true` for an
immediate preview, remember that Transloadit’s `convert` result `ssl_url` is
temporary (about 24 hours) — persist your exported bucket key instead.

## Self-hosted: upload originals to S3, R2, or tus and transcode asynchronously

If you upload directly to your own bucket with [`@uppy/aws-s3`](/docs/aws-s3)
or [`@uppy/tus`](/docs/tus):

1. **Allow HEIC extensions alongside standard raster types.** Some browsers
   report an empty MIME type or `application/octet-stream` for `.heic` files,
   so include the extensions in `allowedFileTypes`:

   ```ts
   const uppy = new Uppy({
     restrictions: {
       allowedFileTypes: [
         'image/jpeg',
         'image/png',
         'image/webp',
         '.heic',
         '.heif',
         '.hif',
       ],
     },
   })
   ```

2. **Expect icon fallbacks for local HEIC previews in all browsers.**
   [`@uppy/dashboard`](/docs/dashboard) and
   [`@uppy/components`](/docs/react#headless-components) explicitly allowlist
   web raster formats (`jpeg`, `png`, `gif`, `webp`, `avif`, `bmp`) and skip
   local HEIC thumbnail generation in every browser (including Safari), showing
   a file icon rather than a broken image tag.
3. **Do not rely on `@uppy/compressor` to convert HEIC.**
   [`@uppy/compressor`](/docs/compressor) uses the browser’s native image
   decoder and `<canvas>`. Files arriving as `application/octet-stream` are
   skipped silently, and `image/heic` files that the browser cannot decode log
   a warning and upload the untouched original file instead. See
   [Compress and resize images before upload](/docs/guides/compress-resize-before-upload#when-you-get-the-original-file-back).
4. **Transcode in an isolated server worker.** Trigger an async job (for
   example from S3/R2 object-created events or your upload completion webhook)
   in a sandboxed container running `libheif` / ImageMagick / `libvips` built
   with HEIF support. Convert to JPEG or WebP, apply EXIF orientation, strip
   EXIF/GPS tags, and validate file headers by magic bytes rather than trusting
   the client MIME type or extension.

## Client-side vs. server-side conversion tradeoffs

Converting HEIC in the browser with a WebAssembly decoder (such as `libheif` /
`heic-to`) is only necessary when users must preview or crop `.heic` photos
inside Chrome or Firefox _before_ uploading. Keep these tradeoffs in mind
before adding a browser-side decoder:

| Factor | Server-side / Transloadit | Client-side WASM decoder |
| --- | --- | --- |
| **Bundle size** | Zero extra JS/WASM in browser | Often ~800 KB+ gzipped decoder chunk |
| **Mobile memory (24–48 MP photos)** | Handled off-device | High canvas/RAM pressure on phones |
| **Upload payload size** | Smaller original HEIC uploaded | Converted JPEG is often 50–70% larger |
| **Pre-upload preview & crop in Chrome/Firefox** | After upload completes | Available before upload |
| **Licensing & codec maintenance** | Managed on server | Must review decoder license (e.g. LGPL `libheif`) and keep codec patched |

## Checklist for reliable HEIC uploads

- **Check your `accept` list on iOS:** if you do not need raw HEIC files and
  only accept `image/jpeg`, `image/png`, `image/webp`, iOS Safari often
  transcodes picker selections for you, while desktop/AirDrop/Files uploads
  still need server-side HEIC handling or a clear error message.
- **Always validate and re-encode on the server:** never trust `file.type` or
  `.heic` extensions alone, and do not assume client-side compression stripped
  GPS coordinates.
- **Normalize orientation and strip EXIF:** bake EXIF rotation into pixel data
  and drop GPS and camera metadata before publishing user photos.
- **Account for size growth:** converting a typical 3 MB HEIC to JPEG can
  produce a 5 MB+ file unless you also cap dimensions (for example 2048 px or
  4096 px).

[first-app]: https://transloadit.com/docs/getting-started/my-first-app/
[image-resize]: https://transloadit.com/services/image-manipulation/image-resize/
[s3-robot]: https://transloadit.com/services/file-exporting/s3-store/
