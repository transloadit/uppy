---
'@uppy/companion': patch
---

Return 400 instead of 500 when `/webdav/simple-auth` gets a body without a `form` object or without a WebDAV URL, such as when the URL field is submitted empty.
