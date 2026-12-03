---
"@uppy/companion": patch
---

A `POST /connect/:provider` request without a body now answers 400 instead of 500, and a custom provider whose Grant config sets `dynamic: true` no longer fails every login with 500; for such a provider, only `state` is accepted as a dynamic override. When send-token refuses the client's origin, Uppy clients that wait for a `postMessage` now get an error page that reports the failure, and a login socket that subscribes late still receives the error.
