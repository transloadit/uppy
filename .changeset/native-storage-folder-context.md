---
"@uppy/companion": minor
"@uppy/s3": minor
---

Transloadit Storage: `getGrant` can return `{ grant, storageContext }` to bind a session to a Storage folder context. Companion checks the context against the grant's signed `storageContextHash`, passes both to the credentials broker and acknowledges it, and `@uppy/s3` refuses the login if Companion does not. This needs matching Transloadit API support and is not usable before that is deployed.
