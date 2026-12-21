---
sidebar_position: 9
description: Build a custom upload UI with Tailwind CSS and shadcn/ui using Uppy’s headless components and React hooks, without @uppy/dashboard.
---

# Custom upload UI with Tailwind CSS and shadcn/ui

You do not need `@uppy/dashboard` to use Uppy. `@uppy/core` manages file state,
restrictions, preprocessing, and retries on its own, and `@uppy/react` gives you
two ways to put a Tailwind CSS or `shadcn/ui` interface on top of it:

- Option A: style Uppy’s headless components (`Dropzone`, `FilesList`,
  `UploadButton`) using `data-uppy-element` and `data-state` attributes.
- Option B: write your own Tailwind and `shadcn/ui` markup using Uppy’s React
  hooks (`UppyContextProvider`, `useDropzone`, `useUppyContext`,
  `useUppyState`, `useUppyEvent`).

Neither installs `@uppy/dashboard` or its stylesheet.

## Install with the shadcn CLI

If your project already uses `shadcn/ui`, you can add a ready-made uploader,
built on the hooks from [Option B](#option-b-copy-paste-shadcnui-uploader-with-hooks),
with the `shadcn` CLI:

```shell
npx shadcn@latest add https://uppy.io/r/s3-uploader.json
```

- `dropzone`: `UppyDropzone`, a drop area with a file list or thumbnail grid
  (`layout="grid"`), per-file progress, and upload, pause/resume, retry, and
  cancel buttons. Pass it your own `Uppy` instance.
- `image-uploader`: `ImageUploader` plus the dropzone in thumbnail grid layout.
  Pass an HTTP `endpoint` for [`@uppy/xhr-upload`](/docs/xhr-upload) with
  raster defaults (`image/jpeg`, `image/png`, `image/webp`) and client-side
  compression via [`@uppy/compressor`](/docs/compressor), or pass your own
  `Uppy` instance (configure `restrictions` and `@uppy/compressor` on that
  instance when using S3, R2, or tus).
- `s3-uploader`: `S3Uploader` plus the dropzone, for direct uploads to S3 or
  Cloudflare R2. It needs a [signing route](/docs/aws-s3#sign-on-your-server),
  at `/api/s3/sign` by default.
- `tus-uploader`: `TusUploader` plus the dropzone, for resumable uploads. It
  needs a [tus server](/docs/tus) `endpoint`.

Replace `s3-uploader` in the URL with the item you want. The CLI installs the
npm dependencies and the `shadcn/ui` `Button` and `Progress` components, and
copies the source into your project for you to edit.

## Install

Install Uppy Core, the React bindings, and one uploader plugin. The examples
below use [`@uppy/aws-s3`](/docs/aws-s3) or [`@uppy/tus`](/docs/tus); swap in
[`@uppy/xhr-upload`](/docs/xhr-upload) if you post files to a plain HTTP
endpoint.

```shell
npm install @uppy/core @uppy/react @uppy/aws-s3
```

Or for resumable uploads with tus:

```shell
npm install @uppy/core @uppy/react @uppy/tus
```

## React StrictMode lifecycle

Create and destroy the `Uppy` instance inside `useEffect`, and render `null` (or
a placeholder) until the instance is ready:

```tsx
const [uppy, setUppy] = useState<Uppy | null>(null)

useEffect(() => {
  const instance = new Uppy()
  setUppy(instance)
  return () => instance.destroy()
}, [])

if (!uppy) return null
```

Do not call `new Uppy()` in a render body or inside a lazy `useState(() => new
Uppy())` initializer. `new Uppy()` attaches `window` listeners and starts a
timer, so React StrictMode’s double-invoked initializer leaks the discarded
instance. In Next.js App Router, add `'use client'` at the top of any component
that creates or uses an `Uppy` instance.

## Option A: style Uppy’s headless components

Wrap `Dropzone`, `FilesList` (or `FilesGrid`), and `UploadButton` inside
`UppyContextProvider`. Each component exposes stable `data-uppy-element`
attributes, and `UploadButton` exposes `data-state` on its action buttons:

| Component / control                                        | `data-uppy-element` | `data-state` values                                         |
| ---------------------------------------------------------- | ------------------- | ----------------------------------------------------------- |
| `<Dropzone />`                                             | `dropzone`          | None                                                        |
| `<FilesList />`                                            | `files-list`        | None                                                        |
| `<FilesGrid />`                                            | `files-grid`        | None                                                        |
| `<Thumbnail />`                                            | `thumbnail`         | None                                                        |
| `<UploadButton />` primary button                          | `upload-button`     | `init`, `ready`, `uploading`, `paused`, `error`, `complete` |
| `<UploadButton />` pause/resume button (resumable only)    | `pause-button`      | `uploading`, `paused`                                       |
| `<UploadButton />` cancel button                           | `cancel-button`     | `uploading`, `paused`                                       |

When a file fails mid-batch, Uppy emits `error` alongside `upload-error`, which
sets `data-state="error"` while the batch is still running before the `complete`
event overwrites it to `data-state="complete"` once the batch finishes (whenever
at least one file succeeded or failed). Clicking the built-in `<UploadButton />`
also only calls `uppy.upload()` when `data-state` is `ready`, so it does nothing
in other states and does not retry failed files on its own. Style
`[data-state='complete']` accordingly, or use Option B when you want a dedicated
retry state driven by per-file `file.error`.

`@uppy/react/css/style.css` (note that `@uppy/react` has no `.min.css` export)
provides baseline styles prefixed with `uppy:` inside CSS `@layer` rules so they
do not reset the rest of your app. Importing it is optional:

- Import `@uppy/react/css/style.css` when you want working defaults and only
  want to override specific colors, borders, or state styles. In Tailwind v4,
  Uppy’s defaults sit inside `@layer utilities`, so include `:hover` and
  `:disabled:hover` overrides when replacing default button colors like
  `uppy:hover:bg-blue-600` and `uppy:disabled:hover:bg-blue-500` (which carries
  `(0,3,0)` specificity).
- Omit `@uppy/react/css/style.css` when you want full control over every rule.
  If you omit it with `<Dropzone />`, hide its internal file input yourself
  (`[data-uppy-element='dropzone'] input[type='file'] { display: none; }`),
  because the built-in `uppy:hidden` utility will not be loaded.

The example below points `@uppy/tus` at the public tus demo server
(`tusd.tusdemo.net`); replace `endpoint` with your own tus server before
accepting user files.

```tsx title="HeadlessUploader.tsx"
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

// Optional: omit this import if you style every [data-uppy-element] yourself.
import '@uppy/react/css/style.css'

export function HeadlessUploader() {
  const [uppy, setUppy] = useState<Uppy | null>(null)

  useEffect(() => {
    const instance = new Uppy({
      restrictions: {
        maxFileSize: 50 * 1024 * 1024,
        maxNumberOfFiles: 5,
      },
    }).use(Tus, {
      // Public demo server; replace with your own tus endpoint in production.
      endpoint: 'https://tusd.tusdemo.net/files/',
    })

    setUppy(instance)
    return () => instance.destroy()
  }, [])

  if (!uppy) return null

  return (
    <div
      className={[
        'mx-auto max-w-lg space-y-4',
        '[&_[data-uppy-element=upload-button]]:rounded-md',
        '[&_[data-uppy-element=upload-button]]:bg-primary',
        '[&_[data-uppy-element=upload-button][data-state=ready]:hover]:bg-primary/90',
        '[&_[data-uppy-element=upload-button]:disabled:hover]:bg-primary',
        '[&_[data-uppy-element=upload-button]]:text-primary-foreground',
        '[&_[data-uppy-element=upload-button][data-state=init]]:opacity-50',
        '[&_[data-uppy-element=upload-button][data-state=error]]:bg-destructive',
        '[&_[data-uppy-element=upload-button][data-state=complete]]:bg-secondary',
        '[&_[data-uppy-element=upload-button][data-state=complete]]:text-secondary-foreground',
      ].join(' ')}
    >
      <UppyContextProvider uppy={uppy}>
        <Dropzone note="Up to 5 files, 50 MB each" />
        <FilesList imageThumbnail />
        <UploadButton />
      </UppyContextProvider>
    </div>
  )
}
```

You can also place the attribute selectors in your global CSS file instead of
Tailwind arbitrary selectors:

```css title="uploader.css"
[data-uppy-element='dropzone'] > div {
  border-color: var(--border);
  background-color: var(--muted);
}

[data-uppy-element='upload-button'][data-state='ready'] {
  background-color: var(--primary);
  color: var(--primary-foreground);
}

[data-uppy-element='upload-button'][data-state='ready']:hover {
  opacity: 0.9;
}

[data-uppy-element='upload-button'][data-state='uploading'],
[data-uppy-element='upload-button'][data-state='paused'] {
  background-color: var(--secondary);
  color: var(--secondary-foreground);
}

[data-uppy-element='upload-button'][data-state='error'] {
  background-color: var(--destructive);
}

[data-uppy-element='upload-button'][data-state='complete'] {
  background-color: var(--secondary);
  color: var(--secondary-foreground);
}
```

## Option B: copy-paste shadcn/ui uploader with hooks

When you want full control over DOM structure, accessibility labels, icons,
per-file retry states, and `shadcn/ui` primitives, skip the headless components
and Uppy’s stylesheet altogether. Use Uppy’s hooks directly:

- `UppyContextProvider` and `useUppyContext()` provide `{ uppy, status, progress }`.
- `useDropzone(options)` wires drag-and-drop and click-to-browse handlers to
  your own markup.
- `useUppyState(uppy, selector)` subscribes to slices of Uppy’s store without
  re-rendering on unrelated state changes.
- `useUppyEvent(uppy, event)` subscribes to events such as `restriction-failed`
  or `complete`.

The component below uses `shadcn/ui`’s `Button` and `Progress` components along
with standard `shadcn/ui` Tailwind tokens (`border-border`, `bg-muted`,
`text-muted-foreground`, `text-destructive`). If you do not use `shadcn/ui`,
replace `<Button>` and `<Progress>` with `<button>` and `<progress>` elements.

```tsx title="components/FileUploader.tsx"
'use client'

import AwsS3 from '@uppy/aws-s3'
import Uppy from '@uppy/core'
import {
  UppyContextProvider,
  useDropzone,
  useUppyContext,
  useUppyEvent,
  useUppyState,
} from '@uppy/react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'

function formatBytes(bytes: number | null) {
  if (bytes == null) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function UploaderSurface() {
  const { uppy } = useUppyContext()
  const [isDragging, setIsDragging] = useState(false)
  const dragDepth = useRef(0)

  // Return store slices directly so Object.is skips unrelated store updates.
  const filesMap = useUppyState(uppy, (state) => state.files)
  const currentUploads = useUppyState(uppy, (state) => state.currentUploads)
  const totalProgress = useUppyState(uppy, (state) => state.totalProgress)
  const files = Object.values(filesMap)

  const [restrictionEvent, clearRestriction] = useUppyEvent(
    uppy,
    'restriction-failed',
  )
  const restrictionError = restrictionEvent.length
    ? restrictionEvent[1]
    : undefined

  const { getRootProps, getInputProps } = useDropzone({
    onDragEnter() {
      dragDepth.current += 1
      setIsDragging(true)
    },
    onDragLeave() {
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setIsDragging(false)
    },
    onDrop() {
      clearRestriction()
    },
    onFileInputChange() {
      clearRestriction()
    },
  })

  const isUploading = Object.keys(currentUploads).length > 0
  const hasFailed = files.some((file) => Boolean(file.error))
  const unuploadedCount = files.filter(
    (file) => !file.progress?.uploadComplete,
  ).length
  const allUploaded = files.length > 0 && unuploadedCount === 0

  return (
    <div className="mx-auto w-full max-w-lg space-y-4">
      <input {...getInputProps()} tabIndex={-1} className="hidden" />
      <div
        {...getRootProps()}
        onDropCapture={() => {
          // Runs on non-file drops too (useDropzone's onDrop only fires for files).
          dragDepth.current = 0
          setIsDragging(false)
        }}
        role="button"
        tabIndex={0}
        className={[
          'flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-8 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          isDragging
            ? 'border-primary bg-primary/5'
            : 'border-border bg-muted/30 hover:bg-muted/60',
        ].join(' ')}
      >
        <p className="text-sm font-medium">
          Drop files here, or click to browse
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          PNG, JPEG, or WebP up to 10 MB (max 5 files)
        </p>
      </div>

      {restrictionError && (
        <p role="alert" className="text-sm text-destructive">
          {restrictionError.message}
        </p>
      )}

      {files.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {files.map((file) => {
            const pct = file.progress?.percentage ?? 0
            return (
              <li key={file.id} className="space-y-2 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{file.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatBytes(file.size)}
                      {file.progress?.uploadComplete ? ' · Uploaded' : ''}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isUploading}
                    onClick={() => uppy.removeFile(file.id)}
                  >
                    Remove
                  </Button>
                </div>

                {file.error ? (
                  <p className="text-xs text-destructive">{file.error}</p>
                ) : (
                  <Progress value={pct} className="h-1.5" />
                )}
              </li>
            )
          })}
        </ul>
      )}

      <div className="flex items-center gap-2">
        <Button
          type="button"
          className="flex-1"
          disabled={files.length === 0 || isUploading || allUploaded}
          onClick={() => {
            clearRestriction()
            void uppy.upload().catch(() => {})
          }}
        >
          {isUploading
            ? `Uploading ${Math.round(totalProgress)}%`
            : hasFailed
              ? 'Retry failed uploads'
              : allUploaded
                ? 'Uploaded'
                : `Upload ${unuploadedCount || ''} ${unuploadedCount === 1 ? 'file' : 'files'}`.trim()}
        </Button>

        {isUploading && (
          <Button
            type="button"
            variant="outline"
            onClick={() => uppy.cancelAll()}
          >
            Cancel
          </Button>
        )}
      </div>
    </div>
  )
}

export function FileUploader() {
  const [uppy, setUppy] = useState<Uppy | null>(null)

  useEffect(() => {
    const instance = new Uppy({
      restrictions: {
        maxFileSize: 10 * 1024 * 1024,
        maxNumberOfFiles: 5,
        allowedFileTypes: ['image/png', 'image/jpeg', 'image/webp'],
      },
    }).use(AwsS3, {
      async signRequest(request) {
        const res = await fetch('/api/s3/sign', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(request),
        })
        if (!res.ok) {
          throw new Error(`Could not sign upload (${res.status})`)
        }
        return res.json() // { url, key?, headers? }
      },
    })

    setUppy(instance)
    return () => instance.destroy()
  }, [])

  if (!uppy) return null

  return (
    <UppyContextProvider uppy={uppy}>
      <UploaderSurface />
    </UppyContextProvider>
  )
}
```

### Implementation notes

Return store slices such as `state.files` and `state.currentUploads` directly
from `useUppyState` and derive arrays or booleans outside the selector.
`useUppyState` wraps `useSyncExternalStoreWithSelector`, which compares selector
results with `Object.is`; allocating a new array inside the selector bypasses
that check and causes the component to re-render on unrelated store updates
(such as `info` notifications or plugin state changes).

Derive `isUploading` from `state.currentUploads` and read `state.totalProgress`
from the store instead of relying on `status` and `progress` from
`useUppyContext()`. When one file fails mid-batch, Uppy emits `error` alongside
`upload-error`, which flips context `status` to `'error'` and resets `progress`
to `0` even while other files are still uploading. Reading `currentUploads` keeps
the **Cancel** button visible and the **Remove** and **Upload** buttons disabled
until the entire batch finishes.

Deriving `hasFailed`, `unuploadedCount`, and `allUploaded` from `files` lets the
button show the remaining file count and a retry label when any file fails.
Calling `uppy.upload()` retries failed files and then uploads any newly added
files sequentially. Attach `.catch(() => {})` (or handle the rejected promise)
so restriction checks or `onBeforeUpload` cancellations do not trigger unhandled
promise rejection overlays. Because Uppy’s `complete` event fires even when a
batch contains failed files, checking `file.error` and
`file.progress?.uploadComplete` avoids mistaking a failed upload for a finished
one.

The `/api/s3/sign` endpoint receives the `signRequest` payload (`method`, `key`,
and optional `contentType`, `uploadId`, and `partNumber`) and returns a
presigned URL. Authenticate requests to `/api/s3/sign` and validate object keys,
file types, and size limits on your server; Uppy’s client-side `restrictions`
are for UX only and can be bypassed. See
[`@uppy/aws-s3` `signRequest`](/docs/aws-s3#signrequestrequest)
and the [Node S3 signing example](https://github.com/transloadit/uppy/blob/main/examples/aws-nodejs/routes/presign.ts)
for the server route implementation, and
[Bucket and CORS setup](/docs/aws-s3#bucket-and-cors-setup) for the required
bucket CORS rules. If uploads fail with CORS, signed-URL, or body-limit errors,
see [Troubleshooting uploads](./troubleshooting-uploads.md). If you only need
single-request `PutObject` uploads in
Next.js without multipart, see
[Next.js uploads to S3 or Cloudflare R2](/docs/guides/nextjs-s3) for a minimal
route handler and client setup. To use resumable uploads with
[`@uppy/tus`](/docs/tus) instead, replace `.use(AwsS3, ...)` with
`.use(Tus, { endpoint: 'https://your-tus-server.example/files/' })`; none of the
UI code needs to change.

If you prefer a standalone file picker button over a dropzone, replace
`useDropzone()` with `useFileInput()`, render `<input {...getInputProps()}
tabIndex={-1} className="hidden" />` as a sibling outside the button (not nested
inside it), and spread `getButtonProps()` onto a `shadcn/ui` `<Button>`. To
resize and compress images before upload in the same headless setup, see
[Compress and resize images before upload](./compress-resize-before-upload.md).

## Vue and Svelte equivalents

`@uppy/vue` and `@uppy/svelte` (Svelte 5 only) ship the same headless components
(`UppyContextProvider`, `Dropzone`, `FilesList`, `FilesGrid`, `UploadButton`,
`Thumbnail`, `ProviderIcon`), the same `data-uppy-element` and `data-state`
attributes, the same optional `./css/style.css` stylesheet, and the same shared
hooks and composables (`useDropzone`, `useFileInput`, `useWebcam`,
`useScreenCapture`, `useImageEditor`, `useRemoteSource`, `useGooglePicker`).

`useUppyState`, `useUppyEvent`, `useUppyContext`, and the experimental
`useS3Manager` are React-only exports in `@uppy/react`. In Vue and Svelte,
subscribe to `uppy.on(...)` or `uppy.store.subscribe(...)` directly and call
`uppy.destroy()` when the component unmounts. See the [Vue docs](/docs/vue),
[Svelte docs](/docs/svelte), and
[Building your own UI with Uppy](/docs/guides/building-your-own-ui-with-uppy)
for framework-specific examples.
