---
'@uppy/companion': patch
---

Fix URL and Google Photos Picker imports from servers that reject requests for JSON. When a remote server rejects a URL metadata request, `/url/meta` now reports its HTTP status in `statusCode`, like `/url/get`.
