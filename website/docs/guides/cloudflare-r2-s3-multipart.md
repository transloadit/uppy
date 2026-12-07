---
sidebar_position: 11
description: Direct browser multipart uploads to Cloudflare R2, AWS S3, or MinIO in Uppy 6 without Companion, using signRequest or getCredentials.
---

# Direct multipart uploads to Cloudflare R2 and AWS S3

If you only need single-request `PutObject` uploads for small files in Next.js,
start with [Next.js uploads to S3 or Cloudflare R2](./nextjs-s3.md). This guide
covers direct-to-bucket multipart uploads for large files to Cloudflare R2,
Amazon S3, MinIO, or any S3-compatible object store without running Companion in
the upload path.

## How `@uppy/aws-s3` works in Uppy 6

Use [`@uppy/aws-s3`](/docs/aws-s3) to upload files to S3-compatible buckets. Do
not install the experimental `@uppy/s3` package for uploads; `@uppy/s3` is a
source plugin for browsing and importing files that already live in a bucket.

In Uppy 6, `@uppy/aws-s3` handles local uploads and signing like this:

- No Companion required for local uploads: Companion was optional for S3 in 5.x
  too, and in Uppy 6 local browser uploads still go directly from the browser to
  R2, S3, or MinIO.
- One `signRequest` callback instead of six: the old `getUploadParameters`,
  `createMultipartUpload`, `listParts`, `signPart`, `abortMultipartUpload`, and
  `completeMultipartUpload` callbacks are gone. Uppy runs the S3 multipart state
  machine itself; your code only supplies presigned URLs or short-lived
  credentials.
- Three mutually exclusive signing modes: pass exactly one of:
  - `signRequest`: your server returns a presigned URL per S3 operation
    (recommended default; credentials stay on your backend).
  - `getCredentials`: your server issues temporary credentials and the browser
    signs S3 requests locally with SigV4.
  - `companionEndpoint`: [Companion](/docs/companion) signs uploads if you
    already run it for remote cloud sources.

If you are upgrading an existing Uppy 5 integration, see the
[Uppy 6 migration guide](./migration-guides.md).

## Install

Install the Uppy packages in your frontend:

```shell
npm install @uppy/core @uppy/dashboard @uppy/react @uppy/aws-s3
```

If you use server-side presigning (`signRequest`), install the AWS SDK v3
packages in your backend (they work for both AWS S3 and Cloudflare R2):

```shell
npm install @aws-sdk/client-s3 @aws-sdk/s3-request-presigner
```

## Configure bucket CORS

Before the browser can send requests directly to R2 or S3, configure CORS on the
target bucket. Multipart uploads use `PUT` and `POST` in the normal path,
`DELETE` when a user cancels an upload, and `GET` when resuming one:

```json
[
  {
    "AllowedOrigins": ["https://my-app.com"],
    "AllowedMethods": ["GET", "PUT", "POST", "DELETE"],
    "AllowedHeaders": ["content-type"],
    "ExposeHeaders": ["ETag", "Location"],
    "MaxAgeSeconds": 3000
  }
]
```

- `AllowedOrigins`: list each app origin as scheme, host, and optional port with
  no path or trailing slash (for example `http://localhost:3000` in development
  and `https://my-app.com` in production).
- `AllowedMethods`: `PUT` sends `PutObject` and `UploadPart`, `POST` runs
  `CreateMultipartUpload` and `CompleteMultipartUpload`, `DELETE` runs
  `AbortMultipartUpload` on cancellation, and `GET` runs `ListParts` when
  resuming an upload.
- `AllowedHeaders`: include `content-type` plus any additional header your
  signer signs and returns in `headers` (for example `content-disposition`).
- `ExposeHeaders`: `ETag` is mandatory; without it the browser can’t read part
  ETags and `UploadPart` fails immediately on the first part
  (`Missing ETag in uploadPart response headers`) before
  `CompleteMultipartUpload` is ever reached. `Location` is included to match
  Uppy’s standard S3 CORS rule, though `@uppy/aws-s3` itself never reads a
  `Location` response header.

In Cloudflare R2, paste the same JSON into the bucket’s CORS Policy editor under
Settings (see
[Cloudflare R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/)). For
AWS S3 permissions and dual-rule setups, see
[Bucket and CORS setup](/docs/aws-s3#bucket-and-cors-setup). If uploads fail
with CORS, `SignatureDoesNotMatch`, or `EntityTooSmall` errors, see
[Troubleshooting uploads](./troubleshooting-uploads.md).

## Sign on your server with `signRequest`

In `signRequest` mode, credentials never leave your backend. For each S3 API
operation, Uppy calls `signRequest(request)` with one of six request shapes:

| Request payload                                | S3 operation              | Key handling                                     |
| ---------------------------------------------- | ------------------------- | ------------------------------------------------ |
| `{ method: 'PUT', key, contentType? }`         | `PutObject`               | May rewrite `key` and return `{ url, key }`      |
| `{ method: 'POST', key }`                      | `CreateMultipartUpload`   | May rewrite `key` and return `{ url, key }`      |
| `{ method: 'PUT', key, uploadId, partNumber }` | `UploadPart`              | Must sign incoming `key` as-is; return `{ url }` |
| `{ method: 'POST', key, uploadId }`            | `CompleteMultipartUpload` | Must sign incoming `key` as-is; return `{ url }` |
| `{ method: 'DELETE', key, uploadId }`          | `AbortMultipartUpload`    | Must sign incoming `key` as-is; return `{ url }` |
| `{ method: 'GET', key, uploadId }`             | `ListParts`               | Must sign incoming `key` as-is; return `{ url }` |

### Configure `S3Client` for Cloudflare R2 or AWS S3

Configure one `S3Client` on your server for Cloudflare R2 or AWS S3:

```ts
import { S3Client } from '@aws-sdk/client-s3'

// Cloudflare R2
export const r2Client = new S3Client({
  region: 'auto',
  endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
  },
  requestChecksumCalculation: 'WHEN_REQUIRED',
})

// AWS S3 (uses the default AWS credential chain when credentials are omitted)
export const s3Client = new S3Client({
  region: process.env.S3_REGION!,
  requestChecksumCalculation: 'WHEN_REQUIRED',
})
```

For MinIO or another self-hosted S3-compatible store that expects path-style
URLs, also pass `endpoint`, `credentials`, and `forcePathStyle: true`.

:::caution

Always set `requestChecksumCalculation: 'WHEN_REQUIRED'`. Since
`@aws-sdk/client-s3` 3.729.0, the SDK computes a default CRC32 checksum over an
empty body and bakes `x-amz-checksum-crc32` into presigned URLs. That checksum
can’t match the bytes the browser uploads, so S3 and R2 reject the `PUT`.

:::

### Implement the signing endpoint

The server helper below maps all six Uppy `signRequest` payloads to their AWS
SDK commands, pins the bucket on the server, scopes every object under the
authenticated user’s prefix, and rewrites `key` only on `PutObject` and
`CreateMultipartUpload`:

```ts
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  ListPartsCommand,
  PutObjectCommand,
  type S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

export interface PresignPayload {
  method?: string
  key?: string
  uploadId?: string
  partNumber?: number | string
  contentType?: string
}

export interface PresignResult {
  url: string
  key?: string
  headers?: Record<string, string>
}

const EXPIRES_IN_SECONDS = 900 // 15 minutes

const ALLOWED_TYPES_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
}

const ALLOWED_CONTENT_TYPES = new Set(Object.values(ALLOWED_TYPES_BY_EXT))

function resolveAllowedContentType(
  proposedKey: string,
  requestedType?: string,
): string | undefined {
  const ext = path.posix.extname(proposedKey).toLowerCase()
  const typeFromExt = ALLOWED_TYPES_BY_EXT[ext]
  if (
    typeof requestedType === 'string' &&
    requestedType &&
    requestedType !== 'application/octet-stream'
  ) {
    if (!ALLOWED_CONTENT_TYPES.has(requestedType)) {
      return undefined
    }
    if (typeFromExt && typeFromExt !== requestedType) {
      return undefined
    }
    return requestedType
  }
  return typeFromExt
}

function buildObjectKey(prefix: string, proposedKey: string): string {
  const safeName = path.posix
    .basename(proposedKey)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .slice(0, 120)
  return `${prefix}${randomUUID()}-${safeName || 'file'}`
}

export async function signUppyS3Request(
  client: S3Client,
  bucket: string,
  userPrefix: string,
  payload: PresignPayload,
): Promise<PresignResult | undefined> {
  const { method, key, uploadId, partNumber, contentType: requestedType } = payload
  if (typeof method !== 'string' || typeof key !== 'string' || !method || !key) {
    return undefined
  }
  const normalizedPrefix = userPrefix.endsWith('/')
    ? userPrefix
    : `${userPrefix}/`
  if (normalizedPrefix.includes('..')) {
    return undefined
  }

  // 1. Single-part upload: PutObject
  // `@aws-sdk/s3-request-presigner` leaves `content-type` unsigned by default,
  // so pass `signableHeaders: new Set(['content-type'])` and return `headers`
  // to bind the allowlisted Content-Type in the signature.
  if (method === 'PUT' && !uploadId && partNumber == null) {
    const contentType = resolveAllowedContentType(key, requestedType)
    if (!contentType) {
      return undefined
    }
    const objectKey = buildObjectKey(normalizedPrefix, key)
    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      ContentType: contentType,
    })
    const url = await getSignedUrl(client, command, {
      expiresIn: EXPIRES_IN_SECONDS,
      signableHeaders: new Set(['content-type']),
    })
    return {
      url,
      key: objectKey,
      headers: { 'Content-Type': contentType },
    }
  }

  // 2. Start multipart upload: CreateMultipartUpload
  // Uppy sends `{ method: 'POST', key }` without `contentType`, so derive and
  // allowlist the Content-Type from the key's extension (returning `headers`
  // makes Uppy send the exact signed header). Only rewrite the key here and in
  // PutObject above; later multipart requests must be signed for it unchanged.
  if (method === 'POST' && !uploadId) {
    const contentType = resolveAllowedContentType(key)
    if (!contentType) {
      return undefined
    }
    const objectKey = buildObjectKey(normalizedPrefix, key)
    const command = new CreateMultipartUploadCommand({
      Bucket: bucket,
      Key: objectKey,
      ContentType: contentType,
    })
    const url = await getSignedUrl(client, command, {
      expiresIn: EXPIRES_IN_SECONDS,
      signableHeaders: new Set(['content-type']),
    })
    return {
      url,
      key: objectKey,
      headers: { 'Content-Type': contentType },
    }
  }

  // Every remaining operation belongs to an in-flight multipart upload.
  // Verify the caller owns the prefix, supplies a non-empty object name,
  // and cannot traverse outside it.
  const suffix = key.startsWith(normalizedPrefix)
    ? key.slice(normalizedPrefix.length)
    : ''
  if (
    typeof uploadId !== 'string' ||
    !uploadId ||
    !suffix ||
    suffix.includes('/') ||
    suffix === '.' ||
    suffix === '..' ||
    key.includes('..')
  ) {
    return undefined
  }

  // 3. Upload a single part: UploadPart
  if (method === 'PUT' && partNumber != null) {
    const parsedPart =
      typeof partNumber === 'number'
        ? partNumber
        : typeof partNumber === 'string' && /^\d+$/.test(partNumber)
          ? Number(partNumber)
          : Number.NaN
    if (!Number.isInteger(parsedPart) || parsedPart < 1 || parsedPart > 10_000) {
      return undefined
    }
    const command = new UploadPartCommand({
      Bucket: bucket,
      Key: key,
      UploadId: uploadId,
      PartNumber: parsedPart,
    })
    const url = await getSignedUrl(client, command, {
      expiresIn: EXPIRES_IN_SECONDS,
    })
    return { url }
  }

  // 4. Finish multipart upload: CompleteMultipartUpload
  if (method === 'POST') {
    const command = new CompleteMultipartUploadCommand({
      Bucket: bucket,
      Key: key,
      UploadId: uploadId,
    })
    const url = await getSignedUrl(client, command, {
      expiresIn: EXPIRES_IN_SECONDS,
    })
    return { url }
  }

  // 5. Cancel multipart upload: AbortMultipartUpload
  if (method === 'DELETE') {
    const command = new AbortMultipartUploadCommand({
      Bucket: bucket,
      Key: key,
      UploadId: uploadId,
    })
    const url = await getSignedUrl(client, command, {
      expiresIn: EXPIRES_IN_SECONDS,
    })
    return { url }
  }

  // 6. Resume multipart upload: ListParts
  if (method === 'GET') {
    const command = new ListPartsCommand({
      Bucket: bucket,
      Key: key,
      UploadId: uploadId,
    })
    const url = await getSignedUrl(client, command, {
      expiresIn: EXPIRES_IN_SECONDS,
    })
    return { url }
  }

  return undefined
}
```

Wire `signUppyS3Request` behind an authenticated `POST /api/s3/presign` route
(on Cloudflare Workers, enable the `nodejs_compat` compatibility flag for
`@aws-sdk/client-s3` and `node:*` imports, or sign with `aws4fetch` using `env`
bindings instead of `process.env`):

```ts
// Example Fetch-style route handler (works in Next.js, Hono, Workers, etc.)
export async function POST(request: Request) {
  const userId = await getAuthenticatedUserId(request)
  if (!userId || userId.includes('/') || userId.includes('..')) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const payload = (await request.json().catch(() => null)) as PresignPayload | null
  if (!payload) {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const result = await signUppyS3Request(
    r2Client,
    process.env.R2_BUCKET!,
    `uploads/${userId}/`,
    payload,
  )
  if (!result) {
    return Response.json({ error: 'Unsupported or forbidden operation' }, { status: 400 })
  }

  return Response.json(result)
}
```

When customizing this route:

1. Authenticate and authorize every call. Never expose an unauthenticated
   presign route and never sign arbitrary client-chosen buckets, prefixes, or
   operations. Check that any request carrying an `uploadId` targets a key the
   current user is allowed to modify or abort.
2. Rewrite `key` only when creating the object. Return `{ url, key }` from
   `PutObject` and `CreateMultipartUpload`. Uppy reuses that returned `key` on
   `UploadPart`, `ListParts`, `CompleteMultipartUpload`, and
   `AbortMultipartUpload`, and ignores any `key` returned on those follow-up
   calls. If your server prefixes `key` again on follow-up requests, S3 and R2
   return `NoSuchUpload`.
3. Enforce signed `Content-Type` and return `headers` only on the request they
   were signed for. `@aws-sdk/s3-request-presigner` marks `content-type`
   unsignable by default, so passing `ContentType` to `PutObjectCommand` or
   `CreateMultipartUploadCommand` alone does not bind the header in the
   signature; pass `signableHeaders: new Set(['content-type'])` alongside
   returning `headers: { 'Content-Type': contentType }` on those two responses
   only (and list any signed header in CORS `AllowedHeaders`). Because Uppy’s
   `CreateMultipartUpload` `signRequest` payload carries only
   `{ method: 'POST', key }` without `contentType`, the helper derives the
   allowlisted type from the key’s file extension and returns it in `headers`
   so Uppy sends that exact signed value. Never return a `Content-Type` header
   on `CompleteMultipartUpload`, which would overwrite the `application/xml`
   header Uppy sends for the parts manifest.
4. Enforce size caps, quotas, and cleanup on the server and bucket. Presigned
   `PUT` URLs do not cap upload size on their own: lower the maximum accepted
   `partNumber` to match your file-size limit, use presigned `POST` with a
   `content-length-range` policy when you need hard single-part size bounds,
   verify stored object sizes and user quotas on completion before marking an
   upload active, and add an `AbortIncompleteMultipartUpload` lifecycle rule on
   your S3 or R2 bucket so abandoned multipart uploads are purged automatically.

See [the Node.js presign example](https://github.com/transloadit/uppy/blob/main/examples/aws-nodejs/routes/presign.ts)
for an Express version of this route.

## Alternative: client-side SigV4 with `getCredentials`

If you upload very large files with many parts and want to avoid a signing round
trip to your server for every part, use `getCredentials` together with
`s3Endpoint`. Your server hands out short-lived credentials once, and the
browser signs every S3 request locally with SigV4.

```ts
import Uppy from '@uppy/core'
import AwsS3, { type AwsBody } from '@uppy/aws-s3'

// Match the prefix that your backend's temporary credentials allow.
const userPrefix = `uploads/${currentUserId}/`

const uppy = new Uppy<Record<string, unknown>, AwsBody>().use(AwsS3, {
  // Bucket URL:
  // - Cloudflare R2: https://<account-id>.r2.cloudflarestorage.com/<bucket>
  // - AWS S3:        https://<bucket>.s3.<region>.amazonaws.com
  s3Endpoint: 'https://<account-id>.r2.cloudflarestorage.com/my-bucket',
  region: 'auto', // Use your bucket's AWS region (for example 'us-east-1') on AWS S3
  generateObjectKey: (file) => `${userPrefix}${crypto.randomUUID()}-${file.name}`,
  async getCredentials({ signal } = {}) {
    const response = await fetch('/api/s3/credentials', { signal })
    if (!response.ok) throw new Error('Failed to fetch temporary credentials')
    const { credentials, region } = await response.json()

    return {
      credentials: {
        // Matches examples/aws-nodejs/routes/sts.ts (AWS STS PascalCase) and
        // backends that return camelCase credentials under `{ credentials }`.
        accessKeyId: credentials.AccessKeyId ?? credentials.accessKeyId,
        secretAccessKey:
          credentials.SecretAccessKey ?? credentials.secretAccessKey,
        sessionToken: credentials.SessionToken ?? credentials.sessionToken,
        expiration: credentials.Expiration ?? credentials.expiration,
      },
      // Required on CredentialsResponse to type-check; use 'auto' for R2.
      region: region ?? 'auto',
    }
  },
})
```

When implementing your `/api/s3/credentials` endpoint:

- `region` is required on `CredentialsResponse` to type-check: even though the
  plugin’s `region` option defaults to `'auto'`, your `getCredentials` callback
  must return `region` alongside `credentials` (`'auto'` for Cloudflare R2, or
  the bucket’s real region on AWS S3).
- Map AWS STS keys to camelCase: AWS STS returns `AccessKeyId`,
  `SecretAccessKey`, `SessionToken`, and `Expiration` in PascalCase; map them to
  `accessKeyId`, `secretAccessKey`, `sessionToken`, and `expiration`.
- Uppy caches temporary credentials for the lifetime of the plugin and
  automatically clears the cache, calls `getCredentials` again, and retries once
  if S3 returns `ExpiredToken` or `InvalidAccessKeyId`.
- Scope temporary credentials tightly: because the browser holds these
  credentials directly, keep lifetimes short and align `generateObjectKey` with
  the allowed key prefix:
  - On AWS S3 (STS), attach an IAM policy granting only `s3:PutObject`,
    `s3:ListMultipartUploadParts`, and `s3:AbortMultipartUpload` on
    `arn:aws:s3:::<bucket>/<user-prefix>*`.
  - On Cloudflare R2, issue scoped temporary tokens via the
    [R2 Temporary Access Credentials API](https://developers.cloudflare.com/r2/api/s3/temporary-credentials/)
    restricted to the target bucket and prefix. Note that the API’s
    `object-read-write` permission also permits reading, listing, overwriting,
    and deleting objects under that prefix; upload-only `actions` scoping
    requires local JWT signing or staying on `signRequest`.

For a full AWS STS backend example, see
[`examples/aws-nodejs/routes/sts.ts`](https://github.com/transloadit/uppy/blob/main/examples/aws-nodejs/routes/sts.ts)
and the [`getCredentials` API reference](/docs/aws-s3#getcredentials).

## Client setup in React

Create the Uppy instance inside `useEffect` and destroy it in the cleanup
function. Do not call `new Uppy()` in the component body (that creates a new
instance on every render) or leave `useState(() => new Uppy())` without cleanup
(that leaks event listeners and leaves in-flight multipart uploads running on
unmount and under React StrictMode’s double-invocation). Include `'use client'`
at the top if you use Next.js App Router; omit it in plain React apps.

```tsx
'use client'

import AwsS3, { type AwsBody } from '@uppy/aws-s3'
import Uppy from '@uppy/core'
import Dashboard from '@uppy/react/dashboard'
import { useEffect, useState } from 'react'

import '@uppy/core/css/style.min.css'
import '@uppy/dashboard/css/style.min.css'

type FileMeta = Record<string, unknown>

export default function MultipartUploader() {
  const [uppy, setUppy] = useState<Uppy<FileMeta, AwsBody> | null>(null)

  useEffect(() => {
    const instance = new Uppy<FileMeta, AwsBody>({
      id: 'r2-multipart-uploader',
    }).use(AwsS3, {
      // Default is files > 100 MiB. Lower this if you want multipart
      // retries and parallel part uploads on smaller files.
      shouldUseMultipart: (file) => (file.size ?? 0) > 10 * 2 ** 20,

      // Receives `{ size }`. S3 and R2 enforce a 5 MiB–5 GiB part size
      // and at most 10,000 parts; Uppy enforces the 5 MiB minimum and
      // 10,000-part limit, so cap custom chunk sizes at 5 GiB.
      getChunkSize: (file) =>
        Math.min(5 * 2 ** 30, Math.max(8 * 2 ** 20, Math.ceil(file.size / 1000))),

      // Default is 6 concurrent requests to S3.
      limit: 6,

      async signRequest(request) {
        const response = await fetch('/api/s3/presign', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(request),
        })
        if (!response.ok) {
          throw new Error(`Failed to sign S3 request (${response.status})`)
        }
        return response.json()
      },
    })

    instance.on('upload-success', (file, response) => {
      const objectKey = response.body?.key
      if (!file || !objectKey) return
      // Persist `objectKey` in your database only after the upload succeeds.
      console.log('Uploaded', file.name, 'to', objectKey)
    })

    setUppy(instance)
    return () => {
      instance.destroy()
      setUppy(null)
    }
  }, [])

  return uppy ? <Dashboard uppy={uppy} /> : null
}
```

Tuning multipart behavior:

- `shouldUseMultipart`: defaults to files larger than 100 MiB. Small files avoid
  multipart’s extra `CreateMultipartUpload` and `CompleteMultipartUpload` round
  trips by uploading in a single `PutObject`.
- `getChunkSize(file)`: receives an object containing only `{ size }` (not the
  full `UppyFile`) and defaults to `file.size / 10_000`, floored at S3’s 5 MiB
  minimum part size (both S3 and R2 cap each part at 5 GiB, and R2 requires all
  non-trailing parts in a multipart upload to have the exact same size). In
  practice, default parts are 5 MiB for files up to roughly 48.8 GiB and scale
  up above that to stay within the 10,000-part limit. Larger parts reduce
  request count at the cost of re-uploading more bytes if a part fails.
- Resuming across page reloads: add
  [`@uppy/golden-retriever`](/docs/golden-retriever) if you want interrupted
  multipart uploads to resume via `ListParts` after a tab refresh.

## When you still need Companion

You never need [Companion](/docs/companion) for local browser uploads to
Cloudflare R2, AWS S3, MinIO, or any other S3-compatible store.

Add Companion only when users need to import files from remote cloud providers
such as Google Drive, Dropbox, OneDrive, Box, or remote URLs, where Companion
fetches the remote file on the server and streams it into your bucket without
routing the file through the user’s browser. Remote files route through each
provider’s Companion client regardless of how `@uppy/aws-s3` signs local
uploads, so switching `@uppy/aws-s3` to `companionEndpoint` is optional.

If you prefer a resumable upload protocol backed by your own upload server
instead of direct S3 multipart uploads, see the [Tus uploader](/docs/tus).
