---
'@uppy/companion': patch
'@uppy/core': patch
'@uppy/locales': patch
---

When the WebDAV server rejects a login (401), for example a wrong share password, Companion now reports it with the new `WEBDAV_LOGIN_FAILED` code, which Uppy shows with the translatable `webdavLoginFailed` string ("The WebDAV server rejected the login. Check the URL and password"). Before, Companion answered 401, which Uppy treats as "not logged in" and handles by showing the login form again without any message.
