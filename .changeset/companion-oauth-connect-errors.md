---
"@uppy/companion": patch
---

A `POST /connect/:provider` request without a body now answers 400 instead of 500, and a custom provider whose Grant config sets `dynamic: true` no longer fails every login with 500; for such a provider, only `state` is accepted as a dynamic override, and Companion warns about it at startup. Every failed login (a rejected OAuth callback, or send-token refusing the client's origin) now answers the same way: a login socket that subscribes late still receives the error, Uppy clients that wait for a `postMessage` get an error page that reports the failure, and newer clients get a page that closes the login window. send-token refusing an origin outside the customer-defined allowed origins now answers 403 instead of passing the request on to the host app's routes.
