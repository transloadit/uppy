---
'@uppy/core': patch
---

Fix `uppy.upload()` throwing a TypeError when an `upload` listener calls `uppy.cancelAll()`. The uploader now skips the cancelled batch.
