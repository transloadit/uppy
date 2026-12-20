---
'@uppy/core': patch
'@uppy/url': patch
'@uppy/locales': patch
---

When Companion reports an unreachable file server, Link and upload errors now use `urlCannotConnect`. Each locale falls back to its own `failedToFetch` translation before trying the next locale, starting with Link and then Uppy.
