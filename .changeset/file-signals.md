---
"@uppy/core": minor
"@uppy/aws-s3": patch
"@uppy/tus": patch
"@uppy/xhr-upload": patch
"@uppy/image-editor": patch
---

Add `uppy.getFileSignal(fileID)`, an `AbortSignal` that is aborted as soon as the file is removed from state, however that happens (`removeFile()`, `cancelAll()`, `clear()`, …). Use it to cancel or skip work for a file, instead of listening to `file-removed` or checking `getFile()` after every async step. The signal belongs to one instance of the file: a file that is removed and added again gets the same ID, but a new signal.

`EventManager`'s per-file helpers now use it: their listeners are removed as soon as the file is removed, and `onFileRemove` callbacks also run on `clear()`, which doesn't emit `file-removed`.

`@uppy/aws-s3`: a file that is removed while waiting in the upload queue is now dropped from the queue. Previously, if the same file was added again before its turn, the removed file's queued upload went ahead and uploaded the new file.

`@uppy/xhr-upload`: a file that is removed while waiting in the upload queue is now dropped from the queue, instead of its task still running (and calling an `endpoint` function) only to be aborted.

`@uppy/tus`, `@uppy/xhr-upload`, `@uppy/image-editor` and Companion uploads in `@uppy/core` now use the file signal instead of their own `file-removed` listeners.
