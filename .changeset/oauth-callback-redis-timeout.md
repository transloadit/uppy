---
"@uppy/companion": patch
---

OAuth logins no longer hang when Redis does not answer: storing and publishing the login result each give up after five seconds (also when `redisOptions.commandTimeout` is longer), so the login fails within about ten seconds. If the result cannot be published, the login popup shows an error and closes itself, Uppy reports the login as cancelled, and the user can sign in again.
