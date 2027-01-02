---
"@uppy/aws-s3": patch
---

Fix uploads failing for good when the connection drops during a request or a presigned URL expires. A request cut off because the browser went offline is signed and sent again once it is back online, and an expired URL or POST policy is replaced with a new one, once per request. In Companion mode, errors from S3 now name the S3 status and code instead of reporting a network error.
