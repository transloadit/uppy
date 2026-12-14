---
'@uppy/companion': patch
'@uppy/core': patch
'@uppy/locales': patch
---

Return 400 instead of 500 when `/webdav/simple-auth` gets a body without a `form` object, or a WebDAV URL that is missing, blank, not an `http(s)` URL, or one Companion can't build a WebDAV client from (such as one with a bad percent escape), and don't log it as a provider failure. A bad URL is reported with the new `WEBDAV_INVALID_URL` code, which Uppy shows with the translatable `webdavInvalidUrl` string ("Enter a valid WebDAV URL") instead of a raw server message.
