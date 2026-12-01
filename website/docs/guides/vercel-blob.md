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
development, run `vercel link` in your project directory. In the Blob store’s
**Projects** tab, enable **Development** for that connection, then run
`vercel env pull .env.local`. Keep the store credentials on the server.

Install Uppy and the Blob SDK. This example uses `@vercel/blob` 2.9.0.

```shell
npm install @uppy/core @uppy/dashboard @uppy/xhr-upload @vercel/blob
```

## Authorize one upload

Create `app/api/blob/upload-url/route.ts`. It assumes your app exports the
[Auth.js session helper](https://authjs.dev/getting-started/session-management/protecting)
from `@/auth` and [includes a stable user ID in the session](https://authjs.dev/guides/extending-the-session).
If you use another provider, get the user ID from its server-side session.

```ts
import { createHash } from 'node:crypto'
import { issueSignedToken, presignUrl } from '@vercel/blob'
import { auth } from '@/auth'

export async function POST(request: Request) {
  const userId = (await auth())?.user?.id
  if (!userId) {
    return Response.json({ error: 'Sign in to upload' }, { status: 401 })
  }
  if (request.headers.get('content-type') !== 'application/json') {
    return new Response(null, { status: 415 })
  }

  const body = await request.json().catch(() => null)
  const uploadId = body?.uploadId
  if (typeof uploadId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(uploadId)) {
    return Response.json({ error: 'Invalid upload ID' }, { status: 400 })
  }

  const owner = createHash('sha256').update(userId).digest('hex')
  const pathname = `uploads/${owner}/${uploadId}.png`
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
    addRandomSuffix: false,
    allowOverwrite: true,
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
Selecting **Retry** requests a fresh signed URL for the same pathname. If Blob
stored the file but the browser lost the response, the retry replaces that
object. Selecting the file again after removing it starts a new upload.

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
    const selections = new Map<string, { uploadId: string; controller: AbortController }>()
    uppy.on('file-added', (file) => {
      const uploadId = crypto.randomUUID()
      selections.set(file.id, { uploadId, controller: new AbortController() })
      uppy.setFileMeta(file.id, { uploadId })
    })
    uppy.on('file-removed', (file) => {
      selections.get(file.id)?.controller.abort()
      selections.delete(file.id)
    })
    uppy.use(Dashboard, { inline: true, target: target.current! })
    uppy.use(XHRUpload, {
      method: 'PUT',
      formData: false,
      headers: { 'x-vercel-blob-access': 'public', 'x-content-type': 'image/png' },
      shouldRetry: () => false,
      async endpoint(file) {
        if (Array.isArray(file)) throw new Error('Select individual files')
        const selection = selections.get(file.id)
        if (!selection || selection.uploadId !== file.meta.uploadId) {
          throw new DOMException('File removed', 'AbortError')
        }
        const { signal } = selection.controller
        try {
          const response = await fetch('/api/blob/upload-url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uploadId: selection.uploadId }),
            signal,
          })
          if (!response.ok) {
            throw new Error(response.status === 401
              ? 'Sign in to upload'
              : 'Could not authorize the upload')
          }
          const { presignedUrl } = await response.json()
          return presignedUrl
        } catch (cause) {
          signal.throwIfAborted()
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

To try cancellation, throttle the connection and remove the file during the
authorization `POST` or the Blob `PUT`. Select the same file again and check
that the new upload succeeds. To try a failure, block the Blob request in developer
tools, start another upload, then unblock it and select **Retry**. A retry
of this single-request upload sends the whole file again.
