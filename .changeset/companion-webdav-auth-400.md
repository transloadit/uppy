---
'@uppy/companion': patch
'@uppy/core': patch
'@uppy/locales': patch
---

Return 400 instead of 500 when `/webdav/simple-auth` gets a body without a `form` object, or a WebDAV URL that is missing, blank or not a valid `http(s)` URL (such as when the URL field is submitted empty), and don't log it as a provider failure. A bad URL is reported with the new `WEBDAV_INVALID_URL` code, which Uppy shows as the localized `webdavInvalidUrl` string ("Enter a valid WebDAV URL").
