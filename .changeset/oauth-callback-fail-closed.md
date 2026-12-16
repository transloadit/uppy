---
"@uppy/companion": patch
---

OAuth logins now fail instead of hanging when Companion cannot store, publish or read the login result: the Redis commands for it give up after five seconds, or at the first connection error they fail with. The login popup then closes itself, Uppy reports the login as cancelled, and the user can sign in again. The success popup no longer closes itself right away, which could make Uppy report a cancelled login while its socket was still connecting; Uppy closes it once it has the token, and it closes itself after a minute otherwise.
