---
sidebar_position: 6
---

# Next.js uploads to S3 or Cloudflare R2

Use [`@uppy/aws-s3`](/docs/aws-s3) with a Next.js App Router route handler.
The route signs a short-lived URL for a single object, and Uppy sends the file
directly from the browser to the bucket.

## Configure storage

```shell
npm install @uppy/core @uppy/aws-s3 @aws-sdk/client-s3 @aws-sdk/s3-request-presigner
```

Set `S3_BUCKET` to your private bucket name. For Amazon S3, set `AWS_REGION` to
the bucket region and let the AWS SDK load credentials from its default provider
chain. For Cloudflare R2, set `AWS_REGION=auto`, set `S3_ENDPOINT` to
`https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, and set
`AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` to a bucket-scoped R2 API
token’s S3 credentials. Keep these settings on the server.

Give the signing identity permission to write only to the target bucket or
prefix. Configure the bucket’s
[CORS rules](/docs/aws-s3#bucket-and-cors-setup) to allow your app’s origin,
`PUT`, and the `Content-Type` header, and to expose `ETag`. Use the exact
localhost origin in development and the deployed app’s origin in production.
See also [Cloudflare R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/).

## Sign a single PUT on the server

Add the route below at `app/api/uploads/presign/route.ts`. It assumes your app
already has [Auth.js](https://authjs.dev/getting-started/session-management/protecting)
configured and exports `auth` from `@/auth`. Use your app’s server-side session
helper if you use a different auth provider. This example permits signed-in
users to upload PNG and JPEG images of at most 10 MiB. Apply any narrower
permissions and per-user quotas here.

```ts
import { randomUUID } from 'node:crypto'
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { auth } from '@/auth'

const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT,
  requestChecksumCalculation: 'WHEN_REQUIRED',
})

export async function POST(request: Request) {
  if (!(await auth())?.user) {
    return Response.json({ error: 'Sign in to upload files' }, { status: 401 })
  }
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return Response.json({ error: 'Expected JSON' }, { status: 415 })
  }

  const { type, size } = (await request.json().catch(() => null)) ?? {}
  if (
    (type !== 'image/png' && type !== 'image/jpeg') ||
    !Number.isSafeInteger(size) || size < 1 || size > 10 * 1024 * 1024
  ) {
    return Response.json({ error: 'Choose a PNG or JPEG up to 10 MiB' }, { status: 400 })
  }

  const key = `uploads/${randomUUID()}`
  const command = new PutObjectCommand({
    Bucket: process.env.S3_BUCKET,
    Key: key,
    ContentType: type,
    ContentLength: size,
  })
  const url = await getSignedUrl(s3, command, {
    expiresIn: 60,
    signableHeaders: new Set(['content-type', 'content-length']),
  })
  return Response.json({ url, key, headers: { 'content-type': type } })
}
```

The server chooses the object key and signs both the MIME type and byte count.
The browser supplies `Content-Length` when it sends the file. The signature
binds the MIME header, so validate file contents before serving them to other
users if your app relies on the actual image format.

## Upload from a client component

Add this component to your app and render it on a page for signed-in users.
The example creates one Uppy instance per submission so the signing callback
can use the selected file’s length. It destroys the instance when the upload
finishes.

```tsx
'use client'

import { type FormEvent, useState } from 'react'
import Uppy from '@uppy/core'
import AwsS3 from '@uppy/aws-s3'

export default function UploadForm() {
  const [uploading, setUploading] = useState(false)
  const [status, setStatus] = useState('')

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const file = new FormData(event.currentTarget).get('file')
    if (!(file instanceof File)) return

    const uppy = new Uppy().use(AwsS3, {
      shouldUseMultipart: false,
      async signRequest() {
        const response = await fetch('/api/uploads/presign', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type: file.type, size: file.size }),
        })
        const result = await response.json()
        if (!response.ok) throw new Error(result.error ?? 'Could not sign the upload')
        return result
      },
    })

    setUploading(true)
    setStatus('Uploading…')
    try {
      uppy.addFile({ data: file, name: file.name, type: file.type })
      const result = await uppy.upload()
      if (!result?.successful?.length) {
        throw new Error(String(result?.failed?.[0]?.error ?? 'Upload failed'))
      }
      setStatus(`Uploaded ${file.name}`)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Upload failed')
    } finally {
      uppy.destroy()
      setUploading(false)
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <label>
        Image <input name="file" type="file" accept="image/png,image/jpeg" required />
      </label>
      <button disabled={uploading}>Upload</button>
      <p role="status">{status}</p>
    </form>
  )
}
```

After an upload, check that the network tab shows a POST to your signing route
and a PUT to the storage hostname. Only the PUT should carry the file. Verify
that the private bucket contains the new object under `uploads/`.

For larger files, [sign the multipart operations](/docs/aws-s3#signrequestrequest)
or choose a [resumable Tus uploader](/docs/tus). This route issues one signed
`PutObject` URL per file.
