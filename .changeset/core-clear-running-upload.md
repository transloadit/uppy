---
"@uppy/core": patch
---

Fix `uppy.upload()` rejecting with `TypeError: Cannot read properties of undefined (reading 'error')` when `uppy.clear()` is called while an upload is running, including from a `postprocess-complete` listener. `clear()` now also drops the running uploads from state. It still doesn't emit `file-removed` or stop requests that are already running; call `uppy.cancelAll()` first for that.
