---
'@uppy/core': minor
'@uppy/dashboard': patch
'@uppy/form': patch
'@uppy/components': patch
---

`uppy.retryUpload()` now emits `complete` when the retried upload ends, like `upload()` and `retryAll()`. The result only contains the retried file. If a step of a retry fails (a pre- or postprocessor, or the uploader), the retry emits `error` and marks its files failed. This applies to `retryUpload()`, `retryAll()`, and `upload()` when it retries failed files; before, the last two only rejected, leaving the files looking like they still wait. Files that were removed or retried again meanwhile are not marked, and a retry left with no files (cancelled, or all of them retried again) reports nothing. `complete` now fires as soon as an upload finishes, so a listener sees whether other uploads are still running.

New, experimental: `uppy.isUploadSessionComplete(result)` tells whether an upload result ends the session with every file uploaded: nothing failed, the upload was not cancelled, no other upload is running, and no file is still waiting, errored or postprocessing. `cancelAll()` now also ends uploads that were started with no files.

So that retrying one of several files does not end the session early, Dashboard's `closeAfterFinish` and Form's `submitOnSuccess` now use it:

- Dashboard closes the modal once the session is complete. It no longer closes after a cancelled upload, or while other files failed or still wait.
- Form submits under the same condition, so it no longer submits after an upload with failed files or a cancelled one. A form with no files still submits.
- The headless components' upload status waits for the last running upload, reports `ready` while an added file still waits to be uploaded, and `init` once the files are cleared.
