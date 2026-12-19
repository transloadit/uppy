---
"@uppy/aws-s3": patch
---

`setOptions()` now rebuilds the S3 client when a signing option changes, instead of ignoring it. Setting one signing mode unsets the others, so you can switch modes.
