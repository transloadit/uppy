---
"@uppy/core": minor
"@uppy/thumbnail-generator": patch
"@uppy/image-editor": patch
"@uppy/compressor": patch
"@uppy/aws-s3": patch
"@uppy/dashboard": patch
---

Add `uppy.registerFileEvent(event, fileArgIndex)`, which tells Uppy which argument of a (plugin) event carries a file or an array of files. `emit()` then hands listeners the latest version of the file(s) from state, like it does for core events. The argument index is type-checked against the event's signature.

Plugins now register their own file-carrying events: `thumbnail:generated`, `thumbnail:error`, `thumbnail:request`, `thumbnail:cancel`, `file-editor:start`, `file-editor:complete`, `file-editor:cancel`, `dashboard:file-edit-start`, `dashboard:file-edit-complete`, `s3-multipart:part-uploaded` and `compressor:complete`. Notably, `compressor:complete` listeners now receive the compressed files (with the new `data`, `name`, `size` and `type`) instead of the files as they were before compression.
