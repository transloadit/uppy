---
"@uppy/aws-s3": patch
---

Rebuild the S3 client in `setOptions()` when signing options (`signRequest`, `getCredentials`, `s3Endpoint`, `region`, or `companionEndpoint`) actually change, including switching between signing modes. In-flight uploads finish on their existing client, and invalid or mutually exclusive signing options throw `TypeError` without mutating existing options.
