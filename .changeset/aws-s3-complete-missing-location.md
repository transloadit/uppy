---
'@uppy/aws-s3': patch
---

Fall back to the request object URL when an S3-compatible provider omits `<Location>` from `CompleteMultipartUploadResult` XML. Relative presigned URLs now also work: they are resolved against the page URL, so single-part and POST-policy uploads no longer fail with `Invalid URL` after a successful upload.
