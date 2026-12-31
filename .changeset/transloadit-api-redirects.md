---
"@uppy/transloadit": patch
---

API calls to Transloadit’s own hosts no longer follow redirects. Calls to a custom `service` on another host keep following them.
