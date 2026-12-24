---
"@uppy/aws-s3": patch
---

`setOptions()` now rebuilds the S3 client when a signing option changes, instead of ignoring it. Setting one signing mode unsets the others, so you can switch modes. Passing more than one of `companionEndpoint`, `getCredentials` and `signRequest` now logs a warning; the first one set still wins, in that order.
