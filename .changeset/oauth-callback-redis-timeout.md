---
"@uppy/companion": patch
---

When Redis does not answer, storing and publishing an OAuth login result each give up after five seconds, also when `redisOptions.commandTimeout` is longer. If the result cannot be published, the login popup shows an error and closes itself, Uppy reports the login as cancelled, and the user can sign in again.
