---
"@uppy/companion": patch
---

OAuth logins no longer hang when Redis does not answer: the Redis commands that hand the login result to Uppy give up after five seconds, also when `redisOptions.commandTimeout` is longer. If the result cannot be published, the login popup shows an error and closes itself, Uppy reports the login as cancelled, and the user can sign in again.
