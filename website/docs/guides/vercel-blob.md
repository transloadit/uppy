---
sidebar_position: 7
---

# Direct uploads to Vercel Blob with Next.js

A signed-in user can upload a PNG directly to Vercel Blob from Uppy’s
Dashboard. A Next.js App Router route issues a
[signed URL](https://vercel.com/changelog/signed-urls-are-now-available-for-vercel-blob)
for one file. [XHR Upload](/docs/xhr-upload) sends the file to that URL.

## Connect a Blob store

Connect a public [Vercel Blob store](https://vercel.com/docs/vercel-blob) to your
Next.js project. Anyone with the URL can read an uploaded image. For local
development, run `vercel env pull .env.local` to load the project’s credentials. Keep
`BLOB_READ_WRITE_TOKEN` on the server.

Install Uppy and the Blob SDK. This example uses `@vercel/blob` 2.9.0.

```shell
npm install @uppy/core @uppy/dashboard @uppy/xhr-upload @vercel/blob
```

## Authorize one upload

Create `app/api/blob/upload-url/route.ts`. It assumes your app exports the
[Auth.js session helper](https://authjs.dev/getting-started/session-management/protecting)
from `@/auth`. If you use another provider, replace `auth()` with its
server-side session check.

```ts
import { randomUUID } from 'node:crypto'
import { issueSignedToken, presignUrl } from '@vercel/blob'
import { auth } from '@/auth'

export async function POST(request: Request) {
  if (!(await auth())?.user) {
    return Response.json({ error: 'Sign in to upload' }, { status: 401 })
  }
  if (request.headers.get('content-type') !== 'application/json') {
    return new Response(null, { status: 415 })
  }

  const pathname = `uploads/${randomUUID()}.png`
  const token = await issueSignedToken({
    pathname,
    operations: ['put'],
    validUntil: Date.now() + 5 * 60_000,
    maximumSizeInBytes: 10 * 1024 * 1024,
    allowedContentTypes: ['image/png'],
  })
  const { presignedUrl } = await presignUrl(token, {
    pathname,
    operation: 'put',
    access: 'public',
  })
  return Response.json({ presignedUrl })
}
```

The URL expires after five minutes and grants write access to one pathname.
Blob enforces the 10 MiB limit and allowed content type. If your application
needs to verify that the bytes are a PNG, inspect the uploaded file before
using it.

## Upload from the browser

Add `app/upload/page.tsx`. Set `formData: false` so the `PUT` body contains
the file bytes. The Dashboard shows upload progress and handles cancellation.
Selecting **Retry** requests a fresh signed URL.

```tsx
'use client'

import Uppy from '@uppy/core'
import Dashboard from '@uppy/dashboard'
import XHRUpload from '@uppy/xhr-upload'
import { useEffect, useRef } from 'react'
import '@uppy/core/css/style.min.css'
import '@uppy/dashboard/css/style.min.css'

export default function UploadPage() {
  const target = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const uppy = new Uppy({
      restrictions: {
        allowedFileTypes: ['image/png'],
        maxFileSize: 10 * 1024 * 1024,
      },
    })
    uppy.use(Dashboard, { inline: true, target: target.current! })
    uppy.use(XHRUpload, {
      method: 'PUT',
      formData: false,
      headers: { 'x-vercel-blob-access': 'public', 'x-content-type': 'image/png' },
      shouldRetry: () => false,
      async endpoint(file) {
        if (Array.isArray(file)) throw new Error('Select individual files')
        try {
          const response = await fetch('/api/blob/upload-url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          })
          if (!response.ok) {
            throw new Error(response.status === 401
              ? 'Sign in to upload'
              : 'Could not authorize the upload')
          }
          const { presignedUrl } = await response.json()
          return presignedUrl
        } catch (cause) {
          const error = cause instanceof Error ? cause : new Error('Upload failed')
          const current = uppy.getFile(file.id)
          if (current) uppy.emit('upload-error', current, error)
          throw error
        }
      },
    })
    return () => uppy.destroy()
  }, [])

  return <div ref={target} />
}
```

## Try it

Sign in, open `/upload`, and select a PNG under 10 MiB. In the browser’s
Network panel, look for a `POST` to your app followed by a `PUT` to
Blob. When the Dashboard reports success, check the store’s `uploads/` folder.

To try cancellation, throttle the connection and remove the file while the
`PUT` is in progress. To try a failure, block the Blob request in developer
tools, start another upload, then unblock it and select **Retry**. A retry
of this single-request upload sends the whole file again.
