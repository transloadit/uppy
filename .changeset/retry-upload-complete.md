---
'@uppy/core': patch
'@uppy/dashboard': patch
'@uppy/form': patch
'@uppy/components': patch
---

`uppy.retryUpload()` now emits `complete` when the retried upload ends, like `upload()` and `retryAll()`. The result only contains the retried file. If a pre- or postprocessor throws, the file is marked failed and `error` is emitted, as `upload()` does (unless the retry was cancelled meanwhile). `complete` now fires as soon as an upload finishes, so a listener sees whether other uploads are still running.

So that retrying one of several files does not end the session early, the `complete` handlers now also look at the other files:

- Dashboard's `closeAfterFinish` closes the modal when an upload completes with successful files (or was started with none) and no failures, no other upload is running, and every file has uploaded. It no longer closes after a cancelled upload.
- Form's `submitOnSuccess` submits under the same conditions, so it no longer submits after an upload with failed files or a cancelled one. A form with no files still submits.
- The headless components' upload status waits for the last running upload, reports `ready` while an added file still waits to be uploaded, and `init` once the files are cleared.
