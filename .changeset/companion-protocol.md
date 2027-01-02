---
'@uppy/companion-protocol': major
'@uppy/companion': patch
'@uppy/core': patch
'@uppy/aws-s3': patch
---

Add `@uppy/companion-protocol`, the request and response types Companion and
Uppy share. The provider error codes, the `/s3/*` endpoints and the provider
mutations are typed from it; nothing changes on the wire.
