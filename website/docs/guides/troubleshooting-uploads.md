---
sidebar_position: 8
description: Most upload errors stem from bucket CORS, bad or expired signed URLs, host body limits, multipart setup, storage RLS, or large files on flaky networks.
---

# Troubleshooting uploads

Most upload errors stem from bucket CORS, bad or expired signed URLs, host body
limits, multipart setup, storage RLS, or large files on flaky networks. Each fix
works with or without Uppy, followed by the relevant Uppy plugin or option.

## “Blocked by CORS policy” uploading straight to S3, R2, or GCS

The browser console reports
`Access to fetch at '…' from origin '…' has been blocked by CORS policy` or
`No 'Access-Control-Allow-Origin' header is present on the requested resource`.
In the DevTools Network tab, an `OPTIONS` preflight fails or the `PUT`/`POST`
request shows no readable HTTP status.

Direct browser uploads to object storage are cross-origin requests. Setting
headers such as `Content-Type` or sending `PUT` and `DELETE` requests triggers a
browser `OPTIONS` preflight. S3, Cloudflare R2, and Google Cloud Storage reject
cross-origin requests until you add a CORS rule to the bucket. Common mistakes
include forgetting `http://localhost:3000` for local development, putting a
trailing slash or path on an origin, or omitting a method or header that the
client sends.

Configure CORS on the bucket with your exact app origin (scheme, host, and port
only), the HTTP methods your uploader uses, the request headers it sends, and
the response headers JavaScript needs to read:

```json
[
  {
    "AllowedOrigins": ["https://my-app.com"],
    "AllowedMethods": ["GET", "PUT", "POST", "DELETE"],
    "MaxAgeSeconds": 3000,
    "AllowedHeaders": ["content-type"],
    "ExposeHeaders": ["ETag", "Location"]
  }
]
```

`GET` lists parts when resuming a multipart upload, `PUT` uploads objects and
parts, `POST` creates and completes multipart uploads, and `DELETE` aborts
cancelled multipart uploads. Include every extra header your client sends (such
as `content-disposition`) in `AllowedHeaders`, and keep `ETag` in
`ExposeHeaders`. For Google Cloud Storage, apply the equivalent JSON policy
(`origin`, `method`, `responseHeader`) with
`gcloud storage buckets update --cors-file`.

With Uppy, [`@uppy/aws-s3`](/docs/aws-s3) needs those methods and headers in
both `signRequest` and `getCredentials` modes, plus any header your
`signRequest` callback returns in `headers`. See
[Bucket and CORS setup](/docs/aws-s3#bucket-and-cors-setup) for the full rule
set and required IAM permissions.

## “SignatureDoesNotMatch” or `403` on a presigned URL

The upload `PUT` or `POST` fails with HTTP `403 Forbidden` (or `400 Bad Request`)
and an XML error body containing `SignatureDoesNotMatch`, `AccessDenied`,
`BadDigest`, or `RequestTimeTooSkewed`.

A SigV4 presigned URL signs the exact HTTP method, path, query parameters, and
signed headers, so any mismatch causes storage to reject the request:

- Signed `Content-Type` mismatch: the server signed `ContentType: 'image/png'`,
  while the browser sent a different `Content-Type` or omitted it.
- AWS SDK v3 (`>=3.729.0`) default CRC32 checksum: since
  `@aws-sdk/client-s3` 3.729.0, `getSignedUrl` from
  `@aws-sdk/s3-request-presigner` inherits a default `x-amz-checksum-crc32`
  query parameter computed on the server without the file bytes. The uploaded
  bytes cannot match that checksum, so S3 and R2 reject the request (often with
  `403` or `400 BadDigest`).
- Expired URL or clock skew: the `X-Amz-Expires` window elapsed before the
  request reached storage, or the signing server’s clock drifted from NTP time
  (AWS rejects skew over 15 minutes with `RequestTimeTooSkewed`, or `403`
  `AccessDenied` on a skewed presigned URL).
- Wrong region or missing IAM permission: the signer used the wrong region
  (Cloudflare R2 expects `'auto'`), or the signing role lacks `s3:PutObject`.

Disable automatic checksums on your AWS SDK v3 client when presigning browser
uploads:

```ts
import { S3Client } from '@aws-sdk/client-s3'

const s3 = new S3Client({
  region: process.env.S3_REGION,
  requestChecksumCalculation: 'WHEN_REQUIRED',
})
```

Send the exact header values you signed, avoid signing browser-forbidden headers
such as `date`, check NTP sync on the signing server, and verify the signing
role’s bucket permissions.

With Uppy, return signed headers in the `headers` object from `signRequest` (for
example `{ url, key, headers: { 'content-type': type } }`), and leave out `host`
and `content-length`, which the browser sets itself. Only return `content-type`
on the request that was signed with it: returning it on a multipart completion
`POST` replaces the `application/xml` header S3 expects. See
[Next.js uploads to S3 or Cloudflare R2](./nextjs-s3.md) for a working signing
route.

## Presigned URL expired in the middle of a large upload

Small files succeed, while large files or slow connections fail partway through
with `403 AccessDenied` (`Request has expired`) or `400 ExpiredToken`.

An AWS presigned URL can live for at most 7 days when signed with long-lived IAM
user credentials, and it expires earlier when signed with temporary STS
credentials (such as an IAM role on Lambda, ECS, or EC2). When the backing
credentials expire, the URL stops working regardless of `expiresIn`. Pre-signing
every part of a large file up front before uploading leaves later parts sitting
in a queue until their URLs or tokens expire.

Keep presigned URLs short-lived (a few minutes), use multipart uploads for large
files, and sign each part right before uploading it instead of pre-signing all
parts up front. If the browser signs directly with temporary STS credentials,
catch `ExpiredToken`, fetch fresh credentials, and retry the part.

[`@uppy/aws-s3`](/docs/aws-s3) switches to multipart uploads automatically for
files larger than 100 MiB (the default for
[`shouldUseMultipart`](/docs/aws-s3#shouldusemultipartfile)). In
[`signRequest`](/docs/aws-s3#signrequestrequest) mode, Uppy calls `signRequest`
on demand as each part is ready to upload, so every part gets a fresh URL even
on multi-hour uploads. In [`getCredentials`](/docs/aws-s3#getcredentials) mode,
Uppy caches temporary credentials and automatically refreshes them and retries
once when S3 answers with `ExpiredToken` or `InvalidAccessKeyId`.

## “Body exceeded 1 MB limit” or `413` on Vercel

Next.js Server Actions fail with `Body exceeded 1 MB limit`, Pages Router API
routes report `Body exceeded 1mb limit`, and a Route Handler or serverless API
endpoint on Vercel returns `413 Payload Too Large`
(`FUNCTION_PAYLOAD_TOO_LARGE`).

Application frameworks and serverless hosts cap request bodies to protect memory
and concurrency. Next.js Server Actions default to a 1 MB body limit
(`serverActions.bodySizeLimit`), and Vercel Functions default to a 4.5 MB
request payload limit (with a public-beta opt-in up to 20 MiB on Pro and
Enterprise Node.js Functions) that cannot be raised in `next.config.js`. Reverse
proxies such as Nginx (`client_max_body_size`) and CDNs such as Cloudflare also
impose body limits of their own.

Stop sending file bytes through your application server or serverless functions.
Use your server only to authenticate the user and return a short-lived signed
upload URL or scoped access token, then upload the file directly from the
browser to storage.

With Uppy, direct-to-storage uploaders keep file bytes off your app server and
chunk large files automatically where supported:

- Amazon S3 or Cloudflare R2 with `@uppy/aws-s3`:
  [Next.js uploads to S3 or Cloudflare R2](./nextjs-s3.md).
- Vercel Blob with `@uppy/xhr-upload`:
  [Direct uploads to Vercel Blob with Next.js](./vercel-blob.md).
- Supabase Storage with `@uppy/tus`:
  [Resumable uploads to Supabase Storage](./supabase-storage.md).

## Multipart upload never completes, “EntityTooSmall”, or missing `ETag`

Each part upload returns `200 OK`, then completion fails with `EntityTooSmall`,
`InvalidPart`, `NoSuchUpload`, or a client error reporting a missing `ETag`. In
some setups the client shows no error, yet the object never appears in the
bucket.

S3-compatible multipart uploads require every part and its metadata to line up
before storage will assemble the object:

- Missing `ETag` in CORS `ExposeHeaders`: JavaScript must read the `ETag`
  response header from every `UploadPart` request and pass all
  `{ PartNumber, ETag }` pairs to `CompleteMultipartUpload`. Without
  `"ExposeHeaders": ["ETag"]` on the bucket, the browser hides the header.
- Part size below the store’s minimum: S3 requires every part except the last to
  be at least 5 MiB and caps uploads at 10,000 parts. Sending a non-final part
  under 5 MiB returns `EntityTooSmall`.
- Bad key or incomplete `CompleteMultipartUpload`: a multipart upload does not
  become an object until `CompleteMultipartUpload` succeeds with every part in
  ascending order. Re-prefixing or regenerating the key on requests that carry
  an `uploadId` causes `NoSuchUpload`.
- Abandoned uploads left in the bucket: parts from cancelled or crashed uploads
  stay billed in storage until aborted.

Expose `ETag` in your bucket’s CORS rules, keep non-final parts at least 5 MiB,
send every uploaded part’s `PartNumber` and `ETag` to `CompleteMultipartUpload`
under the exact key from `CreateMultipartUpload`, and add a bucket lifecycle rule
(`AbortIncompleteMultipartUpload`, for example after 1 to 7 days) to clean up
stale uploads.

With Uppy, [`@uppy/aws-s3`](/docs/aws-s3) enforces S3’s 5 MiB part minimum and
10,000-part limit even if [`getChunkSize`](/docs/aws-s3#getchunksizefile)
returns a smaller size, keeps files up to 100 MiB on single-request `PUT` by
default via [`shouldUseMultipart`](/docs/aws-s3#shouldusemultipartfile), and
calls `AbortMultipartUpload` when an upload is cancelled. If your server chooses
the object key in [`signRequest`](/docs/aws-s3#signrequestrequest), generate it
only on the initial `POST` without `uploadId` and sign every request that
includes `uploadId` with the exact key Uppy sends.

## Supabase: `403` “new row violates row-level security policy”

Uploading to Supabase Storage fails with HTTP `403` (or a `400` wrapping a
`403`) and the message `new row violates row-level security policy`.

Supabase Storage applies PostgreSQL Row Level Security (RLS) to
`storage.objects`. New buckets reject inserts until you create an `INSERT`
policy. The same error appears when the browser sends only the publishable
(legacy `anon`) key instead of the signed-in user’s JWT access token, when the
access token expires during a long upload, or when the target object path does
not match the folder predicate in your policy.

Add an `INSERT` policy on `storage.objects` scoped to your bucket and user
folder (checking `bucket_id` and `(storage.foldername(name))[1]`), and send the
signed-in user’s current `Authorization: Bearer <access_token>` header on every
request. Never place a secret key or the legacy `service_role` key in browser
code.

In Uppy, read `supabase.auth.getSession()` inside `@uppy/tus`’s
`onBeforeRequest` hook so later chunks pick up refreshed tokens, and keep
`chunkSize` at `6 * 1024 * 1024` (6 MiB) as Supabase’s resumable endpoint
requires. See [Resumable uploads to Supabase Storage](./supabase-storage.md) for
the SQL policy and full configuration.

## Large files stall near the end or restart when the network drops

Large browser uploads stall at 99% or 100%, time out on mobile or flaky Wi-Fi,
or restart from 0% after a brief disconnect or accidental page reload.

A single `POST` or `PUT` has no checkpoints: a network drop at 95% forces the
browser to resend from byte zero. Stalling near 100% usually means the browser
finished transmitting bytes while a reverse proxy or server is still buffering
or assembling the file, triggering an idle timeout. Reloading or closing a tab
also discards in-memory `File` objects unless they are persisted locally.

Move large uploads onto a chunked, resumable protocol:

- Use the [tus](https://tus.io/) resumable upload protocol when you run your own
  upload endpoint (such as `tusd` or `@tus/server`) or upload to a host that
  supports tus (such as Supabase Storage). The server tracks the byte offset so
  the client resumes where it left off.
- For direct uploads to S3-compatible buckets without an upload server, use
  multipart uploads so only failed parts retry.
- Configure reverse proxies to stream chunks instead of buffering whole
  multi-gigabyte uploads before forwarding them.

With Uppy:

- Use [`@uppy/tus`](/docs/tus) for resumable uploads with automatic retries
  (`retryDelays` defaults to `[100, 1000, 3000, 5000]` ms) and offset-based
  resume after network drops.
- Use [`@uppy/aws-s3`](/docs/aws-s3) multipart uploads for S3 and R2; resuming
  calls `ListParts` and sends only missing parts.
- If a single-request [`@uppy/xhr-upload`](/docs/xhr-upload) stalls at 100%
  while the server finishes processing, check its `timeout` option (default
  30,000 ms between progress events).
- Add [`@uppy/golden-retriever`](/docs/golden-retriever) to restore selected
  files and upload state after an accidental refresh, closed tab, or browser
  crash. Its IndexedDB store caps files at 10 MiB each and 300 MiB total; to
  recover larger files across refreshes or closed tabs, enable
  `serviceWorker: true` and bundle and register
  `@uppy/golden-retriever/lib/ServiceWorker.js` (see
  [Enabling Service Worker](/docs/golden-retriever#enabling-service-worker);
  service worker references do not survive a full browser restart).

Uppy is built for web browsers. For native mobile apps (including React Native)
or Apache Cordova, use [`tus-js-client`](https://github.com/tus/tus-js-client)
directly or a platform-native tus client.

## Upload succeeds, but the file is 0 bytes or the wrong type

The upload returns `200 OK`, but the saved file is 0 bytes, corrupted with
multipart boundary markers (`------WebKitFormBoundary…`), or stored as
`application/octet-stream` or `text/plain` instead of its real MIME type.

The upload completes because storage or the server accepted the request body as
sent, even though the payload or headers were wrong:

- `FormData` sent to a raw `PUT` endpoint, or a broken `Content-Type` on
  `FormData`: presigned S3, R2, and GCS `PUT` URLs expect raw file bytes as the
  body; wrapping the file in `FormData` writes the multipart envelope into the
  object itself. Conversely, manually setting
  `Content-Type: multipart/form-data` on a `FormData` `POST` drops the boundary
  parameter, so the server parses an empty upload.
- Missing or wrong `Content-Type` on `PUT`: omitting `Content-Type` on a direct
  `PUT` causes storage to save a generic media type, which breaks in-browser
  previews and downloads.
- Empty `file.type` from the browser: browsers infer `File.type` from the
  operating system’s extension map, leaving uncommon extensions empty. Firefox
  also creates blobs with an empty `type` when users drop a folder. Any code
  that reads `blob.type` directly then sends an empty type or fails.

Send the raw `File` or `Blob` directly for `PUT` uploads with an explicit
`Content-Type` header (falling back to `application/octet-stream` only when the
type is unknown). For `FormData` `POST` requests, never set `Content-Type`
manually so the browser generates the boundary. When `file.type` is empty,
derive the MIME type from the filename extension on the client and validate
magic bytes on the server if you rely on the real format.

For raw `PUT` uploads with [`@uppy/xhr-upload`](/docs/xhr-upload), set
`method: 'PUT'` and `formData: false` (see
[Direct uploads to Vercel Blob with Next.js](./vercel-blob.md)). If the endpoint
returns an empty success body (such as an S3 or R2 presigned `PUT`), also pass
`getResponseData: () => ({})` so `@uppy/xhr-upload` does not fail trying to
parse empty text as JSON, or use [`@uppy/aws-s3`](/docs/aws-s3) instead. Uppy
infers `file.type` from the filename extension when the browser leaves it blank,
and `@uppy/aws-s3` sends that type as `Content-Type` (falling back to
`application/octet-stream`). When [`@uppy/compressor`](/docs/compressor) is
enabled, it also works around Firefox’s empty-type folder blobs by slicing the
`Blob` with Uppy’s detected `file.type` before compressing.

## Still stuck?

Before asking for help, export a HAR file from the browser DevTools Network tab
and note the failing HTTP status, response body, and browser/OS version. Redact
cookies, `Authorization` headers, presigned URL signatures, and credential or
token endpoint response bodies (such as temporary STS keys returned by
`/s3/sts`) before sharing logs or HAR files.

- Ask setup and integration questions on the
  [Transloadit community forum](https://community.transloadit.com).
- Report reproducible Uppy bugs on
  [GitHub issues](https://github.com/transloadit/uppy/issues) with a minimal
  reproduction.
