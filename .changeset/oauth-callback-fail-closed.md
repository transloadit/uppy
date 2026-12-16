---
"@uppy/companion": patch
---

OAuth logins now fail instead of hanging when Companion cannot store, publish or read the login result: the Redis commands for it give up after five seconds, or sooner if they fail. If storing or publishing fails, the login popup closes itself and Uppy reports the login as cancelled. If reading it fails, Uppy reports that authentication failed and closes the popup. Either way, the user can sign in again. The success popup no longer closes itself right away, which could make Uppy report a cancelled login while its socket was still connecting; Uppy closes it once it has the token, and it closes itself after a minute otherwise.
