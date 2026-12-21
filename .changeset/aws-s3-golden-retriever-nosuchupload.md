---
'@uppy/aws-s3': patch
'@uppy/companion': patch
---

Handle restored S3 multipart uploads whose `uploadId` no longer exists (`NoSuchUpload`):

- `@uppy/companion`: return `404` with `code: 'NoSuchUpload'` instead of `500` when S3 rejects `ListParts`, `CompleteMultipartUpload` or `AbortMultipartUpload` with `NoSuchUpload`.
- `@uppy/aws-s3`: when `ListParts` fails with `NoSuchUpload`, clear the stale `s3Multipart` state, reset progress and start a new multipart upload instead of failing on every retry. Depending on key generation (`generateObjectKey`, custom signer, or Companion `getKey`), the replacement upload may use a new key (leaving an already-completed object as a duplicate) or overwrite the existing key. In Companion mode this needs the updated `@uppy/companion`.
- `@uppy/aws-s3`: `upload-progress`, `s3-multipart:part-uploaded`, `upload-success` and `upload-error` now pass the current file object instead of the one captured when the upload started, so event listeners see up-to-date `file.s3Multipart`.
- `@uppy/aws-s3`: S3 XML error responses are now also parsed when the content type has parameters (`application/xml; charset=utf-8`) or is `text/xml`, so the error code in the body (such as `NoSuchUpload`) is read.
