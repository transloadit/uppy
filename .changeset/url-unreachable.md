---
'@uppy/companion': patch
'@uppy/core': patch
'@uppy/locales': patch
'@uppy/url': patch
---

When Companion cannot reach a file server, `/url/meta` and `/url/get` now return HTTP 400 with `URL_CANNOT_CONNECT` and a message for older clients. Uppy shows the translatable `urlCannotConnect` message when importing a link.
