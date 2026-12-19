---
'@uppy/aws-s3': patch
'@uppy/companion': patch
---

Handle restored S3 multipart uploads whose `uploadId` no longer exists (`NoSuchUpload`):

- `@uppy/companion`: return `404` with `code: 'NoSuchUpload'` instead of `500` when S3 rejects a multipart operation with `NoSuchUpload`.
- `@uppy/aws-s3`: clear stale `s3Multipart` state and start a fresh upload when `ListParts` returns `404 NoSuchUpload` instead of failing permanently on every retry (upgrade `@uppy/companion` alongside `@uppy/aws-s3` for Companion mode).
