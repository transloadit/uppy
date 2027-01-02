---
'@uppy/core': minor
'@uppy/url': patch
'@uppy/locales': patch
---

When Companion cannot reach the server hosting a file (`URL_CANNOT_CONNECT`), Link and the upload error now say so, with the new `urlCannotConnect` string. It can be set on Link or on Uppy. Errors that Companion reports with a code are now translated in upload errors too, in the locale of the plugin the file came from, and the request client treats a code as user-facing at any HTTP status. `@uppy/core/companion-client` exports `describeCompanionError`, which turns such an error into the message to show.
