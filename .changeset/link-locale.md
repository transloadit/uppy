---
'@uppy/core': minor
'@uppy/url': patch
'@uppy/locales': patch
---

When Companion reports an unreachable file server, Link and upload errors now use `urlCannotConnect`. Each locale falls back to its own `failedToFetch` translation before trying the next locale, starting with Link and then Uppy.

`@uppy/core/companion-client` exports `getUrlErrorMessage(error, uppy, source)` to look up this message for a source plugin ID. It returns `undefined` for unrelated errors.
