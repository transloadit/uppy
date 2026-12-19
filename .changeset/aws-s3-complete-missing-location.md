---
'@uppy/aws-s3': patch
---

Fall back to the request object URL when an S3-compatible provider omits `<Location>` from `CompleteMultipartUploadResult` XML.
