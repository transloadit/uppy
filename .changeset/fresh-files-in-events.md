---
"@uppy/core": patch
"@uppy/tus": patch
"@uppy/xhr-upload": patch
---

Event listeners now always receive the latest version of a file. Core applies its own state updates for an event (for example setting `file.response`, `file.uploadURL` and `file.progress.uploadComplete` on `upload-success`, or `file.error` on `upload-error`) before calling any listener, and `uppy.emit()` swaps every file passed to a core event for its latest version from state. Previously, listeners of `upload-start`, `upload-progress`, `upload-success`, `upload-error` and `error` received a file object that was already stale, and emitters had to remember to call `uppy.getFile(file.id)` before emitting.
